"""
SQLite 本地持久化层（跨平台支持 Windows / macOS / Linux）：
- 默认便携路径：<程序所在目录>/data/relaybench.db（只读时自动回退至系统用户数据目录）
- Windows 下所有 API Key 经 DPAPI 加密落盘；前端仅可见脱敏尾号
- 支持平滑列迁移（tags / custom_headers / timeout_override / allow_empty_key）、
  自定义盲测题库、多主题与个性化评分/汇率配置、脱敏 JSON 批量导入导出。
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
from urllib.parse import urlparse

from .crypto_dpapi import decrypt_secret, encrypt_secret, get_vault_backend_name, mask_secret


DEFAULT_FX_RATES: Dict[str, float] = {
    "USD": 1.0,
    "RMB": 7.2,
    "EUR": 0.92,
    "JPY": 155.0,
}

DEFAULT_SCORING_WEIGHTS: Dict[str, int] = {
    "speed": 20,
    "cache": 25,
    "tool": 15,
    "concurrency": 15,
    "audit": 15,
    "needle": 10,
}

DEFAULT_TRAFFIC_MIX: Dict[str, float] = {
    "fresh_in": 2.0,
    "output": 2.0,
    "cache_write": 8.0,
    "cache_reusable": 88.0,
}


def is_local_url(url: str) -> bool:
    try:
        host = (urlparse(url).hostname or "").lower()
    except Exception:
        return False
    return host in {"localhost", "127.0.0.1", "::1", "0.0.0.0", "host.docker.internal"} or host.endswith(".local")


def normalize_tags(raw: Any) -> str:
    if isinstance(raw, list):
        items = [str(x).strip() for x in raw]
    else:
        items = re.split(r"[,，;；]+", str(raw or ""))
    seen = []
    for it in items:
        clean = it.strip()
        if clean and clean not in seen:
            seen.append(clean)
    return ", ".join(seen[:8])


def parse_custom_headers(raw: Any) -> Dict[str, str]:
    if raw is None or raw == "":
        return {}
    if isinstance(raw, dict):
        obj = raw
    else:
        try:
            obj = json.loads(str(raw))
        except Exception as e:
            raise ValueError(f"Invalid custom_headers JSON: {e}") from e
    if not isinstance(obj, dict):
        raise ValueError("custom_headers must be a JSON object (key-value pairs)")
    clean: Dict[str, str] = {}
    for k, v in obj.items():
        ks = str(k).strip()
        if not ks:
            continue
        if "\r" in ks or "\n" in ks:
            raise ValueError(f"Invalid header name: {ks}")
        vs = str(v).replace("\r", "").replace("\n", "")
        clean[ks] = vs
    return clean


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
        if sys.platform == "win32":
            fallback = Path(os.environ.get("APPDATA", str(Path.home()))) / "RelayBench"
        elif sys.platform == "darwin":
            fallback = Path.home() / "Library" / "Application Support" / "RelayBench"
        else:
            xdg = os.environ.get("XDG_DATA_HOME")
            fallback = (Path(xdg) if xdg else (Path.home() / ".local" / "share")) / "relaybench"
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
                    tags TEXT DEFAULT '',
                    custom_headers TEXT DEFAULT '{}',
                    timeout_override REAL DEFAULT 0.0,
                    allow_empty_key INTEGER DEFAULT 0,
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

                CREATE TABLE IF NOT EXISTS custom_prompts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                """
            )
            # Idempotent schema migration for existing v1.0 / v1.1 SQLite files
            existing_cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(profiles)").fetchall()
            }
            migrations = [
                ("tags", "TEXT DEFAULT ''"),
                ("custom_headers", "TEXT DEFAULT '{}'"),
                ("timeout_override", "REAL DEFAULT 0.0"),
                ("allow_empty_key", "INTEGER DEFAULT 0"),
            ]
            for col, ddl in migrations:
                if col not in existing_cols:
                    conn.execute(f"ALTER TABLE profiles ADD COLUMN {col} {ddl}")

            defaults = {
                "proxy_mode": "system",
                "custom_proxy": "http://127.0.0.1:7897",
                "timeout_sec": "90",
                "theme_mode": "auto",
                "theme_preset": "claude-braun",
                "custom_theme_json": "{}",
                "language": "",
                "display_currency": "RMB",
                "fx_rates_json": json.dumps(DEFAULT_FX_RATES),
                "workload_preset": "coding_agent",
                "scoring_weights_json": json.dumps(DEFAULT_SCORING_WEIGHTS),
                "traffic_mix_json": json.dumps(DEFAULT_TRAFFIC_MIX),
                "watch_enabled": "0",
                "watch_interval_hours": "4",
                "watch_tag": "",
                "watch_preset": "quick",
                "watch_last_run_at": "0",
                "watch_last_status": "",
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
        data["platform"] = sys.platform
        data["vault_backend"] = get_vault_backend_name()
        return data

    def save_settings(self, updates: Dict[str, Any]) -> Dict[str, str]:
        allowed = {
            "proxy_mode",
            "custom_proxy",
            "timeout_sec",
            "theme_mode",
            "theme_preset",
            "custom_theme_json",
            "language",
            "display_currency",
            "fx_rates_json",
            "workload_preset",
            "scoring_weights_json",
            "traffic_mix_json",
            "watch_enabled",
            "watch_interval_hours",
            "watch_tag",
            "watch_preset",
            "watch_last_run_at",
            "watch_last_status",
        }
        with self._conn() as conn:
            for k, v in updates.items():
                if k in allowed:
                    val = json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)
                    conn.execute(
                        "INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)",
                        (k, val),
                    )
        return self.get_settings()

    def get_scoring_config(self) -> Dict[str, Any]:
        s = self.get_settings()
        try:
            weights = json.loads(s.get("scoring_weights_json") or "{}")
            if not isinstance(weights, dict):
                weights = {}
        except Exception:
            weights = {}
        merged_w = {k: max(0, int(weights.get(k, v))) for k, v in DEFAULT_SCORING_WEIGHTS.items()}
        if sum(merged_w.values()) <= 0:
            merged_w = dict(DEFAULT_SCORING_WEIGHTS)

        try:
            mix = json.loads(s.get("traffic_mix_json") or "{}")
            if not isinstance(mix, dict):
                mix = {}
        except Exception:
            mix = {}
        merged_mix = {k: max(0.0, float(mix.get(k, v))) for k, v in DEFAULT_TRAFFIC_MIX.items()}
        if sum(merged_mix.values()) <= 0:
            merged_mix = dict(DEFAULT_TRAFFIC_MIX)

        return {
            "workload_preset": s.get("workload_preset", "coding_agent"),
            "weights": merged_w,
            "traffic_mix": merged_mix,
        }

    # ---------------- Profiles ----------------

    def _row_to_public_profile(self, r: sqlite3.Row) -> Dict[str, Any]:
        allow_empty = bool(r["allow_empty_key"]) if "allow_empty_key" in r.keys() else False
        plain = ""
        try:
            plain = decrypt_secret(r["api_key_enc"])
            masked = mask_secret(plain) if plain else ""
        except Exception:
            masked = "[DECRYPT_ERROR]"
        is_ph = False if allow_empty else (
            (not plain.strip())
            or ("PLACEHOLDER" in plain.upper())
            or ("待替换" in plain)
        )
        headers_raw = r["custom_headers"] if "custom_headers" in r.keys() else "{}"
        try:
            headers_dict = json.loads(headers_raw or "{}")
            if not isinstance(headers_dict, dict):
                headers_dict = {}
        except Exception:
            headers_dict = {}
        tags_str = r["tags"] if "tags" in r.keys() else ""
        tags_list = [t.strip() for t in str(tags_str or "").split(",") if t.strip()]
        timeout_ov = float(r["timeout_override"] or 0.0) if "timeout_override" in r.keys() else 0.0

        return {
            "id": r["id"],
            "name": r["name"],
            "protocol": r["protocol"],
            "base_url": r["base_url"],
            "api_key_masked": masked,
            "has_key": bool(plain.strip()),
            "allow_empty_key": allow_empty,
            "is_placeholder": is_ph,
            "model": r["model"],
            "price_in": r["price_in"],
            "price_out": r["price_out"],
            "price_cache_read": r["price_cache_read"],
            "price_cache_write": r["price_cache_write"],
            "currency": r["currency"] or "RMB",
            "notes": r["notes"] or "",
            "tags": tags_str or "",
            "tags_list": tags_list,
            "custom_headers": headers_dict,
            "timeout_override": timeout_ov,
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }

    def list_profiles(self) -> List[Dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM profiles ORDER BY updated_at DESC, id DESC"
            ).fetchall()
        return [self._row_to_public_profile(r) for r in rows]

    def get_profile_with_secret(self, profile_id: int) -> Optional[Dict[str, Any]]:
        with self._conn() as conn:
            r = conn.execute(
                "SELECT * FROM profiles WHERE id = ?", (profile_id,)
            ).fetchone()
        if not r:
            return None
        headers_raw = r["custom_headers"] if "custom_headers" in r.keys() else "{}"
        try:
            headers_dict = json.loads(headers_raw or "{}")
            if not isinstance(headers_dict, dict):
                headers_dict = {}
        except Exception:
            headers_dict = {}
        return {
            "id": r["id"],
            "name": r["name"],
            "protocol": r["protocol"],
            "base_url": r["base_url"],
            "api_key": decrypt_secret(r["api_key_enc"]),
            "allow_empty_key": bool(r["allow_empty_key"]) if "allow_empty_key" in r.keys() else False,
            "model": r["model"],
            "price_in": float(r["price_in"] or 0.0),
            "price_out": float(r["price_out"] or 0.0),
            "price_cache_read": float(r["price_cache_read"] or 0.0),
            "price_cache_write": float(r["price_cache_write"] or 0.0),
            "currency": r["currency"] or "RMB",
            "notes": r["notes"] or "",
            "tags": r["tags"] if "tags" in r.keys() else "",
            "custom_headers": headers_dict,
            "timeout_override": float(r["timeout_override"] or 0.0) if "timeout_override" in r.keys() else 0.0,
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
        allow_empty = bool(data.get("allow_empty_key", False))
        if not raw_key and is_local_url(base_url) and "allow_empty_key" not in data:
            allow_empty = True

        if raw_key and ("PLACEHOLDER" not in raw_key.upper()) and ("待替换" not in raw_key):
            name = re.sub(r"\s*[（(]\s*(待填\s*Key|Pending\s*Key)\s*[）)]\s*$", "", name, flags=re.IGNORECASE).strip()

        price_in = max(0.0, float(data.get("price_in") or 0.0))
        price_out = max(0.0, float(data.get("price_out") or 0.0))
        price_cache_read = max(0.0, float(data.get("price_cache_read") or 0.0))
        price_cache_write = max(0.0, float(data.get("price_cache_write") or 0.0))
        currency = str(data.get("currency") or "RMB").upper()
        if currency not in {"RMB", "USD", "EUR", "JPY"}:
            currency = "RMB"
        notes = str(data.get("notes") or "")
        tags = normalize_tags(data.get("tags", ""))
        custom_headers_dict = parse_custom_headers(data.get("custom_headers", "{}"))
        custom_headers_json = json.dumps(custom_headers_dict, ensure_ascii=False)
        timeout_override = max(0.0, min(600.0, float(data.get("timeout_override") or 0.0)))

        if not name or not base_url or not model:
            raise ValueError("站点名称、Base URL 和模型名均不能为空 / Name, Base URL, and Model are required")
        if not (base_url.startswith("http://") or base_url.startswith("https://")):
            raise ValueError("Base URL 必须以 http:// 或 https:// 开头 / Base URL must start with http:// or https://")

        with self._conn() as conn:
            if pid:
                existing = conn.execute(
                    "SELECT api_key_enc FROM profiles WHERE id = ?", (pid,)
                ).fetchone()
                if not existing:
                    raise ValueError("站点不存在 / Profile not found")
                if raw_key:
                    key_enc = encrypt_secret(raw_key)
                elif allow_empty and not existing["api_key_enc"]:
                    key_enc = ""
                else:
                    key_enc = existing["api_key_enc"]
                conn.execute(
                    """
                    UPDATE profiles
                    SET name=?, protocol=?, base_url=?, api_key_enc=?, model=?,
                        price_in=?, price_out=?, price_cache_read=?, price_cache_write=?,
                        currency=?, notes=?, tags=?, custom_headers=?, timeout_override=?,
                        allow_empty_key=?, updated_at=?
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
                        tags,
                        custom_headers_json,
                        timeout_override,
                        1 if allow_empty else 0,
                        now,
                        pid,
                    ),
                )
            else:
                if raw_key:
                    key_enc = encrypt_secret(raw_key)
                elif allow_empty:
                    key_enc = ""
                elif clone_from_id:
                    src = conn.execute(
                        "SELECT api_key_enc FROM profiles WHERE id = ?", (int(clone_from_id),)
                    ).fetchone()
                    if not src:
                        raise ValueError("克隆源站点不存在 / Clone source profile not found")
                    key_enc = src["api_key_enc"]
                else:
                    raise ValueError("新建云端站点必须填写 API Key（本地端点可勾选「免 Key 本地端点」） / API Key required unless local no-key mode is enabled")
                cur = conn.execute(
                    """
                    INSERT INTO profiles(
                        name, protocol, base_url, api_key_enc, model,
                        price_in, price_out, price_cache_read, price_cache_write,
                        currency, notes, tags, custom_headers, timeout_override,
                        allow_empty_key, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                        tags,
                        custom_headers_json,
                        timeout_override,
                        1 if allow_empty else 0,
                        now,
                        now,
                    ),
                )
                pid = cur.lastrowid

        for p in self.list_profiles():
            if p["id"] == pid:
                return p
        raise RuntimeError("保存站点后读取失败 / Failed to read saved profile")

    def delete_profile(self, profile_id: int) -> bool:
        with self._conn() as conn:
            conn.execute("DELETE FROM profiles WHERE id = ?", (profile_id,))
        return True

    def duplicate_profile(self, profile_id: int) -> Dict[str, Any]:
        now = int(time.time())
        with self._conn() as conn:
            r = conn.execute("SELECT * FROM profiles WHERE id = ?", (profile_id,)).fetchone()
            if not r:
                raise ValueError("待克隆的站点不存在 / Source profile not found")
            new_name = f"{r['name']}-Copy"
            cur = conn.execute(
                """
                INSERT INTO profiles(
                    name, protocol, base_url, api_key_enc, model,
                    price_in, price_out, price_cache_read, price_cache_write,
                    currency, notes, tags, custom_headers, timeout_override,
                    allow_empty_key, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    r["tags"] if "tags" in r.keys() else "",
                    r["custom_headers"] if "custom_headers" in r.keys() else "{}",
                    r["timeout_override"] if "timeout_override" in r.keys() else 0.0,
                    r["allow_empty_key"] if "allow_empty_key" in r.keys() else 0,
                    now,
                    now,
                ),
            )
            new_id = cur.lastrowid
        for p in self.list_profiles():
            if p["id"] == new_id:
                return p
        raise RuntimeError("克隆站点后读取失败 / Failed to read cloned profile")

    def export_profiles_payload(self) -> Dict[str, Any]:
        """导出脱敏 JSON 站点配置（默认绝不包含任何 API Key 明文或密文，安全可分享）"""
        items = []
        for p in self.list_profiles():
            items.append(
                {
                    "name": p["name"],
                    "protocol": p["protocol"],
                    "base_url": p["base_url"],
                    "model": p["model"],
                    "price_in": p["price_in"],
                    "price_out": p["price_out"],
                    "price_cache_read": p["price_cache_read"],
                    "price_cache_write": p["price_cache_write"],
                    "currency": p["currency"],
                    "notes": p["notes"],
                    "tags": p["tags"],
                    "custom_headers": p["custom_headers"],
                    "timeout_override": p["timeout_override"],
                    "allow_empty_key": p["allow_empty_key"],
                }
            )
        return {
            "schema": "relaybench.profiles.v1",
            "exported_at": int(time.time()),
            "sanitized": True,
            "profiles": items,
        }

    def import_profiles_json(self, raw_json: str) -> Dict[str, Any]:
        try:
            parsed = json.loads(raw_json)
        except Exception as e:
            raise ValueError(f"JSON 格式解析失败 / Invalid JSON: {e}") from e

        items = parsed.get("profiles") if isinstance(parsed, dict) else parsed
        if not isinstance(items, list) or not items:
            raise ValueError("JSON 中未找到有效的 profiles 列表 / No profiles array found in JSON")

        imported = 0
        skipped: List[str] = []
        for idx, item in enumerate(items):
            if not isinstance(item, dict):
                skipped.append(f"#{idx + 1}")
                continue
            name = str(item.get("name") or "").strip()
            base_url = str(item.get("base_url") or "").strip()
            model = str(item.get("model") or "").strip()
            if not name or not base_url or not model:
                skipped.append(name or f"#{idx + 1}")
                continue
            allow_empty = bool(item.get("allow_empty_key", False)) or is_local_url(base_url)
            raw_key = str(item.get("api_key") or "").strip()
            if not raw_key and not allow_empty:
                raw_key = "PLACEHOLDER_KEY"
            self.save_profile(
                {
                    "name": name,
                    "protocol": item.get("protocol", "openai_chat"),
                    "base_url": base_url,
                    "api_key": raw_key,
                    "allow_empty_key": allow_empty,
                    "model": model,
                    "price_in": item.get("price_in", 0),
                    "price_out": item.get("price_out", 0),
                    "price_cache_read": item.get("price_cache_read", 0),
                    "price_cache_write": item.get("price_cache_write", 0),
                    "currency": item.get("currency", "RMB"),
                    "notes": item.get("notes", ""),
                    "tags": item.get("tags", ""),
                    "custom_headers": item.get("custom_headers", {}),
                    "timeout_override": item.get("timeout_override", 0),
                }
            )
            imported += 1
        return {"imported": imported, "skipped": skipped, "profiles": self.list_profiles()}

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

    def get_profile_trend(
        self,
        profile_id: Optional[int] = None,
        profile_name: str = "",
        limit: int = 30,
    ) -> List[Dict[str, Any]]:
        """返回指定站点按时间正序排列的历史趋势点（用于白天/晚高峰折线图）"""
        with self._conn() as conn:
            if profile_id is not None:
                rows = conn.execute(
                    "SELECT id, profile_id, profile_name, model, preset, summary_json, created_at "
                    "FROM runs WHERE profile_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
                    (int(profile_id), int(limit)),
                ).fetchall()
            elif profile_name:
                rows = conn.execute(
                    "SELECT id, profile_id, profile_name, model, preset, summary_json, created_at "
                    "FROM runs WHERE profile_name = ? ORDER BY created_at DESC, id DESC LIMIT ?",
                    (profile_name, int(limit)),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, profile_id, profile_name, model, preset, summary_json, created_at "
                    "FROM runs ORDER BY created_at DESC, id DESC LIMIT ?",
                    (int(limit),),
                ).fetchall()
        points: List[Dict[str, Any]] = []
        for r in reversed(rows):
            s = json.loads(r["summary_json"])
            cost = s.get("cost_estimate") or {}
            points.append(
                {
                    "run_id": r["id"],
                    "profile_id": r["profile_id"],
                    "profile_name": r["profile_name"],
                    "model": r["model"],
                    "preset": r["preset"],
                    "created_at": r["created_at"],
                    "overall_score": s.get("overall_score"),
                    "ttfb": s.get("ttfb"),
                    "tps": s.get("tps"),
                    "cache_avg_hit": s.get("cache_avg_hit"),
                    "cache_status": s.get("cache_status", "SKIP"),
                    "effective_100m": cost.get("effective_100m") if cost.get("has_price") else None,
                    "currency": cost.get("currency", "RMB"),
                }
            )
        return points

    # ---------------- Blind Tests & Custom Prompt Library ----------------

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

    def list_custom_prompts(self) -> List[Dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM custom_prompts ORDER BY updated_at DESC, id DESC"
            ).fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "prompt": r["prompt"],
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            }
            for r in rows
        ]

    def save_custom_prompt(self, data: Dict[str, Any]) -> Dict[str, Any]:
        now = int(time.time())
        cid = data.get("id")
        title = str(data.get("title") or "").strip()
        prompt = str(data.get("prompt") or "").strip()
        if not title or not prompt:
            raise ValueError("题目标题与内容均不能为空 / Prompt title and content are required")
        with self._conn() as conn:
            if cid:
                conn.execute(
                    "UPDATE custom_prompts SET title=?, prompt=?, updated_at=? WHERE id=?",
                    (title, prompt, now, int(cid)),
                )
                pid = int(cid)
            else:
                cur = conn.execute(
                    "INSERT INTO custom_prompts(title, prompt, created_at, updated_at) VALUES (?, ?, ?, ?)",
                    (title, prompt, now, now),
                )
                pid = int(cur.lastrowid)
        for item in self.list_custom_prompts():
            if item["id"] == pid:
                return item
        raise RuntimeError("保存自定义盲测题失败 / Failed to read saved custom prompt")

    def delete_custom_prompt(self, prompt_id: int) -> bool:
        with self._conn() as conn:
            conn.execute("DELETE FROM custom_prompts WHERE id = ?", (int(prompt_id),))
        return True
