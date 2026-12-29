"""
RelayBench — 跨平台本地 API 中转站体检与审计桌面应用 / 浏览器 Web 服务入口
支持：
1. 原生桌面模式（pywebview：Windows Edge WebView2 / macOS Cocoa / Linux GTK）
2. 浏览器 Web 服务模式：`python app.py --web [--host 127.0.0.1] [--port 8765] [--no-browser]`
"""

import argparse
import base64
import concurrent.futures
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import random
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.blind_test import BUILTIN_PROMPTS, BUILTIN_PROMPTS_BY_LANG, run_blind_comparison
from core.cli import PRESET_OPTIONS, run_cli_bench
from core.env_detect import build_config_snippet, scan_local_configs
from core.exporter import export_runs_csv, export_runs_json, export_runs_markdown
from core.protocols import fetch_models
from core.storage import Storage, is_local_url, parse_custom_headers
from core.suites import run_benchmark


def get_ui_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS) / "ui"
    here = Path(__file__).resolve().parent / "ui"
    if here.is_dir():
        return here
    # Fallback for pip / pipx / uvx wheel installation (share/relaybench/ui)
    for base in (Path(sys.prefix), Path(sys.base_prefix)):
        shared = base / "share" / "relaybench" / "ui"
        if shared.is_dir():
            return shared
    return here


class BridgeAPI:
    def __init__(self, storage: Storage, runtime_mode: str = "desktop") -> None:
        self.storage = storage
        self.runtime_mode = runtime_mode
        self._window: Any = None
        self._lock = threading.Lock()
        self._bench_cancel = threading.Event()
        self._blind_cancel = threading.Event()
        self._detected_cache: List[Dict[str, Any]] = []
        self._watch_stop = threading.Event()
        self._watch_running = False
        self._bench_state: Dict[str, Any] = {
            "running": False,
            "cancelled": False,
            "started_at": 0.0,
            "batch_id": "",
            "progress": 0,
            "total": 0,
            "current_name": "",
            "logs": [],
            "results": [],
            "error": "",
        }
        self._blind_state: Dict[str, Any] = {
            "running": False,
            "cancelled": False,
            "run_token": "",
            "started_at": 0.0,
            "result": None,
            "error": "",
        }

    def attach_window(self, window: Any) -> None:
        self._window = window

    def start_watch_daemon(self) -> None:
        threading.Thread(target=self._watch_loop, daemon=True, name="RelayBenchWatch").start()

    def _watch_loop(self) -> None:
        while not self._watch_stop.wait(30.0):
            try:
                st = self.storage.get_settings()
                if str(st.get("watch_enabled", "0")) != "1":
                    continue
                interval_h = max(0.5, float(st.get("watch_interval_hours", "4") or 4))
                last_at = float(st.get("watch_last_run_at", "0") or 0)
                if time.time() - last_at < interval_h * 3600.0:
                    continue
                with self._lock:
                    if self._bench_state["running"] or self._watch_running:
                        continue
                self._run_scheduled_watch_once()
            except Exception:
                pass

    def _run_scheduled_watch_once(self) -> Dict[str, Any]:
        with self._lock:
            if self._watch_running or self._bench_state["running"]:
                return {"ok": False, "error": "Another benchmark is currently running"}
            self._watch_running = True
        try:
            st = self.storage.get_settings()
            tag_q = str(st.get("watch_tag") or "").strip().lower()
            preset = str(st.get("watch_preset") or "quick")
            opts = dict(PRESET_OPTIONS.get(preset, PRESET_OPTIONS["quick"]))
            opts["lang"] = st.get("language") or "zh-CN"
            profiles = self.storage.list_profiles()
            targets = []
            for p in profiles:
                if p.get("key_status") == "placeholder":
                    continue
                if tag_q:
                    tags = [x.strip().lower() for x in (p.get("tags") or "").split(",") if x.strip()]
                    if tag_q not in tags:
                        continue
                targets.append(p)
            if not targets:
                status_msg = "Skipped: no matching ready stations"
                self.storage.save_settings({"watch_last_run_at": str(int(time.time())), "watch_last_status": status_msg})
                return {"ok": False, "error": status_msg}

            proxy_mode = st.get("proxy_mode", "system")
            custom_proxy = st.get("custom_proxy", "")
            timeout_sec = float(st.get("timeout_sec", "90") or 90)
            scoring_cfg = self.storage.get_scoring_config()
            batch_id = f"watch-{uuid.uuid4().hex[:8]}"
            ok_cnt = 0
            for p_meta in targets:
                prof = self.storage.get_profile_with_secret(int(p_meta["id"]))
                if not prof:
                    continue
                out = run_benchmark(
                    profile=prof,
                    options=opts,
                    proxy_mode=proxy_mode,
                    custom_proxy=custom_proxy,
                    timeout_sec=timeout_sec,
                    scoring_config=scoring_cfg,
                )
                self.storage.save_run(
                    batch_id=batch_id,
                    profile_id=prof["id"],
                    profile_name=prof["name"],
                    protocol=prof["protocol"],
                    model=prof["model"],
                    preset=preset,
                    proxy_mode=proxy_mode,
                    summary=out["summary"],
                    details=out["details"],
                )
                ok_cnt += 1
            status_msg = f"OK ({ok_cnt} station(s) @ {time.strftime('%H:%M')})"
            self.storage.save_settings({"watch_last_run_at": str(int(time.time())), "watch_last_status": status_msg})
            return {"ok": True, "count": ok_cnt, "status": status_msg}
        except Exception as e:
            err_msg = f"Error: {str(e)[:80]}"
            self.storage.save_settings({"watch_last_run_at": str(int(time.time())), "watch_last_status": err_msg})
            return {"ok": False, "error": err_msg}
        finally:
            with self._lock:
                self._watch_running = False

    def trigger_watch_now(self) -> Dict[str, Any]:
        with self._lock:
            if self._watch_running or self._bench_state["running"]:
                return {"ok": False, "error": "Benchmark already running"}
        threading.Thread(target=self._run_scheduled_watch_once, daemon=True).start()
        return {"ok": True}

    def get_watch_status(self) -> Dict[str, Any]:
        st = self.storage.get_settings()
        is_frozen = getattr(sys, "frozen", False)
        exe_cmd = f'"{sys.executable}"' if is_frozen else f'"{sys.executable}" "{Path(__file__).resolve()}"'
        tag = str(st.get("watch_tag") or "").strip()
        preset = str(st.get("watch_preset") or "quick")
        interval_h = max(1, int(float(st.get("watch_interval_hours", "4") or 4)))
        tag_arg = f' --tag "{tag}"' if tag else ""
        cli_cmd = f"{exe_cmd} --bench --preset {preset}{tag_arg} --parallel"
        win_task = f'schtasks /Create /TN "RelayBenchWatch" /TR "{cli_cmd}" /SC HOURLY /MO {interval_h} /F'
        cron_cmd = f"0 */{interval_h} * * * {cli_cmd} >> ~/relaybench_watch.log 2>&1"
        return {
            "running": self._watch_running,
            "enabled": str(st.get("watch_enabled", "0")) == "1",
            "interval_hours": st.get("watch_interval_hours", "4"),
            "tag": tag,
            "preset": preset,
            "last_run_at": int(float(st.get("watch_last_run_at", "0") or 0)),
            "last_status": st.get("watch_last_status", ""),
            "cli_cmd": cli_cmd,
            "win_task_cmd": win_task,
            "cron_cmd": cron_cmd,
        }

    # ---------------- Init & Settings ----------------

    def get_bootstrap(self) -> Dict[str, Any]:
        return {
            "settings": self.storage.get_settings(),
            "profiles": self.storage.list_profiles(),
            "runs": self.storage.list_runs(limit=80),
            "blind_prompts": BUILTIN_PROMPTS,
            "blind_prompts_by_lang": BUILTIN_PROMPTS_BY_LANG,
            "custom_prompts": self.storage.list_custom_prompts(),
            "blind_history": self.storage.list_blind_tests(limit=30),
            "runtime_mode": self.runtime_mode,
        }

    def save_settings(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        return {"ok": True, "settings": self.storage.save_settings(updates)}

    # ---------------- Profiles ----------------

    def list_profiles(self) -> List[Dict[str, Any]]:
        return self.storage.list_profiles()

    def save_profile(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        try:
            saved = self.storage.save_profile(payload)
            return {"ok": True, "profile": saved, "profiles": self.storage.list_profiles()}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def delete_profile(self, profile_id: int) -> Dict[str, Any]:
        self.storage.delete_profile(int(profile_id))
        return {"ok": True, "profiles": self.storage.list_profiles()}

    def duplicate_profile(self, profile_id: int) -> Dict[str, Any]:
        try:
            cloned = self.storage.duplicate_profile(int(profile_id))
            return {"ok": True, "profile": cloned, "profiles": self.storage.list_profiles()}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def export_profiles_json(self) -> Dict[str, Any]:
        payload = self.storage.export_profiles_payload()
        text = json.dumps(payload, ensure_ascii=False, indent=2)
        default_name = f"relaybench_profiles_{time.strftime('%Y%m%d_%H%M%S')}.json"
        if self._window and self.runtime_mode == "desktop":
            try:
                import webview
                path = self._window.create_file_dialog(
                    webview.FileDialog.SAVE,
                    save_filename=default_name,
                    file_types=("JSON Files (*.json)", "All Files (*.*)"),
                )
                if not path:
                    return {"ok": False, "error": "Cancelled"}
                target = path[0] if isinstance(path, (list, tuple)) else path
                Path(target).write_text(text, encoding="utf-8")
                return {"ok": True, "path": str(target), "filename": default_name, "content": text}
            except Exception as e:
                return {"ok": False, "error": str(e)}
        return {"ok": True, "filename": default_name, "content": text, "path": ""}

    def import_profiles_json(self, raw_json: str) -> Dict[str, Any]:
        try:
            res = self.storage.import_profiles_json(raw_json)
            return {"ok": True, **res}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def open_path(self, target_path: str) -> Dict[str, Any]:
        try:
            p = Path(target_path)
            folder = p.parent if p.is_file() else p
            if not folder.exists():
                return {"ok": False, "error": "Path does not exist"}
            if sys.platform == "win32":
                os.startfile(str(folder))
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(folder)])
            else:
                subprocess.Popen(["xdg-open", str(folder)])
            return {"ok": True}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def quick_ping_profile(self, profile_id: int) -> Dict[str, Any]:
        """单站 1 秒快速连通性与 TTFB 探针（最小 token 消耗）"""
        p = self.storage.get_profile_with_secret(int(profile_id))
        if not p:
            return {"ok": False, "error": "Station not found"}
        if not p.get("allow_empty_key") and (not p["api_key"] or "PLACEHOLDER" in p["api_key"].upper()):
            return {"ok": False, "error": "API Key not set"}
        st = self.storage.get_settings()
        from core.protocols import call_stream, make_httpx_client
        timeout_sec = min(20.0, float(p.get("timeout_override") or 0.0) or 15.0)
        with make_httpx_client(st.get("proxy_mode", "system"), st.get("custom_proxy", ""), timeout_sec) as client:
            res = call_stream(
                client,
                p["protocol"],
                p["base_url"],
                p["api_key"],
                p["model"],
                messages=[{"role": "user", "content": "Reply OK"}],
                max_tokens=16,
                extra_headers=p.get("custom_headers") or None,
            )
        if res.get("ok"):
            return {
                "ok": True,
                "ttfb_ms": int(round(float(res.get("ttfb") or 0.0) * 1000)),
                "tps": res.get("tps"),
                "model": res.get("model") or p["model"],
            }
        return {"ok": False, "error": res.get("error", "Ping failed")}

    def quick_ping_all(self, profile_ids: Optional[List[int]] = None) -> Dict[str, Any]:
        """并发探活所有（或指定）站点，返回 {profile_id: result}"""
        all_p = self.storage.list_profiles()
        if profile_ids:
            id_set = {int(x) for x in profile_ids}
            targets = [p for p in all_p if p["id"] in id_set]
        else:
            targets = all_p
        if not targets:
            return {"ok": True, "results": {}}
        results: Dict[str, Any] = {}

        def _ping_one(p_meta: Dict[str, Any]) -> None:
            pid = p_meta["id"]
            if p_meta.get("key_status") == "placeholder":
                results[str(pid)] = {"ok": False, "error": "No Key"}
                return
            results[str(pid)] = self.quick_ping_profile(pid)

        with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(targets))) as ex:
            list(ex.map(_ping_one, targets))
        return {"ok": True, "results": results}

    def detect_local_configs(self) -> Dict[str, Any]:
        previews, raw = scan_local_configs()
        with self._lock:
            self._detected_cache = raw
        return {"ok": True, "candidates": previews}

    def import_detected_configs(self, indices: List[int]) -> Dict[str, Any]:
        with self._lock:
            pool = list(self._detected_cache)
        imported = 0
        for idx in indices:
            i = int(idx)
            if 0 <= i < len(pool):
                item = pool[i]
                self.storage.save_profile(
                    {
                        "name": item["name"],
                        "protocol": item["protocol"],
                        "base_url": item["base_url"],
                        "api_key": item.get("api_key", ""),
                        "model": item["model"],
                        "tags": item.get("tags", "imported"),
                        "allow_empty_key": bool(item.get("allow_empty_key")),
                        "notes": f"Imported from {item.get('source', 'local')}",
                    }
                )
                imported += 1
        return {"ok": True, "imported": imported, "profiles": self.storage.list_profiles()}

    def get_config_snippet(self, profile_id: int, target: str = "claude_code", include_secret: bool = False) -> Dict[str, Any]:
        prof = self.storage.get_profile_with_secret(int(profile_id))
        if not prof:
            return {"ok": False, "error": "Station not found"}
        snip = build_config_snippet(prof, target=target, include_secret=bool(include_secret))
        return {"ok": True, **snip}

    def get_station_trend(self, profile_id: Optional[int] = None, profile_name: str = "", limit: int = 30) -> Dict[str, Any]:
        pts = self.storage.get_profile_trend(profile_id=profile_id, profile_name=profile_name, limit=int(limit or 30))
        return {"ok": True, "points": pts}

    def save_scorecard_png(self, data_url: str, default_name: str = "") -> Dict[str, Any]:
        """桌面端原生保存前端绘制的 2x PNG 战报图"""
        if not data_url or "," not in data_url:
            return {"ok": False, "error": "Invalid PNG data"}
        raw_bytes = base64.b64decode(data_url.split(",", 1)[1])
        fname = default_name or f"relaybench_scorecard_{time.strftime('%Y%m%d_%H%M%S')}.png"
        if self._window and self.runtime_mode == "desktop":
            try:
                import webview
                path = self._window.create_file_dialog(
                    webview.FileDialog.SAVE,
                    save_filename=fname,
                    file_types=("PNG Image (*.png)", "All Files (*.*)"),
                )
                if not path:
                    return {"ok": False, "error": "Cancelled"}
                target = path[0] if isinstance(path, (list, tuple)) else path
                Path(target).write_bytes(raw_bytes)
                return {"ok": True, "path": str(target), "filename": fname}
            except Exception as e:
                return {"ok": False, "error": str(e)}
        return {"ok": True, "filename": fname, "path": ""}

    def fetch_profile_models(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        protocol = str(payload.get("protocol") or "openai_chat")
        base_url = str(payload.get("base_url") or "").strip()
        api_key = str(payload.get("api_key") or "").strip()
        allow_empty = bool(payload.get("allow_empty_key", False)) or is_local_url(base_url)
        pid = payload.get("id")
        extra_headers: Dict[str, str] = {}
        try:
            extra_headers = parse_custom_headers(payload.get("custom_headers", "{}"))
        except Exception as e:
            return {"ok": False, "models": [], "error": str(e)}

        if pid:
            p = self.storage.get_profile_with_secret(int(pid))
            if p:
                if not api_key:
                    api_key = p["api_key"]
                if not base_url:
                    base_url = p["base_url"]
                if not extra_headers and p.get("custom_headers"):
                    extra_headers = p["custom_headers"]
                if p.get("allow_empty_key"):
                    allow_empty = True

        if not base_url or (not api_key and not allow_empty):
            return {"ok": False, "models": [], "error": "Base URL & API Key required (or enable local no-key mode)"}
        st = self.storage.get_settings()
        return fetch_models(
            protocol=protocol,
            base_url=base_url,
            api_key=api_key,
            proxy_mode=st.get("proxy_mode", "system"),
            custom_proxy=st.get("custom_proxy", ""),
            extra_headers=extra_headers or None,
        )

    # ---------------- Benchmark Job ----------------

    def start_benchmark(self, profile_ids: List[int], options: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if self._bench_state["running"]:
                return {"ok": False, "error": "A benchmark batch is already running"}
            if not profile_ids:
                return {"ok": False, "error": "Please select at least one station"}
            batch_id = uuid.uuid4().hex[:10]
            self._bench_cancel.clear()
            self._bench_state = {
                "running": True,
                "cancelled": False,
                "started_at": time.time(),
                "batch_id": batch_id,
                "progress": 0,
                "total": len(profile_ids),
                "current_name": "",
                "logs": [f"[{time.strftime('%H:%M:%S')}] Start batch benchmark ({len(profile_ids)} station(s))"],
                "results": [],
                "error": "",
            }

        def _append_log(line: str) -> None:
            ts = time.strftime("%H:%M:%S")
            with self._lock:
                self._bench_state["logs"].append(f"[{ts}] {line}")

        def _worker() -> None:
            st = self.storage.get_settings()
            proxy_mode = st.get("proxy_mode", "system")
            custom_proxy = st.get("custom_proxy", "")
            timeout_sec = float(st.get("timeout_sec", "90") or 90)
            scoring_cfg = self.storage.get_scoring_config()
            preset = str(options.get("preset") or "custom")
            parallel = bool(options.get("parallel_stations", False)) and len(profile_ids) > 1

            def _run_station(pid: int) -> None:
                if self._bench_cancel.is_set():
                    return
                prof = self.storage.get_profile_with_secret(int(pid))
                if not prof:
                    _append_log(f"Skip missing station ID={pid}")
                    return
                with self._lock:
                    self._bench_state["current_name"] = prof["name"] if not parallel else f"Parallel ({len(profile_ids)})"
                out = run_benchmark(
                    profile=prof,
                    options=options,
                    proxy_mode=proxy_mode,
                    custom_proxy=custom_proxy,
                    timeout_sec=timeout_sec,
                    log=_append_log,
                    cancel_event=self._bench_cancel,
                    scoring_config=scoring_cfg,
                )
                if self._bench_cancel.is_set():
                    with self._lock:
                        self._bench_state["cancelled"] = True
                    _append_log(f"Station [{prof['name']}] cancelled mid-flight; partial run discarded.")
                    return
                run_id = self.storage.save_run(
                    batch_id=batch_id,
                    profile_id=prof["id"],
                    profile_name=prof["name"],
                    protocol=prof["protocol"],
                    model=prof["model"],
                    preset=preset,
                    proxy_mode=proxy_mode,
                    summary=out["summary"],
                    details=out["details"],
                )
                record = {
                    "id": run_id,
                    "batch_id": batch_id,
                    "profile_id": prof["id"],
                    "profile_name": prof["name"],
                    "protocol": prof["protocol"],
                    "model": prof["model"],
                    "preset": preset,
                    "proxy_mode": proxy_mode,
                    "summary": out["summary"],
                    "details": out["details"],
                    "created_at": int(time.time()),
                }
                with self._lock:
                    self._bench_state["results"].append(record)
                    self._bench_state["progress"] = len(self._bench_state["results"])

            try:
                if parallel:
                    _append_log(f"Parallel mode enabled: running up to {min(4, len(profile_ids))} stations concurrently...")
                    with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, len(profile_ids))) as ex:
                        futs = [ex.submit(_run_station, int(pid)) for pid in profile_ids]
                        for f in futs:
                            f.result()
                else:
                    for pid in profile_ids:
                        if self._bench_cancel.is_set():
                            _append_log("Benchmark batch aborted by user.")
                            break
                        _run_station(int(pid))
                _append_log("All stations completed and persisted to local SQLite.")
            except Exception as e:
                with self._lock:
                    self._bench_state["error"] = str(e)
                _append_log(f"Runtime error: {e}")
            finally:
                with self._lock:
                    self._bench_state["running"] = False
                    self._bench_state["current_name"] = ""

        threading.Thread(target=_worker, daemon=True).start()
        return {"ok": True, "batch_id": batch_id}

    def stop_benchmark(self) -> Dict[str, Any]:
        self._bench_cancel.set()
        with self._lock:
            self._bench_state["cancelled"] = True
            self._bench_state["logs"].append(f"[{time.strftime('%H:%M:%S')}] Abort requested; stopping safely after in-flight call...")
        return {"ok": True}

    def get_benchmark_status(self) -> Dict[str, Any]:
        with self._lock:
            elapsed = round(time.time() - self._bench_state["started_at"], 1) if self._bench_state["running"] and self._bench_state["started_at"] else 0.0
            return dict(
                self._bench_state,
                elapsed=elapsed,
                logs=list(self._bench_state["logs"]),
                results=list(self._bench_state["results"]),
            )

    # ---------------- Blind Test & Custom Prompts ----------------

    def save_custom_prompt(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        try:
            saved = self.storage.save_custom_prompt(payload)
            return {"ok": True, "prompt": saved, "custom_prompts": self.storage.list_custom_prompts()}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def delete_custom_prompt(self, prompt_id: int) -> Dict[str, Any]:
        self.storage.delete_custom_prompt(int(prompt_id))
        return {"ok": True, "custom_prompts": self.storage.list_custom_prompts()}

    def start_blind_test(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if self._blind_state["running"]:
                return {"ok": False, "error": "Blind comparison is already running"}
            left_id = int(payload.get("left_id") or 0)
            right_id = int(payload.get("right_id") or 0)
            prompt_title = str(payload.get("prompt_title") or "Custom Prompt").strip()
            prompt_text = str(payload.get("prompt_text") or "").strip()
            blind_mode = bool(payload.get("blind_mode", True))
            if not left_id or not right_id or not prompt_text:
                return {"ok": False, "error": "Select two stations and provide a prompt"}
            if left_id == right_id:
                return {"ok": False, "error": "Station A and Station B must be different"}
            run_token = uuid.uuid4().hex[:8]
            self._blind_cancel.clear()
            self._blind_state = {"running": True, "cancelled": False, "run_token": run_token, "started_at": time.time(), "result": None, "error": ""}

        def _worker(my_token: str) -> None:
            try:
                p_left = self.storage.get_profile_with_secret(left_id)
                p_right = self.storage.get_profile_with_secret(right_id)
                if not p_left or not p_right:
                    raise ValueError("Selected station not found")
                swapped = blind_mode and random.choice([True, False])
                a_prof, b_prof = (p_right, p_left) if swapped else (p_left, p_right)
                st = self.storage.get_settings()
                comp = run_blind_comparison(
                    a_prof,
                    b_prof,
                    prompt_text,
                    proxy_mode=st.get("proxy_mode", "system"),
                    custom_proxy=st.get("custom_proxy", ""),
                    timeout_sec=max(120.0, float(st.get("timeout_sec", "90") or 90)),
                )
                with self._lock:
                    if self._blind_cancel.is_set() or self._blind_state.get("run_token") != my_token:
                        return
                test_id = self.storage.save_blind_test(
                    prompt_title=prompt_title,
                    prompt_text=prompt_text,
                    left_profile_id=a_prof["id"],
                    left_name=a_prof["name"],
                    left_model=a_prof["model"],
                    right_profile_id=b_prof["id"],
                    right_name=b_prof["name"],
                    right_model=b_prof["model"],
                    blind_mode=blind_mode,
                    result=comp,
                )
                with self._lock:
                    if self._blind_state.get("run_token") != my_token:
                        return
                    self._blind_state["result"] = {
                        "id": test_id,
                        "prompt_title": prompt_title,
                        "blind_mode": blind_mode,
                        "left_name": a_prof["name"],
                        "left_model": a_prof["model"],
                        "right_name": b_prof["name"],
                        "right_model": b_prof["model"],
                        "left": comp["left"],
                        "right": comp["right"],
                        "winner": "",
                    }
            except Exception as e:
                with self._lock:
                    if self._blind_state.get("run_token") == my_token:
                        self._blind_state["error"] = str(e)
            finally:
                with self._lock:
                    if self._blind_state.get("run_token") == my_token:
                        self._blind_state["running"] = False

        threading.Thread(target=_worker, args=(run_token,), daemon=True).start()
        return {"ok": True}

    def stop_blind_test(self) -> Dict[str, Any]:
        self._blind_cancel.set()
        with self._lock:
            self._blind_state["cancelled"] = True
            self._blind_state["running"] = False
        return {"ok": True}

    def get_blind_status(self) -> Dict[str, Any]:
        with self._lock:
            elapsed = round(time.time() - self._blind_state["started_at"], 1) if self._blind_state["running"] and self._blind_state["started_at"] else 0.0
            return dict(self._blind_state, elapsed=elapsed)

    def vote_blind_winner(self, test_id: int, winner: str) -> Dict[str, Any]:
        self.storage.update_blind_winner(int(test_id), str(winner))
        return {"ok": True, "blind_history": self.storage.list_blind_tests(limit=30)}

    # ---------------- History & Multi-Format Export ----------------

    def list_runs(self, profile_name: str = "") -> List[Dict[str, Any]]:
        return self.storage.list_runs(limit=80, profile_name=profile_name)

    def delete_run(self, run_id: int) -> Dict[str, Any]:
        self.storage.delete_run(int(run_id))
        return {"ok": True, "runs": self.storage.list_runs(limit=80)}

    def export_runs(self, run_ids: List[int], fmt: str = "md", lang: str = "zh-CN") -> Dict[str, Any]:
        all_runs = self.storage.list_runs(limit=200)
        if run_ids:
            id_set = {int(x) for x in run_ids}
            chosen = [r for r in all_runs if r["id"] in id_set]
        else:
            chosen = all_runs[:20]
        if not chosen:
            return {"ok": False, "error": "No benchmark records to export"}

        fmt_l = str(fmt or "md").lower()
        stamp = time.strftime("%Y%m%d_%H%M%S")
        if fmt_l == "csv":
            content = export_runs_csv(chosen, lang=lang)
            ext, ft = "csv", ("CSV Files (*.csv)", "All Files (*.*)")
        elif fmt_l == "json":
            content = export_runs_json(chosen)
            ext, ft = "json", ("JSON Files (*.json)", "All Files (*.*)")
        else:
            content = export_runs_markdown(chosen, lang=lang)
            ext, ft = "md", ("Markdown Files (*.md)", "All Files (*.*)")

        default_name = f"relaybench_report_{stamp}.{ext}"
        if self._window and self.runtime_mode == "desktop":
            try:
                import webview
                path = self._window.create_file_dialog(
                    webview.FileDialog.SAVE,
                    save_filename=default_name,
                    file_types=ft,
                )
                if not path:
                    return {"ok": False, "error": "Cancelled"}
                target = path[0] if isinstance(path, (list, tuple)) else path
                Path(target).write_text(content, encoding="utf-8")
                return {"ok": True, "path": str(target), "filename": default_name}
            except Exception as e:
                return {"ok": False, "error": str(e)}

        # In --web mode or headless fallback, return content for direct browser download
        return {"ok": True, "filename": default_name, "content": content, "path": ""}

    def export_markdown(self, run_ids: List[int], lang: str = "zh-CN") -> Dict[str, Any]:
        return self.export_runs(run_ids, fmt="md", lang=lang)


# Allowlisted RPC methods exposed in --web mode
WEB_RPC_METHODS = {
    "get_bootstrap",
    "save_settings",
    "list_profiles",
    "save_profile",
    "delete_profile",
    "duplicate_profile",
    "export_profiles_json",
    "import_profiles_json",
    "open_path",
    "quick_ping_profile",
    "quick_ping_all",
    "detect_local_configs",
    "import_detected_configs",
    "get_config_snippet",
    "get_station_trend",
    "save_scorecard_png",
    "get_watch_status",
    "trigger_watch_now",
    "fetch_profile_models",
    "start_benchmark",
    "stop_benchmark",
    "get_benchmark_status",
    "save_custom_prompt",
    "delete_custom_prompt",
    "start_blind_test",
    "stop_blind_test",
    "get_blind_status",
    "vote_blind_winner",
    "list_runs",
    "delete_run",
    "export_runs",
    "export_markdown",
}


def run_web_server(api: BridgeAPI, host: str = "127.0.0.1", port: int = 8765, open_browser: bool = True) -> None:
    ui_dir = str(get_ui_dir())

    class RelayHTTPHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, directory=ui_dir, **kwargs)

        def log_message(self, format: str, *args: Any) -> None:
            pass

        def _send_json(self, code: int, obj: Any) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if self.path == "/api/health":
                self._send_json(200, {"ok": True, "mode": "web", "version": "1.4.0"})
                return
            if self.path == "/" or self.path.startswith("/?"):
                self.path = "/index.html"
            super().do_GET()

        def do_POST(self) -> None:
            if not self.path.startswith("/api/"):
                self._send_json(404, {"ok": False, "error": "Not found"})
                return
            method = self.path[5:].split("?", 1)[0].strip()
            if method not in WEB_RPC_METHODS:
                self._send_json(403, {"ok": False, "error": f"Method not allowed: {method}"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            raw_body = self.rfile.read(length) if length > 0 else b"{}"
            try:
                body = json.loads(raw_body.decode("utf-8"))
                args = body.get("args", []) if isinstance(body, dict) else []
                if not isinstance(args, list):
                    args = [args]
                fn = getattr(api, method)
                result = fn(*args)
                self._send_json(200, {"ok": True, "data": result})
            except Exception as e:
                self._send_json(500, {"ok": False, "error": str(e)})

    server = ThreadingHTTPServer((host, port), RelayHTTPHandler)
    actual_port = server.server_address[1]
    url = f"http://{host}:{actual_port}/"
    print(f"RelayBench Web Server listening on {url} (Ctrl+C to stop)", flush=True)
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def _detect_initial_bg(theme_mode: str, theme_preset: str = "claude-braun") -> str:
    if theme_preset == "obsidian-terminal":
        return "#0B0D0F"
    if theme_mode == "dark":
        return "#141413"
    if theme_mode == "light":
        return "#FBF9F4" if theme_preset == "editorial-forest" else "#F5F3EE"
    if sys.platform == "win32":
        try:
            import winreg
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            ) as k:
                val, _ = winreg.QueryValueEx(k, "AppsUseLightTheme")
                return "#F5F3EE" if int(val) == 1 else "#141413"
        except Exception:
            pass
    return "#141413"


def main() -> None:
    parser = argparse.ArgumentParser(description="RelayBench — Local LLM API Relay Benchmark & Audit Instrument")
    parser.add_argument("--web", action="store_true", help="Launch local HTTP web server mode instead of desktop WebView")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host for --web mode (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Bind port for --web mode (default: 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open browser in --web mode")
    # Headless CLI benchmark flags
    parser.add_argument("--bench", action="store_true", help="Run headless CLI benchmark and exit")
    parser.add_argument("--tag", default="", help="Filter stations by tag in --bench mode")
    parser.add_argument("--station", default="", help="Filter stations by name or model substring in --bench mode")
    parser.add_argument("--preset", default="quick", choices=["quick", "standard", "deep"], help="Benchmark preset for --bench mode")
    parser.add_argument("--lang", default="en", choices=["en", "zh-CN"], help="Output language for --bench mode")
    parser.add_argument("--parallel", action="store_true", help="Run multiple stations in parallel in --bench mode")
    parser.add_argument("--samples", type=int, default=None, help="Override speed test sample count (1-5) in --bench mode")
    parser.add_argument("--json", dest="json_out", default="", help="Write JSON report path in --bench mode")
    parser.add_argument("--md", dest="md_out", default="", help="Write Markdown report path in --bench mode")
    parser.add_argument("--csv", dest="csv_out", default="", help="Write CSV report path in --bench mode")
    args, _ = parser.parse_known_args()

    storage = Storage()
    if args.bench:
        rc = run_cli_bench(
            storage=storage,
            tag=args.tag,
            station=args.station,
            preset=args.preset,
            lang=args.lang,
            parallel=args.parallel,
            json_out=args.json_out,
            md_out=args.md_out,
            csv_out=args.csv_out,
            speed_samples=args.samples,
        )
        sys.exit(rc)

    if args.web:
        api = BridgeAPI(storage, runtime_mode="web")
        api.start_watch_daemon()
        run_web_server(api, host=args.host, port=args.port, open_browser=not args.no_browser)
        return

    try:
        import webview

        api = BridgeAPI(storage, runtime_mode="desktop")
        api.start_watch_daemon()
        index_html = get_ui_dir() / "index.html"
        st = storage.get_settings()
        window = webview.create_window(
            title="RelayBench — Local API Relay Benchmark & Audit Instrument",
            url=index_html.as_uri(),
            js_api=api,
            width=1360,
            height=880,
            min_size=(1060, 680),
            background_color=_detect_initial_bg(st.get("theme_mode", "auto"), st.get("theme_preset", "claude-braun")),
        )
        api.attach_window(window)
        gui_backend = "edgechromium" if sys.platform == "win32" else None
        webview.start(gui=gui_backend, debug=False)
    except Exception as exc:
        # Graceful fallback on headless Linux or missing GTK/WebKit2GTK/Cocoa runtime
        print(
            f"[RelayBench] Native desktop WebView unavailable ({exc}). "
            f"Falling back to local browser Web mode on http://{args.host}:{args.port}/ ...",
            file=sys.stderr,
            flush=True,
        )
        api = BridgeAPI(storage, runtime_mode="web")
        api.start_watch_daemon()
        run_web_server(api, host=args.host, port=args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    main()
