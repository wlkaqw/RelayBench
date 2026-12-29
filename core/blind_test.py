"""
双站并跑盲测引擎（中英双语内置工程题库 + 自定义请求头与超时覆盖）：
- 内置 4 道高区分度编程/架构/排错盲测题（提供地道中英双语版本），同时支持用户自建题库
- 并行请求两家中转站，返回 TTFB、总耗时、吞吐速度、Token 用量与完整输出文本
"""

import concurrent.futures
from typing import Any, Dict, List

from .protocols import call_stream, make_httpx_client


BUILTIN_PROMPTS_BY_LANG: Dict[str, List[Dict[str, str]]] = {
    "zh-CN": [
        {
            "id": "concurrency_rate_limiter",
            "title": "高并发滑动窗口限流器（防竞态与内存泄漏）",
            "prompt": (
                "用 Python 实现一个线程安全的滑动窗口限流器 `SlidingWindowLimiter(max_requests, window_sec)`：\n"
                "1. 支持按 `user_id` 独立限流，提供 `allow(user_id) -> bool`；\n"
                "2. 防止长期运行后海量不活跃 `user_id` 导致内存泄漏（需给出清理策略且不阻塞主路径）；\n"
                "3. 简述在高并发下为什么不能只用全局一把大锁，并给出改进后的完整可运行代码。"
            ),
        },
        {
            "id": "async_retry_bugfix",
            "title": "异步重试与连接池泄漏代码重构",
            "prompt": (
                "审查下面这段 Python 异步爬虫片段，指出其中全部隐藏 Bug（至少 4 个），并给出生产级重构代码：\n"
                "```python\n"
                "async def fetch_all(urls):\n"
                "    results = []\n"
                "    for url in urls:\n"
                "        for _ in range(3):\n"
                "            try:\n"
                "                client = httpx.AsyncClient()\n"
                "                r = await client.get(url)\n"
                "                results.append(r.json())\n"
                "                break\n"
                "            except:\n"
                "                time.sleep(1)\n"
                "    return results\n"
                "```"
            ),
        },
        {
            "id": "sql_perf_tuning",
            "title": "千万级订单表 SQL 慢查询诊断与索引设计",
            "prompt": (
                "MySQL 8.0 订单表 `orders` 有 3,000 万行，字段 `(id PK, user_id, status, shop_id, created_at, amount)`。\n"
                "业务高频查询：`SELECT id, amount, created_at FROM orders WHERE user_id = ? AND status IN (1, 2) ORDER BY created_at DESC LIMIT 20 OFFSET 20000;`。\n"
                "1. 解释为什么加了 `(user_id, status, created_at)` 联合索引在深分页时仍然极慢；\n"
                "2. 给出最优联合索引顺序与游标/延迟关联改写方案，对比两种改写的执行计划差异。"
            ),
        },
        {
            "id": "ts_type_gymnastics",
            "title": "TypeScript 严格类型与运行时校验联动",
            "prompt": (
                "设计一个零外部依赖的 TypeScript 工具类型与轻量运行时校验器，实现：\n"
                "1. 从 Schema 对象自动推导出精确的静态类型（支持必填、可选、嵌套对象、字符串字面量联合）；\n"
                "2. 运行时 `parse(input)` 校验失败时返回带完整字段路径（如 `user.roles[1]`）的错误数组；\n"
                "3. 给出完整代码与边界测试用例。"
            ),
        },
    ],
    "en": [
        {
            "id": "concurrency_rate_limiter",
            "title": "Thread-Safe Sliding Window Rate Limiter (Anti-Leak)",
            "prompt": (
                "Implement a thread-safe `SlidingWindowLimiter(max_requests, window_sec)` in Python:\n"
                "1. Enforce per-`user_id` rate limits via `allow(user_id) -> bool`;\n"
                "2. Prevent unbounded memory growth from millions of inactive `user_id` keys without blocking the hot path;\n"
                "3. Explain why a single global lock becomes a contention bottleneck under high concurrency and provide the improved, runnable implementation."
            ),
        },
        {
            "id": "async_retry_bugfix",
            "title": "Async Retry & Connection Pool Leak Refactor",
            "prompt": (
                "Audit the Python async fetcher below, identify at least 4 subtle production bugs, and provide a production-grade rewrite:\n"
                "```python\n"
                "async def fetch_all(urls):\n"
                "    results = []\n"
                "    for url in urls:\n"
                "        for _ in range(3):\n"
                "            try:\n"
                "                client = httpx.AsyncClient()\n"
                "                r = await client.get(url)\n"
                "                results.append(r.json())\n"
                "                break\n"
                "            except:\n"
                "                time.sleep(1)\n"
                "    return results\n"
                "```"
            ),
        },
        {
            "id": "sql_perf_tuning",
            "title": "30M-Row MySQL Deep Pagination & Index Design",
            "prompt": (
                "A MySQL 8.0 `orders` table has 30M rows with columns `(id PK, user_id, status, shop_id, created_at, amount)`.\n"
                "Hot query: `SELECT id, amount, created_at FROM orders WHERE user_id = ? AND status IN (1, 2) ORDER BY created_at DESC LIMIT 20 OFFSET 20000;`.\n"
                "1. Explain why a composite index `(user_id, status, created_at)` still degrades sharply at deep offsets;\n"
                "2. Propose the optimal index design plus keyset pagination and deferred-join rewrites, comparing their `EXPLAIN` plans."
            ),
        },
        {
            "id": "ts_type_gymnastics",
            "title": "Zero-Dep TypeScript Schema Inference & Runtime Validator",
            "prompt": (
                "Design a zero-dependency TypeScript schema builder and runtime validator that:\n"
                "1. Infers exact static types from schema definitions (required/optional fields, nested objects, string literal unions);\n"
                "2. Returns structured validation errors with exact field paths (e.g., `user.roles[1]`) from `parse(input)`;\n"
                "3. Includes complete TypeScript code and edge-case tests."
            ),
        },
    ],
}

BUILTIN_PROMPTS: List[Dict[str, str]] = BUILTIN_PROMPTS_BY_LANG["zh-CN"]


def run_blind_comparison(
    left_profile: Dict[str, Any],
    right_profile: Dict[str, Any],
    prompt_text: str,
    proxy_mode: str = "system",
    custom_proxy: str = "",
    timeout_sec: float = 120.0,
) -> Dict[str, Any]:
    def _run_one(p: Dict[str, Any]) -> Dict[str, Any]:
        eff_timeout = float(p.get("timeout_override") or 0.0) or timeout_sec
        with make_httpx_client(proxy_mode, custom_proxy, eff_timeout) as client:
            return call_stream(
                client,
                p["protocol"],
                p["base_url"],
                p["api_key"],
                p["model"],
                messages=[{"role": "user", "content": prompt_text}],
                max_tokens=1600,
                extra_headers=p.get("custom_headers") or None,
            )

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        f_left = ex.submit(_run_one, left_profile)
        f_right = ex.submit(_run_one, right_profile)
        res_left = f_left.result()
        res_right = f_right.result()

    return {"left": res_left, "right": res_right}
