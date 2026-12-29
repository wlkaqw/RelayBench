"""
跨平台本地 API Key 加密封装：
- Windows : 原生 DPAPI（仅当前 Windows 登录用户可解密，前缀 `dpapi:`）
- macOS   : 优先使用系统 Keychain（/usr/bin/security）托管 32B 主密钥，不可用时回退 0600 私有密钥文件，
            使用 cryptography.fernet (AES-128-CBC + HMAC-SHA256) 加密落盘（前缀 `fernet:`）
- Linux   : 使用 0600 权限私有密钥文件 (~/.local/share/relaybench/.vault.key) + Fernet 加密（前缀 `fernet:`）
- 兼容    : 完整向后兼容旧版 `plain:` 与 `dpapi:` 记录；若极简环境未安装 cryptography，优雅降级 `plain:`。
"""

import base64
import ctypes
import ctypes.wintypes
import os
from pathlib import Path
import stat
import subprocess
import sys
from typing import Optional


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


_DPAPI_PREFIX = "dpapi:"
_FERNET_PREFIX = "fernet:"
_PLAIN_PREFIX = "plain:"

_KEYCHAIN_SERVICE = "com.relaybench.vault"
_KEYCHAIN_ACCOUNT = "master-key"
_CACHED_FERNET_KEY: Optional[bytes] = None
_CACHED_BACKEND_NAME: Optional[str] = None


def _resolve_vault_key_path() -> Path:
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / "RelayBench"
    elif sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", str(Path.home()))) / "RelayBench"
    else:
        xdg = os.environ.get("XDG_DATA_HOME")
        base = (Path(xdg) if xdg else (Path.home() / ".local" / "share")) / "relaybench"
    base.mkdir(parents=True, exist_ok=True)
    return base / ".vault.key"


def _macos_keychain_get() -> Optional[bytes]:
    if sys.platform != "darwin":
        return None
    try:
        res = subprocess.run(
            ["security", "find-generic-password", "-s", _KEYCHAIN_SERVICE, "-a", _KEYCHAIN_ACCOUNT, "-w"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip().encode("ascii")
    except Exception:
        pass
    return None


def _macos_keychain_set(key_b64: bytes) -> bool:
    if sys.platform != "darwin":
        return False
    try:
        res = subprocess.run(
            [
                "security",
                "add-generic-password",
                "-U",
                "-s",
                _KEYCHAIN_SERVICE,
                "-a",
                _KEYCHAIN_ACCOUNT,
                "-w",
                key_b64.decode("ascii"),
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return res.returncode == 0
    except Exception:
        return False


def _get_or_create_fernet_key(vault_dir: Optional[Path] = None) -> bytes:
    global _CACHED_FERNET_KEY, _CACHED_BACKEND_NAME
    if _CACHED_FERNET_KEY is not None and vault_dir is None:
        return _CACHED_FERNET_KEY

    from cryptography.fernet import Fernet

    if vault_dir is None and sys.platform == "darwin":
        kc_key = _macos_keychain_get()
        if kc_key:
            _CACHED_FERNET_KEY = kc_key
            _CACHED_BACKEND_NAME = "KEYCHAIN"
            return kc_key

    key_path = (vault_dir / ".vault.key") if vault_dir is not None else _resolve_vault_key_path()
    if key_path.is_file():
        key = key_path.read_bytes().strip()
        if vault_dir is None:
            _CACHED_FERNET_KEY = key
            _CACHED_BACKEND_NAME = "AES-0600"
        return key

    key = Fernet.generate_key()
    if vault_dir is None and sys.platform == "darwin" and _macos_keychain_set(key):
        _CACHED_FERNET_KEY = key
        _CACHED_BACKEND_NAME = "KEYCHAIN"
        return key

    key_path.parent.mkdir(parents=True, exist_ok=True)
    key_path.write_bytes(key)
    try:
        os.chmod(key_path, stat.S_IRUSR | stat.S_IWUSR)
    except Exception:
        pass
    if vault_dir is None:
        _CACHED_FERNET_KEY = key
        _CACHED_BACKEND_NAME = "AES-0600"
    return key


def get_vault_backend_name() -> str:
    """返回当前平台生效的本地密钥保护引擎标识（供状态栏与设置页展示）"""
    if sys.platform == "win32":
        return "DPAPI"
    if _CACHED_BACKEND_NAME:
        return _CACHED_BACKEND_NAME
    try:
        import cryptography  # noqa: F401
        return "KEYCHAIN" if sys.platform == "darwin" else "AES-0600"
    except Exception:
        return "PLAIN-0600"


def _encrypt_fernet(plaintext: str, vault_dir: Optional[Path] = None) -> str:
    from cryptography.fernet import Fernet
    key = _get_or_create_fernet_key(vault_dir=vault_dir)
    token = Fernet(key).encrypt(plaintext.encode("utf-8")).decode("ascii")
    return _FERNET_PREFIX + token


def _decrypt_fernet(ciphertext: str, vault_dir: Optional[Path] = None) -> str:
    from cryptography.fernet import Fernet
    key = _get_or_create_fernet_key(vault_dir=vault_dir)
    token = ciphertext[len(_FERNET_PREFIX):].encode("ascii")
    return Fernet(key).decrypt(token).decode("utf-8")


def encrypt_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    raw = plaintext.encode("utf-8")
    if sys.platform != "win32":
        try:
            return _encrypt_fernet(plaintext)
        except Exception:
            return _PLAIN_PREFIX + base64.b64encode(raw).decode("ascii")

    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = _DATA_BLOB(len(raw), in_buf)
    out_blob = _DATA_BLOB()

    # CRYPTPROTECT_UI_FORBIDDEN = 0x1
    ok = crypt32.CryptProtectData(
        ctypes.byref(in_blob),
        "RelayBenchAPIKey",
        None,
        None,
        None,
        0x1,
        ctypes.byref(out_blob),
    )
    if not ok:
        raise OSError(f"DPAPI CryptProtectData failed: {ctypes.get_last_error()}")
    try:
        encrypted = ctypes.string_at(out_blob.pbData, out_blob.cbData)
        return _DPAPI_PREFIX + base64.b64encode(encrypted).decode("ascii")
    finally:
        kernel32.LocalFree(out_blob.pbData)


def decrypt_secret(ciphertext: str) -> str:
    if not ciphertext:
        return ""
    if ciphertext.startswith(_FERNET_PREFIX):
        return _decrypt_fernet(ciphertext)
    if ciphertext.startswith(_PLAIN_PREFIX):
        return base64.b64decode(ciphertext[len(_PLAIN_PREFIX):]).decode("utf-8")
    if not ciphertext.startswith(_DPAPI_PREFIX):
        return ciphertext
    if sys.platform != "win32":
        raise OSError("Cannot decrypt DPAPI secret on non-Windows platform.")

    raw = base64.b64decode(ciphertext[len(_DPAPI_PREFIX):])
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = _DATA_BLOB(len(raw), in_buf)
    out_blob = _DATA_BLOB()

    ok = crypt32.CryptUnprotectData(
        ctypes.byref(in_blob),
        None,
        None,
        None,
        None,
        0x1,
        ctypes.byref(out_blob),
    )
    if not ok:
        raise OSError(f"DPAPI CryptUnprotectData failed: {ctypes.get_last_error()}")
    try:
        decrypted = ctypes.string_at(out_blob.pbData, out_blob.cbData)
        return decrypted.decode("utf-8")
    finally:
        kernel32.LocalFree(out_blob.pbData)


def mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 10:
        return secret[:2] + "****" + secret[-2:]
    return secret[:5] + "****" + secret[-4:]
