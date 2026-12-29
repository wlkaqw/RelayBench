"""Cross-platform unit & integration test suite (Windows / macOS / Linux CI)."""

import http.server
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import BridgeAPI, WEB_RPC_METHODS, get_ui_dir
from core import crypto_dpapi
from core.cli import run_cli_bench
from core.env_detect import build_config_snippet, scan_local_configs
from core.storage import Storage


class _MockLLMHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        if body.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            ch = {
                "id": "chatcmpl-ci",
                "model": body.get("model", "ci-model"),
                "choices": [{"delta": {"content": "Quicksort partitions arrays in O(n log n) average time."}}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 14},
            }
            self.wfile.write(f"data: {json.dumps(ch)}\n\n".encode("utf-8"))
            self.wfile.write(b"data: [DONE]\n\n")
            return

        text = "OK"
        tool_calls = None
        msgs = body.get("messages") or []
        if body.get("tools"):
            tool_calls = [
                {
                    "id": "call_ci_1",
                    "type": "function",
                    "function": {
                        "name": "run_sql_check",
                        "arguments": json.dumps(
                            {
                                "database": "prod_orders",
                                "tables": ["orders", "payments"],
                                "dry_run": True,
                                "retry": {"max_attempts": 3, "backoff_ms": 500},
                            }
                        ),
                    },
                }
            ]
        elif "strict JSON" in str(msgs) or "严格 JSON" in str(msgs):
            text = json.dumps({"status": "ok", "score": 95, "tags": ["fast", "stable"], "nested": {"v": 2}})
        elif "SIG:77" in str(body):
            text = "Line one [SIG:77]\nLine two [SIG:77]"
        elif "funcs =" in str(msgs):
            text = "[2, 3, 4]"
        elif "3x3" in str(msgs):
            text = "2"

        resp = {
            "id": "chatcmpl-ci-json",
            "model": body.get("model", "ci-model"),
            "choices": [
                {
                    "message": {
                        "role": "assistant",
                        "content": text,
                        **({"tool_calls": tool_calls} if tool_calls else {}),
                    }
                }
            ],
            "usage": {"prompt_tokens": 5200, "completion_tokens": 16, "prompt_tokens_details": {"cached_tokens": 4700}},
        }
        raw = json.dumps(resp).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class CrossPlatformTests(unittest.TestCase):
    def test_native_and_fernet_vault_roundtrip(self):
        secret = "dummy_key_cross_platform_test_123456"
        enc = crypto_dpapi.encrypt_secret(secret)
        self.assertNotEqual(enc, secret)
        if sys.platform == "win32":
            self.assertTrue(enc.startswith("dpapi:"))
        else:
            self.assertTrue(enc.startswith("fernet:"))
        self.assertEqual(crypto_dpapi.decrypt_secret(enc), secret)

        # Explicitly test Fernet vault path on all OSes (including Windows CI)
        with tempfile.TemporaryDirectory() as td:
            vdir = Path(td)
            f_enc = crypto_dpapi._encrypt_fernet(secret, vault_dir=vdir)
            self.assertTrue(f_enc.startswith("fernet:"))
            self.assertEqual(crypto_dpapi._decrypt_fernet(f_enc, vault_dir=vdir), secret)
            self.assertTrue((vdir / ".vault.key").is_file())

        # Backward compatibility with legacy plain: records
        import base64
        legacy = "plain:" + base64.b64encode(secret.encode("utf-8")).decode("ascii")
        self.assertEqual(crypto_dpapi.decrypt_secret(legacy), secret)

    def test_ui_assets_and_storage_settings(self):
        ui_dir = get_ui_dir()
        for fname in ("index.html", "styles.css", "app.js", "i18n.js", "themes.js", "pricing.js", "scorecard.js"):
            self.assertTrue((ui_dir / fname).is_file(), f"Missing UI file: {fname}")

        with tempfile.TemporaryDirectory() as td:
            st = Storage(db_path=Path(td) / "ci.db")
            cfg = st.get_settings()
            self.assertIn("vault_backend", cfg)
            self.assertIn(cfg["vault_backend"], {"DPAPI", "KEYCHAIN", "AES-0600", "PLAIN-0600"})
            self.assertIn("quick_ping_all", WEB_RPC_METHODS)
            self.assertIn("get_watch_status", WEB_RPC_METHODS)

    def test_local_config_detect_and_snippet(self):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            (home / ".claude").mkdir()
            (home / ".claude" / "settings.json").write_text(
                json.dumps({"env": {"ANTHROPIC_BASE_URL": "https://api.demo.test", "ANTHROPIC_AUTH_TOKEN": "dummy_key_claude_test_001234", "ANTHROPIC_MODEL": "claude-sonnet-4-6"}}),
                encoding="utf-8",
            )
            previews, raw = scan_local_configs(home_dir=home, extra_dirs=[])
            self.assertEqual(len(previews), 1)
            self.assertNotIn("api_key", previews[0])
            snip = build_config_snippet(raw[0], "claude_code", include_secret=False)
            self.assertNotIn("dummy_key_claude_test_001234", snip["content"])

    def test_headless_cli_and_ping_all_e2e(self):
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _MockLLMHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as td:
                tmp = Path(td)
                st = Storage(db_path=tmp / "cli.db")
                st.save_settings({"proxy_mode": "direct"})
                st.save_profile(
                    {
                        "name": "CI-Local-Mock",
                        "protocol": "openai_chat",
                        "base_url": f"http://127.0.0.1:{port}/v1",
                        "api_key": "",
                        "allow_empty_key": True,
                        "model": "gpt-5.4",
                        "tags": "ci",
                        "price_in": 2.5,
                        "price_out": 15.0,
                        "currency": "USD",
                    }
                )
                api = BridgeAPI(st, runtime_mode="web")
                ping = api.quick_ping_all()
                self.assertTrue(ping["ok"])
                self.assertTrue(next(iter(ping["results"].values()))["ok"])

                out_json = str(tmp / "report.json")
                rc = run_cli_bench(st, tag="ci", preset="quick", lang="en", json_out=out_json, speed_samples=1)
                self.assertEqual(rc, 0)
                data = json.loads(Path(out_json).read_text(encoding="utf-8"))
                self.assertEqual(len(data.get("runs", [])), 1)
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
