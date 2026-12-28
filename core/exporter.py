"""
Markdown 体检报告导出器
"""

import datetime
from typing import Any, Dict, List


def format_timestamp(ts: int) -> str:
    return datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")


def export_runs_markdown(runs: List[Dict[str, Any]]) -> str:
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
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
        cost_str = (
            f"¥{cost['effective_100m']} (理想 ¥{cost['ideal_100m']})"
            if cost.get("has_price")
            else "未填单价"
        )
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

    lines.extend(["", "## 二、分站点明细", ""])
    for r in runs:
        s = r.get("summary") or {}
        d = r.get("details") or {}
        lines.append(f"### {r['profile_name']} — `{r['model']}`（{format_timestamp(r['created_at'])}）")
        lines.append(f"- 代理模式：`{r.get('proxy_mode', 'system')}` ｜ 预设：`{r.get('preset', '-')}` ｜ 返回模型：`{s.get('returned_model', '-')}` ｜ ID：`{s.get('response_id', '-')}`")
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
