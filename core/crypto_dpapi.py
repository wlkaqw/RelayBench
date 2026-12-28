"""
Windows 原生 DPAPI 加解密封装（零第三方依赖，仅当前 Windows 登录用户可解密）。
非 Windows 环境自动降级为明文 Base64（带前缀区分）。
"""

import base64
import ctypes
import ctypes.wintypes
import sys


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


_DPAPI_PREFIX = "dpapi:"
_PLAIN_PREFIX = "plain:"


def encrypt_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    raw = plaintext.encode("utf-8")
    if sys.platform != "win32":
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
