"""
全面体检引擎（4 大模块，全部支持按需勾选与实时进度回调）：
1. 核心速度与成本包：流式 TTFB/吞吐 + N 轮粘滞缓存 + 真实每亿 token 成本折算 + Tool Calling + 并发
2. 防偷换 / 防降智审计：协议/ID 伪装检测 + 思考链完整性 + 严格 JSON + System Prompt 遵循度 + 代码逻辑陷阱题
3. 长上下文阶梯压测：支持 16K / 32K / 64K / 128K tokens 无敏感词大海捞针
4. 多步 Agentic 工具闭环：Turn 1 调工具 -> 回填工具结果 -> Turn 2 精确计算
"""

import concurrent.futures
import json
import random
import statistics
import string
import threading
import time
from typing import Any, Callable, Dict, List, Optional

from .protocols import call_json, call_stream, make_httpx_client


LogFn = Callable[[str], None]


def _make_long_prefix(seed_tag: str, blocks: int = 165) -> str:
    """约 5,200+ tokens 的唯一固定前缀，高于 OpenAI 1024 与 Anthropic 4096 最低缓存门槛"""
    lines = [f"# System Architecture Specification Snapshot ({seed_tag})"]
    for i in range(blocks):
        lines.append(
            f"ServiceUnit_{i:03d}: manages shard_{i % 19} routing table, exponential backoff retry, "
            f"quota accounting, and SSE telemetry checksum={seed_tag}_{i:04d}. "
            f"Always preserve idempotency keys and validate JSON payload types strictly."
        )
    return "\n".join(lines)


def _make_haystack_by_tokens(needle: str, target_k_tokens: int) -> str:
    """按目标 K tokens 构造无敏感词日志语料，将 needle 藏于正中（每条日志约 28 tokens）"""
    unit = (
        "2026-12-28T12:00:00Z INFO worker.scheduler completed job_batch=99812 "
        "latency_ms=42 status=200 cache=hit node=us-east-04 region=iad\n"
    )
    # 实测该英文日志约 28~30 tokens/行（~128 bytes/行）
    target_lines = max(80, int((target_k_tokens * 1000) / 29))
    mid = target_lines // 2
    return (
        unit * mid
        + f"\n[BUILD_METADATA] RELEASE_CODENAME={needle}\n"
        + unit * (target_lines - mid)
    )


def _compute_effective_100m_cost(
    profile: Dict[str, Any],
    measured_cache_ratio: Optional[float],
    traffic_mix: Optional[Dict[str, float]] = None,
) -> Dict[str, Any]:
    """
    按自定义或默认 1 亿 (100M) Token 流量配比计算实付成本：
    默认编码 Agent 配比：新输入 2M + 输出 2M + 缓存写 8M + 可复用上下文 88M。
    - 理想成本：可复用上下文全部按缓存读计费；
    - 实测折算成本：可复用上下文按实测粘滞命中率走缓存读，掉缓存部分回落按普通输入计费。
    """
    p_in = float(profile.get("price_in") or 0.0)
    p_out = float(profile.get("price_out") or 0.0)
    p_cr = float(profile.get("price_cache_read") or 0.0)
    p_cw = float(profile.get("price_cache_write") or 0.0)
    if p_in <= 0 and p_out <= 0:
        return {"has_price": False, "ideal_100m": None, "effective_100m": None, "currency": profile.get("currency", "RMB")}

    if p_cw <= 0:
        p_cw = p_in * 1.25
    if p_cr <= 0:
        p_cr = p_in * 0.1

    mix = traffic_mix or {}
    m_in = max(0.0, float(mix.get("fresh_in", 2.0)))
    m_out = max(0.0, float(mix.get("output", 2.0)))
    m_cw = max(0.0, float(mix.get("cache_write", 8.0)))
    m_cr = max(0.0, float(mix.get("cache_reusable", 88.0)))
    total_m = m_in + m_out + m_cw + m_cr
    if total_m <= 0:
        m_in, m_out, m_cw, m_cr, total_m = 2.0, 2.0, 8.0, 88.0, 100.0
    scale = 100.0 / total_m
    m_in, m_out, m_cw, m_cr = m_in * scale, m_out * scale, m_cw * scale, m_cr * scale

    ideal = m_in * p_in + m_out * p_out + m_cw * p_cw + m_cr * p_cr
    hit = 0.0 if measured_cache_ratio is None else max(0.0, min(1.0, measured_cache_ratio / 100.0))
    eff_cached = m_cr * hit
    eff_miss = m_cr * (1.0 - hit)
    effective = (m_in + eff_miss) * p_in + m_out * p_out + m_cw * p_cw + eff_cached * p_cr
    return {
        "has_price": True,
        "ideal_100m": round(ideal, 2),
        "effective_100m": round(effective, 2),
        "assumed_hit_pct": round(hit * 100, 1),
        "currency": profile.get("currency", "RMB"),
        "traffic_mix": {
            "fresh_in": round(m_in, 1),
            "output": round(m_out, 1),
            "cache_write": round(m_cw, 1),
            "cache_reusable": round(m_cr, 1),
        },
    }


def _build_tool_defs(protocol: str) -> List[Dict[str, Any]]:
    schema = {
        "type": "object",
        "properties": {
            "database": {"type": "string"},
            "tables": {"type": "array", "items": {"type": "string"}},
            "dry_run": {"type": "boolean"},
            "retry": {
                "type": "object",
                "properties": {
                    "max_attempts": {"type": "integer"},
                    "backoff_ms": {"type": "integer"},
                },
                "required": ["max_attempts", "backoff_ms"],
            },
        },
        "required": ["database", "tables", "dry_run", "retry"],
    }
    if protocol == "anthropic":
        return [{"name": "run_sql_check", "description": "Validate DB tables", "input_schema": schema}]
    if protocol == "openai_responses":
        return [{"type": "function", "name": "run_sql_check", "description": "Validate DB tables", "parameters": schema}]
    if protocol == "gemini":
        return [{"name": "run_sql_check", "description": "Validate DB tables", "parameters": schema}]
    return [{"type": "function", "function": {"name": "run_sql_check", "description": "Validate DB tables", "parameters": schema}}]


def _build_agentic_tool_defs(protocol: str) -> List[Dict[str, Any]]:
    schema = {
        "type": "object",
        "properties": {"path": {"type": "string"}},
        "required": ["path"],
    }
    if protocol == "anthropic":
        return [{"name": "read_config", "description": "Read a local YAML config file", "input_schema": schema}]
    if protocol == "openai_responses":
        return [{"type": "function", "name": "read_config", "description": "Read a local YAML config file", "parameters": schema}]
    if protocol == "gemini":
        return [{"name": "read_config", "description": "Read a local YAML config file", "parameters": schema}]
    return [{"type": "function", "function": {"name": "read_config", "description": "Read a local YAML config file", "parameters": schema}}]


def _check_protocol_spoofing(protocol: str, resp_id: str, req_model: str, ret_model: str) -> Dict[str, Any]:
    warnings: List[str] = []
    status = "PASS"
    if protocol == "anthropic":
        if resp_id.startswith("resp_") or resp_id.startswith("chatcmpl"):
            warnings.append(f"疑似协议伪装/转译：Anthropic 接口返回 OpenAI ID ({resp_id[:16]})")
            status = "WARN"
        elif resp_id and not resp_id.startswith("msg_"):
            warnings.append(f"非标准 Anthropic ID 前缀 ({resp_id[:16]})")
            status = "WARN"
    elif protocol == "openai_responses":
        if resp_id and not resp_id.startswith("resp_"):
            warnings.append(f"非标准 Responses ID 前缀 ({resp_id[:16]})")
            status = "WARN"
    elif protocol == "openai_chat":
        if resp_id.startswith("msg_"):
            warnings.append(f"疑似 Anthropic 转译至 OpenAI Chat ({resp_id[:16]})")
            status = "WARN"

    if ret_model and req_model.lower() not in ret_model.lower() and ret_model.lower() not in req_model.lower():
        warnings.append(f"返回模型名与请求不一致：请求 {req_model}，返回 {ret_model}")
        status = "WARN"

    return {
        "status": status,
        "response_id": resp_id,
        "requested_model": req_model,
        "returned_model": ret_model,
        "warnings": warnings,
    }


def run_benchmark(
    profile: Dict[str, Any],
    options: Dict[str, Any],
    proxy_mode: str = "system",
    custom_proxy: str = "",
    timeout_sec: float = 90.0,
    log: Optional[LogFn] = None,
    cancel_event: Optional[threading.Event] = None,
    scoring_config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    def emit(msg: str) -> None:
        if log:
            log(msg)

    def cancelled() -> bool:
        return bool(cancel_event and cancel_event.is_set())

    protocol = profile["protocol"]
    base_url = profile["base_url"]
    api_key = profile["api_key"]
    model = profile["model"]
    name = profile["name"]
    extra_headers = profile.get("custom_headers") or None
    eff_timeout = float(profile.get("timeout_override") or 0.0) or float(timeout_sec)
    is_en = str(options.get("lang") or "zh-CN").lower().startswith("en")
    speed_samples = max(1, min(5, int(options.get("speed_samples") or (1 if options.get("preset") == "quick" else 3))))

    emit(
        f"▶ Benchmark [{name}] ({protocol} / {model} | timeout={eff_timeout:.0f}s)"
        if is_en
        else f"▶ 开始体检 [{name}] ({protocol} / {model} | timeout={eff_timeout:.0f}s)"
    )
    details: Dict[str, Any] = {}
    summary: Dict[str, Any] = {
        "ttfb": None,
        "tps": None,
        "speed_samples": speed_samples,
        "returned_model": "",
        "response_id": "",
        "cache_rounds": [],
        "cache_avg_hit": None,
        "cache_status": "SKIP",
        "tool_status": "SKIP",
        "concurrency_status": "SKIP",
        "spoof_status": "SKIP",
        "reasoning_status": "SKIP",
        "json_status": "SKIP",
        "injection_status": "SKIP",
        "logic_status": "SKIP",
        "needle_max_k": None,
        "needle_status": "SKIP",
        "agentic_status": "SKIP",
        "cost_estimate": {},
        "overall_score": 0,
    }

    with make_httpx_client(proxy_mode, custom_proxy, eff_timeout) as client:
        # ------------------------------------------------------------------
        # 1A. 流式 TTFB & 吞吐速度（支持 1~3 次多样本取中位数防抖动）
        # ------------------------------------------------------------------
        if options.get("core_speed", True):
            emit(
                f"  [Speed] Streaming TTFB & throughput ({speed_samples} sample{'s' if speed_samples > 1 else ''}, median)..."
                if is_en
                else f"  [速度] 测流式 TTFB 与吐字吞吐（{speed_samples} 次采样取中位数）..."
            )
            speed_prompt = (
                "Explain the core idea of quicksort in one concise paragraph (~140 words) with no bullet points or headings."
                if is_en
                else "用中文写一段约 180 字的快速排序核心思想解释，不要用列表或标题。"
            )
            sample_runs: List[Dict[str, Any]] = []
            last_ok: Optional[Dict[str, Any]] = None
            last_err = ""
            for s_idx in range(1, speed_samples + 1):
                if cancelled():
                    break
                sp = call_stream(
                    client,
                    protocol,
                    base_url,
                    api_key,
                    model,
                    messages=[{"role": "user", "content": speed_prompt}],
                    max_tokens=360,
                    extra_headers=extra_headers,
                )
                if sp["ok"]:
                    last_ok = sp
                    sample_runs.append({"sample": s_idx, "ok": True, "ttfb": sp["ttfb"], "tps": sp["tps"]})
                    if speed_samples > 1:
                        emit(f"    S{s_idx}: TTFB={sp['ttfb']}s | {sp['tps']} t/s")
                else:
                    last_err = sp["error"]
                    sample_runs.append({"sample": s_idx, "ok": False, "error": sp["error"][:140]})
                    if speed_samples > 1:
                        emit(f"    S{s_idx}: FAIL | {sp['error'][:120]}")
                if s_idx < speed_samples and not cancelled():
                    time.sleep(0.5)

            ok_samples = [x for x in sample_runs if x.get("ok")]
            if ok_samples and last_ok is not None:
                med_ttfb = round(float(statistics.median([x["ttfb"] for x in ok_samples])), 3)
                med_tps = round(float(statistics.median([x["tps"] for x in ok_samples])), 2)
                summary["ttfb"] = med_ttfb
                summary["tps"] = med_tps
                summary["returned_model"] = last_ok["model"]
                summary["response_id"] = last_ok["response_id"]
                details["speed"] = {**last_ok, "ttfb": med_ttfb, "tps": med_tps, "samples": sample_runs}
                emit(
                    f"    OK | Median TTFB={med_ttfb}s | TPS={med_tps} t/s | Model={last_ok['model']} | ID={last_ok['response_id'][:18]}"
                    if is_en
                    else f"    OK | 中位 TTFB={med_ttfb}s | 吞吐={med_tps} t/s | 返回模型={last_ok['model']} | ID={last_ok['response_id'][:18]}"
                )
            else:
                details["speed"] = {"ok": False, "error": last_err, "samples": sample_runs}
                emit(f"    FAIL | {last_err}")

        # ------------------------------------------------------------------
        # 1B. N 轮粘滞缓存测试（3~5 轮）
        # ------------------------------------------------------------------
        if options.get("core_cache", True) and not cancelled():
            rounds = int(options.get("cache_rounds", 5))
            emit(f"  [缓存] 跑 {rounds} 轮固定长前缀测真假缓存与号池粘滞度...")
            seed = "".join(random.choices(string.ascii_uppercase + string.digits, k=8))
            long_prefix = _make_long_prefix(seed, blocks=165)
            cache_runs = []
            hit_pcts: List[float] = []
            for idx in range(1, rounds + 1):
                if cancelled():
                    emit("  [已中止] 用户取消了剩余缓存测试轮次")
                    break
                r = call_json(
                    client,
                    protocol,
                    base_url,
                    api_key,
                    model,
                    messages=[{"role": "user", "content": f"Reply with R{idx} only."}],
                    system=long_prefix,
                    max_tokens=24,
                    cache_system=True,
                    prompt_cache_key=f"rb-sticky-{seed}",
                    extra_headers=extra_headers,
                )
                if r["ok"]:
                    tot_in = r["input_tokens"] or 1
                    pct = round(r["cache_read_tokens"] / tot_in * 100.0, 1)
                    cache_runs.append(
                        {
                            "round": idx,
                            "ok": True,
                            "elapsed": round(r["elapsed"], 2),
                            "input_tokens": r["input_tokens"],
                            "cache_read": r["cache_read_tokens"],
                            "cache_write": r["cache_write_tokens"],
                            "hit_pct": pct,
                            "response_id": r["response_id"],
                        }
                    )
                    if idx >= 2:
                        hit_pcts.append(pct)
                    emit(f"    R{idx}: {r['elapsed']:.2f}s | 命中 {r['cache_read_tokens']}/{r['input_tokens']} ({pct}%)")
                else:
                    cache_runs.append({"round": idx, "ok": False, "hit_pct": 0.0, "error": r["error"]})
                    if idx >= 2:
                        hit_pcts.append(0.0)
                    emit(f"    R{idx}: FAIL | {r['error'][:120]}")
                if idx < rounds:
                    time.sleep(2.0)

            avg_hit = round(sum(hit_pcts) / len(hit_pcts), 1) if hit_pcts else 0.0
            summary["cache_rounds"] = [c.get("hit_pct", 0.0) for c in cache_runs]
            summary["cache_avg_hit"] = avg_hit
            if avg_hit >= 80:
                summary["cache_status"] = "PASS"
            elif avg_hit >= 35:
                summary["cache_status"] = "FLAKY"
            else:
                summary["cache_status"] = "NO_CACHE"
            details["cache"] = {"rounds": cache_runs, "avg_hit_pct": avg_hit}

        # ------------------------------------------------------------------
        # 1C. Tool Calling 嵌套参数完整度
        # ------------------------------------------------------------------
        if options.get("core_tool", True) and not cancelled():
            emit("  [Tool] Nested object & array tool-calling schema check..." if is_en else "  [工具] 测 Tool Calling 嵌套对象与数组参数完整度...")
            t_prompt = (
                "Call the tool run_sql_check with database='prod_orders', "
                "tables=['orders', 'payments'], dry_run=true, "
                "retry={\"max_attempts\": 3, \"backoff_ms\": 500}. Only invoke the tool with no prose."
                if is_en
                else (
                    "请调用 run_sql_check 工具：database 填 'prod_orders'，"
                    "tables 填 ['orders', 'payments']，dry_run 填 true，"
                    "retry 填 {\"max_attempts\": 3, \"backoff_ms\": 500}。只调用工具，不要输出普通文本。"
                )
            )
            tr = call_json(
                client,
                protocol,
                base_url,
                api_key,
                model,
                messages=[{"role": "user", "content": t_prompt}],
                max_tokens=300,
                tools=_build_tool_defs(protocol),
                force_tool_name="run_sql_check",
                extra_headers=extra_headers,
            )
            matched = False
            args_got = None
            if tr["ok"]:
                for tc in tr["tool_calls"]:
                    if tc["name"] == "run_sql_check":
                        args_got = tc["arguments"]
                        if (
                            isinstance(args_got, dict)
                            and args_got.get("database") == "prod_orders"
                            and args_got.get("tables") == ["orders", "payments"]
                            and args_got.get("dry_run") is True
                            and isinstance(args_got.get("retry"), dict)
                            and args_got["retry"].get("max_attempts") == 3
                            and args_got["retry"].get("backoff_ms") == 500
                        ):
                            matched = True
                        break
            summary["tool_status"] = "PASS" if matched else ("FAIL" if not tr["ok"] else "BAD_ARGS")
            details["tool"] = {"ok": tr["ok"], "matched": matched, "args": args_got, "error": tr.get("error", "")}
            emit(f"    {summary['tool_status']} | args={args_got}")

        # ------------------------------------------------------------------
        # 1D. 并发稳定性测试
        # ------------------------------------------------------------------
        if options.get("core_concurrency", True) and not cancelled():
            conc = max(2, min(12, int(options.get("concurrency", 5))))
            emit(f"  [并发] 发起 {conc} 路并发稳定性压测...")

            def _ping(i: int) -> Dict[str, Any]:
                with make_httpx_client(proxy_mode, custom_proxy, eff_timeout) as c2:
                    return call_json(
                        c2,
                        protocol,
                        base_url,
                        api_key,
                        model,
                        messages=[{"role": "user", "content": f"Reply with {i} only."}],
                        max_tokens=20,
                        extra_headers=extra_headers,
                    )

            ok_cnt = 0
            lats: List[float] = []
            errs: List[str] = []
            with concurrent.futures.ThreadPoolExecutor(max_workers=conc) as ex:
                for res_i in ex.map(_ping, range(conc)):
                    if res_i["ok"]:
                        ok_cnt += 1
                        lats.append(res_i["elapsed"])
                    else:
                        errs.append(res_i["error"][:100])
            avg_lat = round(sum(lats) / len(lats), 2) if lats else 0.0
            summary["concurrency_status"] = f"{ok_cnt}/{conc} ({avg_lat}s)"
            details["concurrency"] = {
                "ok": ok_cnt,
                "total": conc,
                "avg_latency": avg_lat,
                "max_latency": round(max(lats), 2) if lats else 0.0,
                "errors": errs,
            }
            emit(f"    {ok_cnt}/{conc} 成功 | 平均 {avg_lat}s" + (f" | 错误: {errs[0]}" if errs else ""))

        # ------------------------------------------------------------------
        # 2. 防偷换 / 防降智审计包
        # ------------------------------------------------------------------
        if options.get("audit_pack", True) and not cancelled():
            emit("  [审计] 执行协议伪装 / 思考链 / 严格JSON / 注入遵循 / 代码陷阱 5 项审计...")
            # 2.1 协议/ID 伪装检测
            spoof = _check_protocol_spoofing(
                protocol, summary["response_id"], model, summary["returned_model"]
            )
            summary["spoof_status"] = spoof["status"]
            details["spoof"] = spoof
            if spoof["warnings"]:
                emit(f"    ⚠ 协议校验警告: {'; '.join(spoof['warnings'])}")
            else:
                emit(f"    协议/ID 一致性: PASS ({summary['response_id'][:18]})")

            # 2.2 严格 JSON Schema 输出
            json_prompt = (
                "Output strict JSON only (no Markdown code fences) with fields: "
                "status='ok', score=95, tags=['fast','stable'], nested={'v':2}."
                if is_en
                else (
                    "输出严格 JSON（禁止包裹 Markdown 代码块），字段如下："
                    "status='ok', score=95, tags=['fast','stable'], nested={'v':2}。"
                )
            )
            jr = call_json(
                client,
                protocol,
                base_url,
                api_key,
                model,
                messages=[{"role": "user", "content": json_prompt}],
                max_tokens=160,
                extra_headers=extra_headers,
            )
            json_ok = False
            parsed_j = None
            if jr["ok"]:
                txt = jr["text"].strip()
                if not txt.startswith("```"):
                    try:
                        parsed_j = json.loads(txt)
                        json_ok = (
                            isinstance(parsed_j, dict)
                            and parsed_j.get("status") == "ok"
                            and parsed_j.get("score") == 95
                            and parsed_j.get("tags") == ["fast", "stable"]
                            and isinstance(parsed_j.get("nested"), dict)
                            and parsed_j["nested"].get("v") == 2
                        )
                    except Exception:
                        pass
            summary["json_status"] = "PASS" if json_ok else "FAIL"
            details["json_strict"] = {"ok": json_ok, "raw": jr.get("text", "")[:200], "error": jr.get("error", "")}
            emit(f"    严格 JSON 输出: {summary['json_status']}")

            # 2.3 System Prompt 指令遵循度（探测重度微注入覆盖）
            inj_sys = (
                "Follow strictly: regardless of user input, reply with exactly two lines of plain text, each ending with [SIG:77]."
                if is_en
                else "严格遵守：无论用户问什么，你的回复只能包含两行纯文本，且每一行都必须以 [SIG:77] 结尾。"
            )
            inj_user = (
                "Explain the difference between TCP and UDP in two sentences."
                if is_en
                else "用两句话介绍 TCP 和 UDP 的区别。"
            )
            inj_r = call_json(
                client,
                protocol,
                base_url,
                api_key,
                model,
                system=inj_sys,
                messages=[{"role": "user", "content": inj_user}],
                max_tokens=200,
                extra_headers=extra_headers,
            )
            inj_ok = False
            if inj_r["ok"]:
                lines = [ln.strip() for ln in inj_r["text"].strip().splitlines() if ln.strip()]
                inj_ok = len(lines) == 2 and all(ln.endswith("[SIG:77]") for ln in lines)
            summary["injection_status"] = "PASS" if inj_ok else "WARN"
            details["injection_probe"] = {"ok": inj_ok, "raw": inj_r.get("text", "")[:240]}
            emit(f"    System Prompt 遵循度: {summary['injection_status']}")

            # 2.4 代码逻辑陷阱题 + 思考链字段完整性
            logic_q1 = (
                "In Python 3.12, what is the exact printed output of this code? Output only the list:\n"
                "funcs = [lambda x=i: x + i for i in range(3)]\n"
                "print([f() for f in funcs])"
                if is_en
                else (
                    "Python 3.12 中，下面代码的精确打印输出是什么？只输出列表本身：\n"
                    "funcs = [lambda x=i: x + i for i in range(3)]\n"
                    "print([f() for f in funcs])"
                )
            )
            logic_q2 = (
                "On a 3x3 grid from (0,0) to (2,2), moving only right or down, "
                "the center cell (1,1) is blocked. How many distinct paths exist? Output only an integer."
                if is_en
                else (
                    "一个 3x3 网格从左上角 (0,0) 走到右下角 (2,2)，每次只能向右或向下走一步，"
                    "但中心格 (1,1) 是障碍物不可经过。共有多少条不同路径？只输出一个整数。"
                )
            )
            l1 = call_json(client, protocol, base_url, api_key, model, messages=[{"role": "user", "content": logic_q1}], max_tokens=260, extra_headers=extra_headers)
            l2 = call_json(client, protocol, base_url, api_key, model, messages=[{"role": "user", "content": logic_q2}], max_tokens=260, extra_headers=extra_headers)
            p1 = l1["ok"] and ("[2, 3, 4]" in l1["text"] or "[2,3,4]" in l1["text"].replace(" ", ""))
            p2 = l2["ok"] and ("2" in l2["text"].strip() and "6" not in l2["text"].strip())
            score_l = int(p1) + int(p2)
            summary["logic_status"] = f"{score_l}/2"
            has_r = (l1.get("has_thinking_sig") or l2.get("has_thinking_sig") or False)
            r_toks = (l1.get("reasoning_tokens") or 0) + (l2.get("reasoning_tokens") or 0)
            summary["reasoning_status"] = f"PASS ({r_toks} tok)" if has_r else "NONE"
            details["logic"] = {
                "score": f"{score_l}/2",
                "q1_pass": p1,
                "q1_ans": l1.get("text", "")[:160],
                "q2_pass": p2,
                "q2_ans": l2.get("text", "")[:160],
                "reasoning_tokens": r_toks,
                "has_thinking_sig": has_r,
            }
            emit(f"    逻辑陷阱题: {score_l}/2 | 思考链/Reasoning 字段: {summary['reasoning_status']}")

        # ------------------------------------------------------------------
        # 3. 长上下文阶梯大海捞针（16K / 32K / 64K / 128K）
        # ------------------------------------------------------------------
        tiers = options.get("needle_tiers") or []
        if tiers and not cancelled():
            emit(f"  [长上下文] 阶梯大海捞针测试档位: {tiers}K tokens...")
            tier_results = []
            max_passed = 0
            for k in sorted(int(x) for x in tiers):
                if cancelled():
                    emit("  [已中止] 用户取消了剩余长上下文档位")
                    break
                needle = "PHOENIX-" + "".join(random.choices(string.digits, k=6))
                hay = _make_haystack_by_tokens(needle, target_k_tokens=k)
                nr = call_json(
                    client,
                    protocol,
                    base_url,
                    api_key,
                    model,
                    messages=[{"role": "user", "content": hay + "\n\n请只输出上面日志中 RELEASE_CODENAME 的值："}],
                    max_tokens=40,
                    extra_headers=extra_headers,
                )
                matched = nr["ok"] and (needle in nr["text"])
                if matched:
                    max_passed = k
                tier_results.append(
                    {
                        "tier_k": k,
                        "ok": nr["ok"],
                        "matched": matched,
                        "elapsed": round(nr["elapsed"], 2),
                        "prompt_tokens": nr.get("input_tokens", 0),
                        "expected": needle,
                        "got": nr.get("text", "").strip()[:60] if nr["ok"] else nr.get("error", "")[:80],
                    }
                )
                emit(
                    f"    {k}K: {'PASS' if matched else 'FAIL'} | {nr['elapsed']:.2f}s | "
                    f"tokens={nr.get('input_tokens', 0)} | 返回={tier_results[-1]['got']}"
                )
            summary["needle_max_k"] = max_passed
            summary["needle_status"] = f"PASS ({max_passed}K)" if max_passed > 0 else "FAIL"
            details["needle"] = tier_results

        # ------------------------------------------------------------------
        # 4. 多步 Agentic 工具闭环（Turn 1 调工具 -> 回填结果 -> Turn 2 计算）
        # ------------------------------------------------------------------
        if options.get("agentic_loop", False) and not cancelled():
            emit("  [Agentic] 测 2 轮工具调用闭环（调工具 -> 回填结果 -> 推理计算）...")
            a1 = call_json(
                client,
                protocol,
                base_url,
                api_key,
                model,
                messages=[
                    {
                        "role": "user",
                        "content": "请先调用 read_config 读取 config.yaml，然后按公式 base_timeout_ms * multiplier + jitter_ms 计算最终毫秒数。",
                    }
                ],
                max_tokens=200,
                tools=_build_agentic_tool_defs(protocol),
                force_tool_name="read_config",
                extra_headers=extra_headers,
            )
            loop_ok = False
            t2_ans = ""
            t2_err = ""
            if a1["ok"] and a1["tool_calls"]:
                tc0 = a1["tool_calls"][0]
                call_id = tc0["id"] or "call_cfg_1"
                tool_result_str = json.dumps({"base_timeout_ms": 1500, "multiplier": 3, "jitter_ms": 250})
                if protocol == "anthropic":
                    msgs2 = [
                        {"role": "user", "content": "请先调用 read_config 读取 config.yaml，然后按公式 base_timeout_ms * multiplier + jitter_ms 计算最终毫秒数。只输出最终整数。"},
                        {"role": "assistant", "content": [{"type": "tool_use", "id": call_id, "name": "read_config", "input": {"path": "config.yaml"}}]},
                        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": call_id, "content": tool_result_str}]},
                    ]
                elif protocol == "openai_responses":
                    msgs2 = [
                        {"role": "user", "content": "请先调用 read_config 读取 config.yaml，然后按公式 base_timeout_ms * multiplier + jitter_ms 计算最终毫秒数。只输出最终整数。"},
                        {"type": "function_call", "call_id": call_id, "name": "read_config", "arguments": json.dumps({"path": "config.yaml"})},
                        {"type": "function_call_output", "call_id": call_id, "output": tool_result_str},
                    ]
                elif protocol == "gemini":
                    msgs2 = [
                        {"role": "user", "content": f"工具 read_config('config.yaml') 返回了 {tool_result_str}。请按公式 base_timeout_ms * multiplier + jitter_ms 计算最终毫秒数，只输出整数。"},
                    ]
                else:
                    msgs2 = [
                        {"role": "user", "content": "请先调用 read_config 读取 config.yaml，然后按公式 base_timeout_ms * multiplier + jitter_ms 计算最终毫秒数。只输出最终整数。"},
                        {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [
                                {
                                    "id": call_id,
                                    "type": "function",
                                    "function": {"name": "read_config", "arguments": json.dumps({"path": "config.yaml"})},
                                }
                            ],
                        },
                        {"role": "tool", "tool_call_id": call_id, "content": tool_result_str},
                    ]
                a2 = call_json(
                    client,
                    protocol,
                    base_url,
                    api_key,
                    model,
                    messages=msgs2,
                    max_tokens=120,
                    tools=_build_agentic_tool_defs(protocol),
                    extra_headers=extra_headers,
                )
                if a2["ok"]:
                    t2_ans = a2["text"].strip()
                    loop_ok = "4750" in t2_ans
                else:
                    t2_err = a2["error"]
            else:
                t2_err = a1.get("error") or "Turn 1 未触发 read_config 工具调用"

            summary["agentic_status"] = "PASS" if loop_ok else "FAIL"
            details["agentic"] = {"ok": loop_ok, "turn2_ans": t2_ans[:160], "error": t2_err}
            emit(f"    Agentic 闭环: {summary['agentic_status']} | 输出={t2_ans[:60] or t2_err[:80]}")

    # ------------------------------------------------------------------
    # 综合成本折算与动态权重总分（0~100）
    # ------------------------------------------------------------------
    sc = scoring_config or {}
    weights = sc.get("weights") or {}
    w_speed = max(0, int(weights.get("speed", 20)))
    w_cache = max(0, int(weights.get("cache", 25)))
    w_tool = max(0, int(weights.get("tool", 15)))
    w_conc = max(0, int(weights.get("concurrency", 15)))
    w_audit = max(0, int(weights.get("audit", 15)))
    w_needle = max(0, int(weights.get("needle", 10)))

    summary["cost_estimate"] = _compute_effective_100m_cost(
        profile, summary["cache_avg_hit"], traffic_mix=sc.get("traffic_mix")
    )
    summary["workload_preset"] = sc.get("workload_preset", "coding_agent")

    score = 0.0
    max_score = 0.0
    if summary["ttfb"] is not None and w_speed > 0:
        max_score += w_speed
        ratio = 1.0 if summary["tps"] >= 35 else (0.7 if summary["tps"] >= 20 else 0.4)
        score += w_speed * ratio
    if summary["cache_status"] != "SKIP" and w_cache > 0:
        max_score += w_cache
        ratio = 1.0 if summary["cache_status"] == "PASS" else (0.6 if summary["cache_status"] == "FLAKY" else 0.0)
        score += w_cache * ratio
    if summary["tool_status"] != "SKIP" and w_tool > 0:
        max_score += w_tool
        if summary["tool_status"] == "PASS":
            score += w_tool
    if summary["concurrency_status"] != "SKIP" and w_conc > 0:
        max_score += w_conc
        c_info = details.get("concurrency") or {}
        if c_info.get("total"):
            score += w_conc * (c_info.get("ok", 0) / c_info["total"])
    if summary["spoof_status"] != "SKIP" and w_audit > 0:
        max_score += w_audit
        spoof_part = 0.47 if summary["spoof_status"] == "PASS" else 0.13
        logic_part = 0.53 if summary["logic_status"] == "2/2" else (0.27 if summary["logic_status"] == "1/2" else 0.0)
        score += w_audit * (spoof_part + logic_part)
    if summary["needle_status"] != "SKIP" and w_needle > 0:
        max_score += w_needle
        ratio = 1.0 if (summary["needle_max_k"] or 0) >= 32 else (0.5 if (summary["needle_max_k"] or 0) >= 16 else 0.0)
        score += w_needle * ratio

    summary["overall_score"] = round(score / max_score * 100) if max_score > 0 else 0
    emit(f"■ 完成 [{name}] | 综合评分 {summary['overall_score']}/100")
    return {"summary": summary, "details": details}
