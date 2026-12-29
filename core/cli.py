"""
RelayBench 无头 CLI 体检入口：
用法示例：
  python app.py --bench
  python app.py --bench --tag prod --preset standard --parallel --json report.json --md report.md
  python app.py --bench --station "Relay A" --lang en
"""

import concurrent.futures
import json
from pathlib import Path
import sys
import time
import uuid
from typing import Any, Dict, List, Optional

from .exporter import export_runs_csv, export_runs_json, export_runs_markdown
from .storage import Storage
from .suites import run_benchmark


PRESET_OPTIONS: Dict[str, Dict[str, Any]] = {
    "quick": {
        "preset": "quick",
        "core_speed": True,
        "speed_samples": 1,
        "core_cache": True,
        "cache_rounds": 3,
        "core_tool": True,
        "core_concurrency": False,
        "concurrency": 5,
        "audit_pack": True,
        "needle_tiers": [],
        "agentic_loop": False,
    },
    "standard": {
        "preset": "standard",
        "core_speed": True,
        "speed_samples": 3,
        "core_cache": True,
        "cache_rounds": 5,
        "core_tool": True,
        "core_concurrency": True,
        "concurrency": 5,
        "audit_pack": True,
        "needle_tiers": [16, 32],
        "agentic_loop": False,
    },
    "deep": {
        "preset": "deep",
        "core_speed": True,
        "speed_samples": 3,
        "core_cache": True,
        "cache_rounds": 5,
        "core_tool": True,
        "core_concurrency": True,
        "concurrency": 8,
        "audit_pack": True,
        "needle_tiers": [16, 32, 64, 128],
        "agentic_loop": True,
    },
}


def run_cli_bench(
    storage: Storage,
    tag: str = "",
    station: str = "",
    preset: str = "quick",
    lang: str = "en",
    parallel: bool = False,
    json_out: str = "",
    md_out: str = "",
    csv_out: str = "",
    speed_samples: Optional[int] = None,
) -> int:
    profiles = storage.list_profiles()
    tag_q = tag.strip().lower()
    station_q = station.strip().lower()

    selected: List[Dict[str, Any]] = []
    for p in profiles:
        if tag_q:
            tags = [x.strip().lower() for x in (p.get("tags") or "").split(",") if x.strip()]
            if tag_q not in tags:
                continue
        if station_q and station_q not in p["name"].lower() and station_q not in p["model"].lower():
            continue
        if p.get("key_status") == "placeholder":
            continue
        selected.append(p)

    if not selected:
        print("RelayBench CLI: No matching ready stations found.", file=sys.stderr)
        return 1

    st = storage.get_settings()
    proxy_mode = st.get("proxy_mode", "system")
    custom_proxy = st.get("custom_proxy", "")
    timeout_sec = float(st.get("timeout_sec", "90") or 90)
    scoring_cfg = storage.get_scoring_config()

    opts = dict(PRESET_OPTIONS.get(preset, PRESET_OPTIONS["quick"]))
    opts["lang"] = lang
    if speed_samples is not None:
        opts["speed_samples"] = max(1, min(5, int(speed_samples)))

    batch_id = f"cli-{uuid.uuid4().hex[:8]}"
    print(f"RelayBench CLI | batch={batch_id} | stations={len(selected)} | preset={opts['preset']} | parallel={parallel}", flush=True)

    saved_runs: List[Dict[str, Any]] = []

    def _run_one(p_meta: Dict[str, Any]) -> Dict[str, Any]:
        prof = storage.get_profile_with_secret(int(p_meta["id"]))
        if not prof:
            raise RuntimeError(f"Station not found: {p_meta['id']}")
        res = run_benchmark(
            profile=prof,
            options=opts,
            proxy_mode=proxy_mode,
            custom_proxy=custom_proxy,
            timeout_sec=timeout_sec,
            log=lambda msg: print(f"  {msg}", flush=True),
            scoring_config=scoring_cfg,
        )
        run_id = storage.save_run(
            batch_id=batch_id,
            profile_id=prof["id"],
            profile_name=prof["name"],
            protocol=prof["protocol"],
            model=prof["model"],
            preset=opts["preset"],
            proxy_mode=proxy_mode,
            summary=res["summary"],
            details=res["details"],
        )
        return {
            "id": run_id,
            "batch_id": batch_id,
            "profile_id": prof["id"],
            "profile_name": prof["name"],
            "protocol": prof["protocol"],
            "model": prof["model"],
            "preset": opts["preset"],
            "proxy_mode": proxy_mode,
            "summary": res["summary"],
            "details": res["details"],
            "created_at": int(time.time()),
        }

    if parallel and len(selected) > 1:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, len(selected))) as ex:
            futs = [ex.submit(_run_one, p) for p in selected]
            for f in futs:
                saved_runs.append(f.result())
    else:
        for p in selected:
            saved_runs.append(_run_one(p))

    saved_runs.sort(key=lambda r: r["summary"].get("overall_score", 0), reverse=True)

    print("\n=== RelayBench Summary ===", flush=True)
    print(f"{'Station':<24} {'Model':<24} {'Score':>5} {'TTFB':>7} {'TPS':>7} {'Cache':>10}", flush=True)
    print("-" * 82, flush=True)
    for r in saved_runs:
        s = r["summary"]
        ttfb = f"{s['ttfb']:.2f}s" if s.get("ttfb") is not None else "-"
        tps = f"{s['tps']:.1f}" if s.get("tps") is not None else "-"
        cache = f"{s.get('cache_status', 'SKIP')} {s.get('cache_avg_hit') or 0:.0f}%" if s.get("cache_status") != "SKIP" else "SKIP"
        print(f"{r['profile_name'][:23]:<24} {r['model'][:23]:<24} {s.get('overall_score', 0):>5} {ttfb:>7} {tps:>7} {cache:>10}", flush=True)

    if json_out:
        Path(json_out).write_text(export_runs_json(saved_runs), encoding="utf-8")
        print(f"Saved JSON report: {json_out}", flush=True)
    if md_out:
        Path(md_out).write_text(export_runs_markdown(saved_runs, lang=lang), encoding="utf-8")
        print(f"Saved Markdown report: {md_out}", flush=True)
    if csv_out:
        Path(csv_out).write_text(export_runs_csv(saved_runs, lang=lang), encoding="utf-8")
        print(f"Saved CSV report: {csv_out}", flush=True)

    any_ok = any((r["summary"].get("overall_score") or 0) > 0 for r in saved_runs)
    return 0 if any_ok else 1
