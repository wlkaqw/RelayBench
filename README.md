# RelayBench

**Local Windows desktop benchmarking & anti-spoofing audit instrument for LLM API relays and multi-protocol gateways.**

English | [简体中文](./README_CN.md)

[![Release](https://img.shields.io/github/v/release/wlkaqw/RelayBench?style=flat-square&color=b45309)](https://github.com/wlkaqw/RelayBench/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-166534?style=flat-square)](./LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-292925?style=flat-square)](#quick-start)

---

## Why RelayBench?

Cheap LLM API relays often look attractive on list price, yet silently degrade real coding-agent workflows (Claude Code, Codex, Cursor, etc.):

- **Account-pool switching breaks prompt caching** — a relay advertises 90% cache discount, but round-robin upstream accounts drop prefix cache every 2nd turn, inflating your actual bill by 2x–5x.
- **Silent model downgrades or protocol spoofing** — endpoints claim flagship models while stripping reasoning chains, truncating long context, or mangling nested tool-calling JSON.
- **No safe local workflow** — pasting live API keys into web testers is risky, and one-off CLI scripts make daytime vs. peak-hour comparison tedious.

**RelayBench** runs 100% locally on Windows (Edge WebView2 + SQLite), encrypts every API key at rest via **Windows DPAPI**, measures multi-turn sticky cache curves, computes the **effective cost per 100M tokens after cache-drop penalties**, and includes a side-by-side blind A/B arena.

---

## Screenshots

### 1. Station & Model Library (Dark Mode)
![RelayBench Profiles](docs/screenshots/01-profiles-dark.png)

### 2. Full Benchmark Console & Cost Estimator (Light Mode)
![RelayBench Benchmark Console](docs/screenshots/02-bench-light.png)

### 3. History KPI Strip, Unified Cost Ranking & Structured Diagnostics
![RelayBench History & Diagnostics](docs/screenshots/03-history-detail-dark.png)

---

## Core Capabilities

| Module | What It Tests & Delivers |
|---|---|
| **01 · Station & Model Library** | Four native protocols (`OpenAI Chat`, `OpenAI Responses`, `Anthropic Messages`, `Gemini Native`); one-click `/v1/models` fetch; Windows DPAPI key encryption (UI only shows masked tail); draft-mode station cloning; instant `System Proxy / Direct / Custom Proxy` switcher. |
| **02 · Full Benchmark Console** | Pre-run token & cost estimator with high-spend guard; streaming TTFB & throughput (`t/s`); 3–7 turn sticky prompt-cache decay curve + **real effective cost per 100M tokens**; nested Tool Calling & concurrent stress test; anti-spoofing audit (protocol/ID check, reasoning integrity, strict JSON, system prompt adherence, logic traps); tiered needle-in-a-haystack (`16K / 32K / 64K / 128K`); 2-turn agentic tool loop; live safe abort. |
| **03 · Side-by-Side Blind Arena** | 4 built-in high-signal engineering prompts + custom prompt input; blind mask randomly swaps A/B and hides provider names until vote; auto speed-delta badges; safe Markdown & code-block rendering; tie support and cumulative win-rate archive. |
| **04 · History & Reports** | Portable local SQLite database (`data/relaybench.db`); top KPI summary strip; filter by station **or** model name; sortable columns with unified currency normalization (`USD × 7.2 → RMB`); structured diagnostic cards + raw JSON toggle; one-click Markdown report export. |

### Scoring & Effective Cost Methodology

- **100-Point Score Breakdown**: Streaming Throughput `20` (≥ 35 t/s full) · Sticky Cache `25` (avg ≥ 80% `PASS`, 35–79% `FLAKY`, < 35% `NO_CACHE`) · Tool Calling `15` · Concurrency `15` · Anti-Spoofing & Logic `15` · Long-Context Recall `10`.
- **Effective Cost per 100M Tokens**: Modeled on a typical coding-agent traffic mix (`2M` fresh input + `2M` output + `8M` cache write + `88M` reusable prefix context). Any measured cache-miss fraction falls back to full input pricing, exposing relays that advertise low unit rates but constantly drop cache.

---

## Quick Start

### Option A: Download Standalone Executable (Recommended)

1. Go to [**Releases**](https://github.com/wlkaqw/RelayBench/releases/latest) and download `RelayBench.exe`.
2. Double-click `RelayBench.exe` on Windows 10/11 (uses built-in Microsoft Edge WebView2; no Python required).
3. Data is stored portably alongside the executable in `data/relaybench.db` (falls back to `%APPDATA%\RelayBench\relaybench.db` if the folder is read-only).

### Option B: Run from Source

Requires **Python 3.10+** on Windows:

```powershell
git clone https://github.com/wlkaqw/RelayBench.git
cd RelayBench
pip install -r requirements.txt

# Launch desktop app
python app.py
```

### Build Standalone `.exe`

```powershell
pip install pyinstaller
.\build.ps1
# Output: dist\RelayBench.exe
```

---

## Security & Privacy

- **Zero Telemetry / Zero Cloud Sync**: RelayBench only sends HTTP requests to the exact API endpoints you configure.
- **Local DPAPI Key Protection**: API keys are encrypted using Windows `CryptProtectData` bound to your current Windows user session before writing to SQLite.
- **Safe Local Storage**: `data/`, `*.db`, and `dist/` are excluded via `.gitignore` so personal keys and benchmark logs never enter version control.

---

## Keyboard Shortcuts

- `Ctrl + 1..4` — Switch between the 4 main views
- `Ctrl + Enter` — Submit active drawer form or trigger Blind Arena comparison
- `Esc` — Close slide-over editor drawer or diagnostic detail panel

## License

[MIT](./LICENSE) © 2026 [wlkaqw](https://github.com/wlkaqw)
