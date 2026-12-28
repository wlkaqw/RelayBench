"""
RelayBench — 本地 API 中转站体检桌面应用入口
使用 pywebview (Edge WebView2) + 本地多线程桥接 API。
"""

import os
import random
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

import webview

from core.blind_test import BUILTIN_PROMPTS, run_blind_comparison
from core.exporter import export_runs_markdown
from core.protocols import fetch_models
from core.storage import Storage
from core.suites import run_benchmark


def get_ui_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS) / "ui"
    return Path(__file__).resolve().parent / "ui"


class BridgeAPI:
    def __init__(self, storage: Storage) -> None:
        self.storage = storage
        self._window: Optional[webview.Window] = None
        self._lock = threading.Lock()
        self._bench_cancel = threading.Event()
        self._blind_cancel = threading.Event()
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

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    # ---------------- Init & Settings ----------------

    def get_bootstrap(self) -> Dict[str, Any]:
        return {
            "settings": self.storage.get_settings(),
            "profiles": self.storage.list_profiles(),
            "runs": self.storage.list_runs(limit=60),
            "blind_prompts": BUILTIN_PROMPTS,
            "blind_history": self.storage.list_blind_tests(limit=25),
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

    def open_path(self, target_path: str) -> Dict[str, Any]:
        try:
            p = Path(target_path)
            folder = p.parent if p.is_file() else p
            if folder.exists() and sys.platform == "win32":
                os.startfile(str(folder))
                return {"ok": True}
            return {"ok": False, "error": "路径不存在"}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def fetch_profile_models(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        protocol = str(payload.get("protocol") or "openai_chat")
        base_url = str(payload.get("base_url") or "").strip()
        api_key = str(payload.get("api_key") or "").strip()
        pid = payload.get("id")
        if not api_key and pid:
            p = self.storage.get_profile_with_secret(int(pid))
            if p:
                api_key = p["api_key"]
                if not base_url:
                    base_url = p["base_url"]
        if not base_url or not api_key:
            return {"ok": False, "models": [], "error": "请先填写 Base URL 与 API Key"}
        st = self.storage.get_settings()
        return fetch_models(
            protocol=protocol,
            base_url=base_url,
            api_key=api_key,
            proxy_mode=st.get("proxy_mode", "system"),
            custom_proxy=st.get("custom_proxy", ""),
        )

    # ---------------- Benchmark Job ----------------

    def start_benchmark(self, profile_ids: List[int], options: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if self._bench_state["running"]:
                return {"ok": False, "error": "已有体检任务正在运行，请等待完成"}
            if not profile_ids:
                return {"ok": False, "error": "请至少勾选一个待测站点"}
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
                "logs": [f"[{time.strftime('%H:%M:%S')}] 启动批量体检，共 {len(profile_ids)} 个站点"],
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
            preset = str(options.get("preset") or "custom")
            try:
                for idx, pid in enumerate(profile_ids, start=1):
                    if self._bench_cancel.is_set():
                        _append_log("用户已中止批量体检任务。")
                        break
                    prof = self.storage.get_profile_with_secret(int(pid))
                    if not prof:
                        _append_log(f"跳过不存在的站点 ID={pid}")
                        continue
                    with self._lock:
                        self._bench_state["current_name"] = prof["name"]
                    out = run_benchmark(
                        profile=prof,
                        options=options,
                        proxy_mode=proxy_mode,
                        custom_proxy=custom_proxy,
                        timeout_sec=timeout_sec,
                        log=_append_log,
                        cancel_event=self._bench_cancel,
                    )
                    if self._bench_cancel.is_set():
                        with self._lock:
                            self._bench_state["cancelled"] = True
                        _append_log(f"站点 [{prof['name']}] 在运行中途被中止，未写入残缺记录。")
                        break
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
                        self._bench_state["progress"] = idx
                _append_log("全部站点体检已完成，结果已写入本地 SQLite。")
            except Exception as e:
                with self._lock:
                    self._bench_state["error"] = str(e)
                _append_log(f"运行异常: {e}")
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
            self._bench_state["logs"].append(f"[{time.strftime('%H:%M:%S')}] 收到中止指令，正在等待当前单次请求返回后安全停止...")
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

    # ---------------- Blind Test ----------------

    def start_blind_test(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if self._blind_state["running"]:
                return {"ok": False, "error": "盲测任务正在运行"}
            left_id = int(payload.get("left_id") or 0)
            right_id = int(payload.get("right_id") or 0)
            prompt_title = str(payload.get("prompt_title") or "自定义题目").strip()
            prompt_text = str(payload.get("prompt_text") or "").strip()
            blind_mode = bool(payload.get("blind_mode", True))
            if not left_id or not right_id or not prompt_text:
                return {"ok": False, "error": "请选择左右两个站点并填写测试题目"}
            if left_id == right_id:
                return {"ok": False, "error": "左右候选站点不能为同一站点，请选择两个不同站点对比"}
            run_token = uuid.uuid4().hex[:8]
            self._blind_cancel.clear()
            self._blind_state = {"running": True, "cancelled": False, "run_token": run_token, "started_at": time.time(), "result": None, "error": ""}

        def _worker(my_token: str) -> None:
            try:
                p_left = self.storage.get_profile_with_secret(left_id)
                p_right = self.storage.get_profile_with_secret(right_id)
                if not p_left or not p_right:
                    raise ValueError("所选站点不存在")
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
        return {"ok": True, "blind_history": self.storage.list_blind_tests(limit=25)}

    # ---------------- History & Export ----------------

    def list_runs(self, profile_name: str = "") -> List[Dict[str, Any]]:
        return self.storage.list_runs(limit=80, profile_name=profile_name)

    def delete_run(self, run_id: int) -> Dict[str, Any]:
        self.storage.delete_run(int(run_id))
        return {"ok": True, "runs": self.storage.list_runs(limit=80)}

    def export_markdown(self, run_ids: List[int]) -> Dict[str, Any]:
        all_runs = self.storage.list_runs(limit=200)
        if run_ids:
            id_set = {int(x) for x in run_ids}
            chosen = [r for r in all_runs if r["id"] in id_set]
        else:
            chosen = all_runs[:20]
        if not chosen:
            return {"ok": False, "error": "没有可导出的体检记录"}
        md = export_runs_markdown(chosen)
        default_name = f"relaybench_report_{time.strftime('%Y%m%d_%H%M%S')}.md"
        if self._window:
            try:
                path = self._window.create_file_dialog(
                    webview.FileDialog.SAVE,
                    save_filename=default_name,
                    file_types=("Markdown 文件 (*.md)", "所有文件 (*.*)"),
                )
                if not path:
                    return {"ok": False, "error": "已取消导出"}
                target = path[0] if isinstance(path, (list, tuple)) else path
                Path(target).write_text(md, encoding="utf-8")
                return {"ok": True, "path": str(target)}
            except Exception as e:
                return {"ok": False, "error": str(e)}
        fallback = self.storage.data_dir / default_name
        fallback.write_text(md, encoding="utf-8")
        return {"ok": True, "path": str(fallback)}


def _detect_initial_bg(theme_mode: str) -> str:
    if theme_mode == "dark":
        return "#121211"
    if theme_mode == "light":
        return "#F6F5F1"
    if sys.platform == "win32":
        try:
            import winreg
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            ) as k:
                val, _ = winreg.QueryValueEx(k, "AppsUseLightTheme")
                return "#F6F5F1" if int(val) == 1 else "#121211"
        except Exception:
            pass
    return "#121211"


def main() -> None:
    storage = Storage()
    api = BridgeAPI(storage)
    index_html = get_ui_dir() / "index.html"
    theme_mode = storage.get_settings().get("theme_mode", "auto")
    window = webview.create_window(
        title="RelayBench — 本地 API 中转站体检台",
        url=index_html.as_uri(),
        js_api=api,
        width=1340,
        height=860,
        min_size=(1060, 680),
        background_color=_detect_initial_bg(theme_mode),
    )
    api.attach_window(window)
    webview.start(gui="edgechromium", debug=False)


if __name__ == "__main__":
    main()
