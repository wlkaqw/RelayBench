"""
本机配置文件只读探测 & 客户端配置片段生成器：
1. 只读探测本机常见 AI 客户端配置：
   - ~/.claude/settings.json (Claude Code)
   - ~/.codex/config.toml (OpenAI Codex CLI)
   - ./.env 或 ~/.env (OpenAI / Anthropic / Gemini 环境变量)
   返回脱敏预览列表，原始 Key 仅留存于内存候选池，用户确认后直接后端加密写入 SQLite。
2. 将任意站点一键导出为 Claude Code / Codex / .env 配置片段（默认脱敏占位，支持显式开启填真 Key）。
"""

import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .crypto_dpapi import mask_secret
from .storage import is_local_url


def _read_dotenv_file(path: Path) -> Dict[str, str]:
    out: Dict[str, str] = {}
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return out
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k:
            out[k] = v
    return out


def _detect_claude_code(home: Path) -> List[Dict[str, Any]]:
    candidates: List[Dict[str, Any]] = []
    cfg_path = home / ".claude" / "settings.json"
    if not cfg_path.is_file():
        return candidates
    try:
        data = json.loads(cfg_path.read_text(encoding="utf-8", errors="ignore"))
    except Exception:
        return candidates
    env = data.get("env") if isinstance(data, dict) else None
    if not isinstance(env, dict):
        return candidates
    base_url = str(env.get("ANTHROPIC_BASE_URL") or "").strip()
    api_key = str(env.get("ANTHROPIC_AUTH_TOKEN") or env.get("ANTHROPIC_API_KEY") or "").strip()
    model = str(env.get("ANTHROPIC_MODEL") or data.get("model") or "claude-sonnet-4-6").strip()
    if base_url or api_key:
        candidates.append(
            {
                "source": "Claude Code (~/.claude/settings.json)",
                "name": "Claude Code Local",
                "protocol": "anthropic",
                "base_url": base_url or "https://api.anthropic.com",
                "api_key": api_key,
                "model": model,
                "tags": "imported, claude-code",
                "allow_empty_key": is_local_url(base_url),
            }
        )
    return candidates


def _detect_codex(home: Path) -> List[Dict[str, Any]]:
    candidates: List[Dict[str, Any]] = []
    cfg_path = home / ".codex" / "config.toml"
    if not cfg_path.is_file():
        return candidates
    try:
        text = cfg_path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return candidates

    model_m = re.search(r'^\s*model\s*=\s*["\']([^"\']+)["\']', text, re.MULTILINE)
    model = model_m.group(1).strip() if model_m else "gpt-5.4"
    # Extract base_url entries from config.toml
    urls = re.findall(r'^\s*base_url\s*=\s*["\']([^"\']+)["\']', text, re.MULTILINE)
    env_keys = re.findall(r'^\s*env_key\s*=\s*["\']([^"\']+)["\']', text, re.MULTILINE)
    auth_key = ""
    auth_path = home / ".codex" / "auth.json"
    if auth_path.is_file():
        try:
            auth_data = json.loads(auth_path.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(auth_data, dict):
                auth_key = str(auth_data.get("OPENAI_API_KEY") or "").strip()
        except Exception:
            pass
    if not auth_key and env_keys:
        auth_key = os.environ.get(env_keys[0], "").strip()

    for idx, url in enumerate(urls[:4]):
        candidates.append(
            {
                "source": "Codex (~/.codex/config.toml)",
                "name": f"Codex Relay #{idx + 1}" if idx > 0 else "Codex Local",
                "protocol": "openai_responses",
                "base_url": url.strip(),
                "api_key": auth_key,
                "model": model,
                "tags": "imported, codex",
                "allow_empty_key": is_local_url(url),
            }
        )
    return candidates


def _detect_dotenv(search_dirs: List[Path]) -> List[Dict[str, Any]]:
    candidates: List[Dict[str, Any]] = []
    seen_files = set()
    for d in search_dirs:
        p = (d / ".env").resolve()
        if not p.is_file() or str(p) in seen_files:
            continue
        seen_files.add(str(p))
        env = _read_dotenv_file(p)
        if not env:
            continue
        src = f".env ({p.parent.name})"
        if env.get("OPENAI_BASE_URL") or env.get("OPENAI_API_KEY"):
            b = env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
            candidates.append(
                {
                    "source": src,
                    "name": "OpenAI (.env)",
                    "protocol": "openai_chat",
                    "base_url": b,
                    "api_key": env.get("OPENAI_API_KEY", ""),
                    "model": env.get("OPENAI_MODEL", "gpt-4.1"),
                    "tags": "imported, env",
                    "allow_empty_key": is_local_url(b),
                }
            )
        if env.get("ANTHROPIC_BASE_URL") or env.get("ANTHROPIC_API_KEY") or env.get("ANTHROPIC_AUTH_TOKEN"):
            b = env.get("ANTHROPIC_BASE_URL") or "https://api.anthropic.com"
            candidates.append(
                {
                    "source": src,
                    "name": "Anthropic (.env)",
                    "protocol": "anthropic",
                    "base_url": b,
                    "api_key": env.get("ANTHROPIC_API_KEY") or env.get("ANTHROPIC_AUTH_TOKEN", ""),
                    "model": env.get("ANTHROPIC_MODEL", "claude-sonnet-4-6"),
                    "tags": "imported, env",
                    "allow_empty_key": is_local_url(b),
                }
            )
        if env.get("GEMINI_API_KEY") or env.get("GEMINI_BASE_URL"):
            b = env.get("GEMINI_BASE_URL") or "https://generativelanguage.googleapis.com"
            candidates.append(
                {
                    "source": src,
                    "name": "Gemini (.env)",
                    "protocol": "gemini",
                    "base_url": b,
                    "api_key": env.get("GEMINI_API_KEY", ""),
                    "model": env.get("GEMINI_MODEL", "gemini-2.5-pro"),
                    "tags": "imported, env",
                    "allow_empty_key": is_local_url(b),
                }
            )
    return candidates


def scan_local_configs(
    home_dir: Optional[Path] = None,
    extra_dirs: Optional[List[Path]] = None,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    返回 (safe_preview_list, raw_candidates_list)。
    safe_preview_list 不含原始 api_key，可直接发给前端展示勾选。
    """
    home = home_dir or Path.home()
    dirs = [Path.cwd(), home]
    if extra_dirs:
        dirs.extend(extra_dirs)

    raw: List[Dict[str, Any]] = []
    raw.extend(_detect_claude_code(home))
    raw.extend(_detect_codex(home))
    raw.extend(_detect_dotenv(dirs))

    # Deduplicate by (protocol, base_url, model)
    deduped: List[Dict[str, Any]] = []
    seen = set()
    for item in raw:
        key = (item["protocol"], item["base_url"].rstrip("/"), item["model"])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(item)

    previews: List[Dict[str, Any]] = []
    for idx, item in enumerate(deduped):
        previews.append(
            {
                "index": idx,
                "source": item["source"],
                "name": item["name"],
                "protocol": item["protocol"],
                "base_url": item["base_url"],
                "model": item["model"],
                "tags": item["tags"],
                "has_key": bool(item.get("api_key")),
                "api_key_masked": mask_secret(item.get("api_key", "")) if item.get("api_key") else "(empty)",
                "allow_empty_key": bool(item.get("allow_empty_key")),
            }
        )
    return previews, deduped


def build_config_snippet(
    profile: Dict[str, Any],
    target: str = "claude_code",
    include_secret: bool = False,
) -> Dict[str, str]:
    """
    生成 Claude Code / Codex / OpenAI .env 配置片段。
    默认 include_secret=False（脱敏占位），避免误粘贴泄露。
    """
    base_url = str(profile.get("base_url") or "").strip().rstrip("/")
    model = str(profile.get("model") or "").strip()
    raw_key = str(profile.get("api_key") or "").strip()
    allow_empty = bool(profile.get("allow_empty_key"))

    if allow_empty and not raw_key:
        key_val = "ollama"
    elif include_secret and raw_key:
        key_val = raw_key
    else:
        key_val = f"YOUR_API_KEY ({mask_secret(raw_key)})" if raw_key else "YOUR_API_KEY"

    t = str(target or "claude_code").lower()
    if t == "claude_code":
        obj = {
            "env": {
                "ANTHROPIC_BASE_URL": base_url,
                "ANTHROPIC_AUTH_TOKEN": key_val,
                "ANTHROPIC_MODEL": model,
            }
        }
        return {
            "target": "claude_code",
            "filename": "~/.claude/settings.json",
            "content": json.dumps(obj, ensure_ascii=False, indent=2),
        }

    if t == "codex":
        slug = re.sub(r"[^a-zA-Z0-9_]+", "_", str(profile.get("name") or "relay").lower()).strip("_") or "relay"
        toml_text = (
            f'model = "{model}"\n'
            f'model_provider = "{slug}"\n\n'
            f'[model_providers.{slug}]\n'
            f'name = "{profile.get("name") or slug}"\n'
            f'base_url = "{base_url}"\n'
            f'wire_api = "responses"\n'
            f'env_key = "RELAYBENCH_API_KEY"\n\n'
            f'# PowerShell / bash:\n'
            f'# $env:RELAYBENCH_API_KEY = "{key_val}"\n'
        )
        return {
            "target": "codex",
            "filename": "~/.codex/config.toml",
            "content": toml_text,
        }

    # Default: openai_env (.env)
    proto = str(profile.get("protocol") or "openai_chat")
    if proto == "anthropic":
        lines = [
            f'ANTHROPIC_BASE_URL="{base_url}"',
            f'ANTHROPIC_API_KEY="{key_val}"',
            f'ANTHROPIC_MODEL="{model}"',
        ]
    elif proto == "gemini":
        lines = [
            f'GEMINI_BASE_URL="{base_url}"',
            f'GEMINI_API_KEY="{key_val}"',
            f'GEMINI_MODEL="{model}"',
        ]
    else:
        lines = [
            f'OPENAI_BASE_URL="{base_url}"',
            f'OPENAI_API_KEY="{key_val}"',
            f'OPENAI_MODEL="{model}"',
        ]
    return {
        "target": "openai_env",
        "filename": ".env",
        "content": "\n".join(lines) + "\n",
    }
