"""
多格式双语体检报告导出器（Markdown / CSV / JSON，支持 zh-CN 与 en）
"""

import csv
import datetime
import io
import json
from typing import Any, Dict, List


CURRENCY_SYMBOLS: Dict[str, str] = {
    "RMB": "¥",
    "USD": "$",
    "EUR": "€",
    "JPY": "¥",
}


def format_timestamp(ts: int) -> str:
    return datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")


def _fmt_cost(cost: Dict[str, Any], is_en: bool) -> str:
    if not cost or not cost.get("has_price"):
        return "Unpriced" if is_en else "未填单价"
    sym = CURRENCY_SYMBOLS.get(str(cost.get("currency", "RMB")).upper(), "¥")
    if is_en:
        return f"{sym}{cost['effective_100m']} (ideal {sym}{cost['ideal_100m']})"
    return f"{sym}{cost['effective_100m']} (理想 {sym}{cost['ideal_100m']})"


def export_runs_markdown(runs: List[Dict[str, Any]], lang: str = "zh-CN") -> str:
    is_en = str(lang).lower().startswith("en")
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if is_en:
        lines = [
            "# RelayBench Benchmark & Audit Report",
            "",
            f"> Generated: {now_str} | Samples: {len(runs)}",
            "",
            "## 1. Comparison Matrix",
            "",
            "| Station | Model | Protocol | Time | Score | TTFB | TPS | Sticky Cache | Tool | Concurrency | Anti-Spoof | Logic | Long Context | Effective / 100M |",
            "|---|---|---|---|---:|---:|---:|---:|---|---|---|---|---|---:|",
        ]
    else:
        lines = [
            "# RelayBench 中转站体检报告",
            "",
            f"> 生成时间：{now_str} ｜ 样本数量：{len(runs)} 条",
            "",
            "## 一、横向核心指标总表",
            "",
            "| 站点 | 模型 | 协议 | 时间 | 综合分 | TTFB | 吞吐 | 粘滞缓存均值 | Tool Calling | 并发 | 防伪审计 | 逻辑 | 长上下文 | 实测折算每亿 Token 成本 |",
            "|---|---|---|---|---:|---:|---:|---:|---|---|---|---|---|---:|",
        ]

    for r in runs:
        s = r.get("summary") or {}
        cost = s.get("cost_estimate") or {}
        cost_str = _fmt_cost(cost, is_en)
        ttfb = f"{s['ttfb']}s" if s.get("ttfb") is not None else "-"
        tps = f"{s['tps']} t/s" if s.get("tps") is not None else "-"
        cache_s = (
            f"{s['cache_avg_hit']}% ({s['cache_status']})"
            if s.get("cache_avg_hit") is not None
            else s.get("cache_status", "-")
        )
        lines.append(
            f"| {r['profile_name']} | `{r['model']}` | `{r['protocol']}` | {format_timestamp(r['created_at'])} | "
            f"**{s.get('overall_score', 0)}** | {ttfb} | {tps} | {cache_s} | {s.get('tool_status', '-')} | "
            f"{s.get('concurrency_status', '-')} | {s.get('spoof_status', '-')} | {s.get('logic_status', '-')} | "
            f"{s.get('needle_status', '-')} | {cost_str} |"
        )

    lines.extend(["", "## 2. Per-Station Diagnostics" if is_en else "## 二、分站点明细", ""])
    for r in runs:
        s = r.get("summary") or {}
        d = r.get("details") or {}
        lines.append(f"### {r['profile_name']} — `{r['model']}` ({format_timestamp(r['created_at'])})")
        if is_en:
            lines.append(
                f"- Proxy: `{r.get('proxy_mode', 'system')}` | Preset: `{r.get('preset', '-')}` | "
                f"Returned Model: `{s.get('returned_model', '-')}` | Response ID: `{s.get('response_id', '-')}`"
            )
            if s.get("cache_rounds"):
                curve = " -> ".join(f"{x}%" for x in s["cache_rounds"])
                lines.append(f"- Sticky Cache Curve: `{curve}` (Turn 2+ avg **{s.get('cache_avg_hit')}%**)")
            spoof = d.get("spoof") or {}
            if spoof.get("warnings"):
                lines.append(f"- Protocol Warnings: {'; '.join(spoof['warnings'])}")
            needle = d.get("needle") or []
            if needle:
                n_desc = " / ".join(
                    f"{item['tier_k']}K {'PASS' if item['matched'] else 'FAIL'} ({item['elapsed']}s)"
                    for item in needle
                )
                lines.append(f"- Long-Context Tiers: {n_desc}")
            if s.get("agentic_status") not in (None, "SKIP"):
                lines.append(f"- Agentic 2-Turn Loop: {s['agentic_status']}")
        else:
            lines.append(
                f"- 代理模式：`{r.get('proxy_mode', 'system')}` ｜ 预设：`{r.get('preset', '-')}` ｜ "
                f"返回模型：`{s.get('returned_model', '-')}` ｜ ID：`{s.get('response_id', '-')}`"
            )
            if s.get("cache_rounds"):
                curve = " → ".join(f"{x}%" for x in s["cache_rounds"])
                lines.append(f"- 粘滞缓存曲线：`{curve}`（第 2 轮起均值 **{s.get('cache_avg_hit')}%**）")
            spoof = d.get("spoof") or {}
            if spoof.get("warnings"):
                lines.append(f"- 协议审计告警：{'；'.join(spoof['warnings'])}")
            needle = d.get("needle") or []
            if needle:
                n_desc = " / ".join(
                    f"{item['tier_k']}K {'PASS' if item['matched'] else 'FAIL'}({item['elapsed']}s)"
                    for item in needle
                )
                lines.append(f"- 长上下文阶梯：{n_desc}")
            if s.get("agentic_status") not in (None, "SKIP"):
                lines.append(f"- Agentic 2 轮工具闭环：{s['agentic_status']}")
        lines.append("")

    return "\n".join(lines)


def export_runs_csv(runs: List[Dict[str, Any]], lang: str = "zh-CN") -> str:
    is_en = str(lang).lower().startswith("en")
    buf = io.StringIO()
    writer = csv.writer(buf)
    headers = (
        [
            "Time", "Station", "Model", "Protocol", "Proxy", "Score", "TTFB_s", "TPS",
            "Cache_Status", "Cache_Avg_Pct", "Cache_Curve", "Tool", "Concurrency",
            "Spoof", "Logic", "Needle", "Agentic", "Currency", "Effective_100M", "Ideal_100M",
        ]
        if is_en
        else [
            "检测时间", "站点", "模型", "协议", "代理", "综合分", "TTFB(s)", "吞吐(t/s)",
            "缓存状态", "缓存均值(%)", "缓存曲线", "Tool", "并发", "防伪", "逻辑",
            "长上下文", "Agentic", "币种", "实测每亿成本", "理想每亿成本",
        ]
    )
    writer.writerow(headers)
    for r in runs:
        s = r.get("summary") or {}
        c = s.get("cost_estimate") or {}
        curve = "->".join(str(x) for x in (s.get("cache_rounds") or []))
        writer.writerow([
            format_timestamp(r["created_at"]),
            r.get("profile_name", ""),
            r.get("model", ""),
            r.get("protocol", ""),
            r.get("proxy_mode", ""),
            s.get("overall_score", 0),
            s.get("ttfb", ""),
            s.get("tps", ""),
            s.get("cache_status", ""),
            s.get("cache_avg_hit", ""),
            curve,
            s.get("tool_status", ""),
            s.get("concurrency_status", ""),
            s.get("spoof_status", ""),
            s.get("logic_status", ""),
            s.get("needle_status", ""),
            s.get("agentic_status", ""),
            c.get("currency", "") if c.get("has_price") else "",
            c.get("effective_100m", "") if c.get("has_price") else "",
            c.get("ideal_100m", "") if c.get("has_price") else "",
        ])
    # UTF-8 BOM for seamless Excel open on Windows/macOS
    return "\ufeff" + buf.getvalue()


def export_runs_json(runs: List[Dict[str, Any]]) -> str:
    payload = {
        "schema": "relaybench.runs.v1",
        "exported_at": datetime.datetime.now().isoformat(),
        "count": len(runs),
        "runs": runs,
    }
    return json.dumps(payload, ensure_ascii=False, indent=2)
