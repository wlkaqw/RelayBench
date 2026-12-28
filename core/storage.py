"""
SQLite 本地持久化层：
- 默认便携路径：<程序所在目录>/data/relaybench.db（若目录不可写则回退至 %APPDATA%/RelayBench/relaybench.db）
- 所有 API Key 均通过 Windows DPAPI 加密后入库，前端仅可见脱敏尾号。
"""

from contextlib import contextmanager
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from .crypto_dpapi import decrypt_secret, encrypt_secret, mask_secret


def resolve_data_dir() -> Path:
    if getattr(sys, "frozen", False):
        base = Path(sys.executable).resolve().parent
    else:
        base = Path(__file__).resolve().parent.parent
    portable = base / "data"
    try:
        portable.mkdir(parents=True, exist_ok=True)
        probe = portable / ".write_test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return portable
    except Exception:
        fallback = Path(os.environ.get("APPDATA", str(Path.home()))) / "RelayBench"
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback


class Storage:
    def __init__(self, db_path: Optional[Path] = None) -> None:
        self.data_dir = resolve_data_dir()
        self.db_path = db_path or (self.data_dir / "relaybench.db")
        self._init_db()

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(str(self.db_path), timeout=15)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS profiles (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    protocol TEXT NOT NULL DEFAULT 'openai_chat',
                    base_url TEXT NOT NULL,
                    api_key_enc TEXT NOT NULL,
                    model TEXT NOT NULL,
                    price_in REAL DEFAULT 0.0,
                    price_out REAL DEFAULT 0.0,
                    price_cache_read REAL DEFAULT 0.0,
                    price_cache_write REAL DEFAULT 0.0,
                    currency TEXT DEFAULT 'RMB',
                    notes TEXT DEFAULT '',
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS runs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    batch_id TEXT NOT NULL,
                    profile_id INTEGER,
                    profile_name TEXT NOT NULL,
                    protocol TEXT NOT NULL,
                    model TEXT NOT NULL,
                    preset TEXT NOT NULL,
                    proxy_mode TEXT NOT NULL,
                    summary_json TEXT NOT NULL,
                    details_json TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS blind_tests (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    prompt_title TEXT NOT NULL,
                    prompt_text TEXT NOT NULL,
                    left_profile_id INTEGER,
                    left_name TEXT NOT NULL,
                    left_model TEXT NOT NULL,
                    right_profile_id INTEGER,
                    right_name TEXT NOT NULL,
                    right_model TEXT NOT NULL,
                    blind_mode INTEGER NOT NULL DEFAULT 1,
                    result_json TEXT NOT NULL,
                    winner TEXT DEFAULT '',
                    created_at INTEGER NOT NULL
                );
                """
            )
            defaults = {
                "proxy_mode": "system",
                "custom_proxy": "http://127.0.0.1:7897",
                "timeout_sec": "90",
                "theme_mode": "auto",
            }
            for k, v in defaults.items():
                conn.execute(
                    "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)", (k, v)
                )

    # ---------------- Settings ----------------

    def get_settings(self) -> Dict[str, str]:
        with self._conn() as conn:
            rows = conn.execute("SELECT key, value FROM settings").fetchall()
            data = {r["key"]: r["value"] for r in rows}
        data["db_path"] = str(self.db_path)
        return data

    def save_settings(self, updates: Dict[str, Any]) -> Dict[str, str]:
        allowed = {"proxy_mode", "custom_proxy", "timeout_sec", "theme_mode"}
        with self._conn() as conn:
            for k, v in updates.items():
                if k in allowed:
                    conn.execute(
                        "INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)",
                        (k, str(v)),
                    )
        return self.get_settings()

    # ---------------- Profiles ----------------

    def list_profiles(self) -> List[Dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM profiles ORDER BY updated_at DESC, id DESC"
            ).fetchall()
        out = []
        for r in rows:
            try:
                plain = decrypt_secret(r["api_key_enc"])
                masked = mask_secret(plain)
            except Exception:
                masked = "[DPAPI解密失败]"
            out.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "protocol": r["protocol"],
                    "base_url": r["base_url"],
                    "api_key_masked": masked,
                    "has_key": bool(r["api_key_enc"]),
                    "is_placeholder": (not plain.strip()) or ("PLACEHOLDER" in plain.upper()) or ("待替换" in plain),
                    "model": r["model"],
                    "price_in": r["price_in"],
                    "price_out": r["price_out"],
                    "price_cache_read": r["price_cache_read"],
                    "price_cache_write": r["price_cache_write"],
                    "currency": r["currency"],
                    "notes": r["notes"],
                    "created_at": r["created_at"],
                    "updated_at": r["updated_at"],
                }
            )
        return out

    def get_profile_with_secret(self, profile_id: int) -> Optional[Dict[str, Any]]:
        with self._conn() as conn:
            r = conn.execute(
                "SELECT * FROM profiles WHERE id = ?", (profile_id,)
            ).fetchone()
        if not r:
            return None
        return {
            "id": r["id"],
            "name": r["name"],
            "protocol": r["protocol"],
            "base_url": r["base_url"],
            "api_key": decrypt_secret(r["api_key_enc"]),
            "model": r["model"],
            "price_in": float(r["price_in"] or 0.0),
            "price_out": float(r["price_out"] or 0.0),
            "price_cache_read": float(r["price_cache_read"] or 0.0),
            "price_cache_write": float(r["price_cache_write"] or 0.0),
            "currency": r["currency"] or "RMB",
            "notes": r["notes"] or "",
        }

    def save_profile(self, data: Dict[str, Any]) -> Dict[str, Any]:
        now = int(time.time())
        pid = data.get("id")
        clone_from_id = data.get("clone_from_id")
        name = str(data.get("name", "")).strip()
        protocol = str(data.get("protocol", "openai_chat")).strip()
        base_url = str(data.get("base_url", "")).strip()
        model = str(data.get("model", "")).strip()
        raw_key = str(data.get("api_key", "")).strip()
        # 保存真实非占位 Key 时，自动清除名称里残留的 (待填Key) / （待填Key）后缀
        if raw_key and ("PLACEHOLDER" not in raw_key.upper()) and ("待替换" not in raw_key):
            name = re.sub(r"\s*[（(]\s*待填\s*Key\s*[）)]\s*$", "", name, flags=re.IGNORECASE).strip()
        price_in = max(0.0, float(data.get("price_in") or 0.0))
        price_out = max(0.0, float(data.get("price_out") or 0.0))
        price_cache_read = max(0.0, float(data.get("price_cache_read") or 0.0))
        price_cache_write = max(0.0, float(data.get("price_cache_write") or 0.0))
        currency = str(data.get("currency") or "RMB")
        notes = str(data.get("notes") or "")

        if not name or not base_url or not model:
            raise ValueError("站点名称、Base URL 和模型名均不能为空")
        if not (base_url.startswith("http://") or base_url.startswith("https://")):
            raise ValueError("Base URL 必须以 http:// 或 https:// 开头")

        with self._conn() as conn:
            if pid:
                existing = conn.execute(
                    "SELECT api_key_enc FROM profiles WHERE id = ?", (pid,)
                ).fetchone()
                if not existing:
                    raise ValueError("站点不存在")
                key_enc = encrypt_secret(raw_key) if raw_key else existing["api_key_enc"]
                conn.execute(
                    """
                    UPDATE profiles
                    SET name=?, protocol=?, base_url=?, api_key_enc=?, model=?,
                        price_in=?, price_out=?, price_cache_read=?, price_cache_write=?,
                        currency=?, notes=?, updated_at=?
                    WHERE id=?
                    """,
                    (
                        name,
                        protocol,
                        base_url,
                        key_enc,
                        model,
                        price_in,
                        price_out,
                        price_cache_read,
                        price_cache_write,
                        currency,
                        notes,
                        now,
                        pid,
                    ),
                )
            else:
                if raw_key:
                    key_enc = encrypt_secret(raw_key)
                elif clone_from_id:
                    src = conn.execute(
                        "SELECT api_key_enc FROM profiles WHERE id = ?", (int(clone_from_id),)
                    ).fetchone()
                    if not src:
                        raise ValueError("克隆源站点不存在，请填写 API Key")
                    key_enc = src["api_key_enc"]
                else:
                    raise ValueError("新建站点必须填写 API Key")
                cur = conn.execute(
                    """
                    INSERT INTO profiles(
                        name, protocol, base_url, api_key_enc, model,
                        price_in, price_out, price_cache_read, price_cache_write,
                        currency, notes, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        name,
                        protocol,
                        base_url,
                        key_enc,
                        model,
                        price_in,
                        price_out,
                        price_cache_read,
                        price_cache_write,
                        currency,
                        notes,
                        now,
                        now,
                    ),
                )
                pid = cur.lastrowid

        for p in self.list_profiles():
            if p["id"] == pid:
                return p
        raise RuntimeError("保存站点后读取失败")

    def delete_profile(self, profile_id: int) -> bool:
        with self._conn() as conn:
            conn.execute("DELETE FROM profiles WHERE id = ?", (profile_id,))
        return True

    def duplicate_profile(self, profile_id: int) -> Dict[str, Any]:
        now = int(time.time())
        with self._conn() as conn:
            r = conn.execute("SELECT * FROM profiles WHERE id = ?", (profile_id,)).fetchone()
            if not r:
                raise ValueError("待克隆的站点不存在")
            new_name = f"{r['name']}-副本"
            cur = conn.execute(
                """
                INSERT INTO profiles(
                    name, protocol, base_url, api_key_enc, model,
                    price_in, price_out, price_cache_read, price_cache_write,
                    currency, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_name,
                    r["protocol"],
                    r["base_url"],
                    r["api_key_enc"],
                    r["model"],
                    r["price_in"],
                    r["price_out"],
                    r["price_cache_read"],
                    r["price_cache_write"],
                    r["currency"],
                    r["notes"],
                    now,
                    now,
                ),
            )
            new_id = cur.lastrowid
        for p in self.list_profiles():
            if p["id"] == new_id:
                return p
        raise RuntimeError("克隆站点后读取失败")

    # ---------------- Runs ----------------

    def save_run(
        self,
        batch_id: str,
        profile_id: Optional[int],
        profile_name: str,
        protocol: str,
        model: str,
        preset: str,
        proxy_mode: str,
        summary: Dict[str, Any],
        details: Dict[str, Any],
    ) -> int:
        now = int(time.time())
        with self._conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO runs(
                    batch_id, profile_id, profile_name, protocol, model,
                    preset, proxy_mode, summary_json, details_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    batch_id,
                    profile_id,
                    profile_name,
                    protocol,
                    model,
                    preset,
                    proxy_mode,
                    json.dumps(summary, ensure_ascii=False),
                    json.dumps(details, ensure_ascii=False),
                    now,
                ),
            )
            return int(cur.lastrowid)

    def list_runs(self, limit: int = 80, profile_name: str = "") -> List[Dict[str, Any]]:
        with self._conn() as conn:
            if profile_name:
                pat = f"%{profile_name}%"
                rows = conn.execute(
                    "SELECT * FROM runs WHERE profile_name LIKE ? OR model LIKE ? ORDER BY created_at DESC, id DESC LIMIT ?",
                    (pat, pat, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM runs ORDER BY created_at DESC, id DESC LIMIT ?",
                    (limit,),
                ).fetchall()
        out = []
        for r in rows:
            out.append(
                {
                    "id": r["id"],
                    "batch_id": r["batch_id"],
                    "profile_id": r["profile_id"],
                    "profile_name": r["profile_name"],
                    "protocol": r["protocol"],
                    "model": r["model"],
                    "preset": r["preset"],
                    "proxy_mode": r["proxy_mode"],
                    "summary": json.loads(r["summary_json"]),
                    "details": json.loads(r["details_json"]),
                    "created_at": r["created_at"],
                }
            )
        return out

    def delete_run(self, run_id: int) -> bool:
        with self._conn() as conn:
            conn.execute("DELETE FROM runs WHERE id = ?", (run_id,))
        return True

    # ---------------- Blind Tests ----------------

    def save_blind_test(
        self,
        prompt_title: str,
        prompt_text: str,
        left_profile_id: Optional[int],
        left_name: str,
        left_model: str,
        right_profile_id: Optional[int],
        right_name: str,
        right_model: str,
        blind_mode: bool,
        result: Dict[str, Any],
        winner: str = "",
    ) -> int:
        now = int(time.time())
        with self._conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO blind_tests(
                    prompt_title, prompt_text, left_profile_id, left_name, left_model,
                    right_profile_id, right_name, right_model, blind_mode, result_json,
                    winner, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    prompt_title,
                    prompt_text,
                    left_profile_id,
                    left_name,
                    left_model,
                    right_profile_id,
                    right_name,
                    right_model,
                    1 if blind_mode else 0,
                    json.dumps(result, ensure_ascii=False),
                    winner,
                    now,
                ),
            )
            return int(cur.lastrowid)

    def update_blind_winner(self, test_id: int, winner: str) -> bool:
        with self._conn() as conn:
            conn.execute(
                "UPDATE blind_tests SET winner = ? WHERE id = ?", (winner, test_id)
            )
        return True

    def list_blind_tests(self, limit: int = 30) -> List[Dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM blind_tests ORDER BY created_at DESC, id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        out = []
        for r in rows:
            out.append(
                {
                    "id": r["id"],
                    "prompt_title": r["prompt_title"],
                    "prompt_text": r["prompt_text"],
                    "left_name": r["left_name"],
                    "left_model": r["left_model"],
                    "right_name": r["right_name"],
                    "right_model": r["right_model"],
                    "blind_mode": bool(r["blind_mode"]),
                    "result": json.loads(r["result_json"]),
                    "winner": r["winner"],
                    "created_at": r["created_at"],
                }
            )
        return out
