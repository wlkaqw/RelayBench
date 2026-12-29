<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/hero-light.png" />
  <img alt="RelayBench — Local LLM API Relay Benchmark & Anti-Spoofing Audit Instrument" src="docs/hero-light.png" width="100%" />
</picture>

<p align="center">
  <strong>English</strong> · <a href="./README_CN.md">简体中文</a> &nbsp;|&nbsp;
  <a href="https://github.com/wlkaqw/RelayBench/releases"><img alt="Release" src="https://img.shields.io/github/v/release/wlkaqw/RelayBench?style=flat-square&color=c94a22" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-166534?style=flat-square" /></a>
  <a href="#quick-start"><img alt="Platform: Windows | macOS | Linux" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-141413?style=flat-square" /></a>
</p>

---

## Why RelayBench?

Cheap LLM API relays often look attractive on list price, yet silently degrade real coding-agent workflows (Claude Code, Codex, Cursor, etc.):

- **Account-pool switching breaks prompt caching** — a relay advertises 90% cache discount, but round-robin upstream accounts drop prefix cache every 2nd turn, inflating your actual bill by 2x–5x.
- **Silent model downgrades or protocol spoofing** — endpoints claim flagship models while stripping reasoning chains, truncating long context, or mangling nested tool-calling JSON.
- **No safe local workflow** — pasting live API keys into web testers is risky, and one-off CLI scripts make daytime vs. peak-hour comparison tedious.

**RelayBench** runs 100% locally on **Windows, macOS, and Linux** (native desktop WebView **or** `python app.py --web` browser mode + portable SQLite), encrypts API keys at rest via **Windows DPAPI**, supports **11 provider & local no-key templates** (OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, SiliconFlow, Groq, Together, Ollama, LM Studio, vLLM), includes **5 curated editorial themes + a custom theme engine**, instant **English / 简体中文** switching, and customizable workload weights & multi-currency FX.

---

## Screenshots

### 1. Station & Model Library — Tags, Local No-Key Endpoints & JSON Import/Export (Claude × Braun Light)
![RelayBench Profiles](docs/screenshots/01-profiles-light.png)

### 2. Master-Detail Benchmark Workbench & Oscilloscope Cache Diagnostics (Editorial Forest · English · USD FX)
![RelayBench Benchmark Workbench](docs/screenshots/02-bench-workbench-en-forest.png)

### 3. Side-by-Side Blind Arena & Personal Prompt Library (Obsidian Terminal · English)
![RelayBench Blind Arena](docs/screenshots/03-blind-arena-en-obsidian.png)

### 4. History KPI Band, Multi-Format Export & Persistent Audit Inspector (Claude × Braun Dark)
![RelayBench History Audit](docs/screenshots/04-history-audit-dark.png)

### 5. 5-Theme Gallery, Custom Appearance Engine, Workload Weights & Multi-Currency FX (Nordic Slate)
![RelayBench Settings & Themes](docs/screenshots/05-settings-themes-nordic.png)

---

## Core Capabilities

| Module | What It Tests & Delivers |
|---|---|
| **01 · Stations & Models** | Clean 5-column scannable table with hover-reveal row actions; **⚡ Ping All** concurrent health check & **1-click Quick Ping**; **Official Pricing × Relay Multiplier** auto-fill (`USD / RMB FX / 1:1`); **Auto-Detect Local Configs** (`~/.claude/settings.json`, `~/.codex/config.toml`, `.env`); **1-click Export Config Snippet** (`Claude Code` / `Codex` / `.env`, masked by default); **11 provider & local no-key templates**; tags, Custom Headers JSON, DPAPI encryption, and sanitized JSON import/export. |
| **02 · Benchmark Workbench** | Guided `1 → 2 → 3` flow with pre-run token & multi-currency cost estimator; **multi-sample median speed test (1–5 samples)** & **bilingual EN/ZH test prompts**; **parallel multi-station execution**; 3–7 turn sticky prompt-cache decay curve + **real effective cost per 100M tokens**; nested Tool Calling, concurrency, anti-spoofing audit, `16K–128K` needle-in-a-haystack, 2-turn agentic loop; permanent **Oscilloscope Inspector** (`↑ / ↓` stepping); **2x HiDPI Editorial Scorecard PNG** export. |
| **03 · Blind A/B Arena** | 4 native **bilingual (EN/ZH)** high-signal engineering prompts + **personal saved prompt library**; blind mask randomly swaps A/B and hides provider names until vote; auto speed-delta badges; winner highlight sweep; safe Markdown & code-block rendering; tie support and cumulative win-rate archive. |
| **04 · History, Trend & Diff** | Portable local SQLite database (`data/relaybench.db`); animated KPI readout band with Cache Anomaly counter; **Station Time-Series Trend SVG** (Score & Sticky Cache% across daytime vs. peak hours); **Side-by-Side A/B Run Diff**; `↑ / ↓` keyboard stepping & multi-currency FX (`RMB / USD / EUR / JPY`); **2x Scorecard PNG** + **Markdown / CSV / JSON** exports. |
| **05 · Themes, Watch & CLI** | **3 clean tabs** (`Appearance & Themes` / `Scoring & FX` / `Data & Runtime`); **`Ctrl+K` Command Palette**; **5 curated themes** + **Custom Theme Engine**; instant **`EN / 简体中文`** switching; **Dual-Track Scheduled Watch** (built-in background interval watcher + 1-click Windows `schtasks` / Linux `cron` command generator) & **Headless CLI Mode** (`python app.py --bench --tag prod --parallel --json out.json`). |

### Scoring & Effective Cost Methodology

- **Customizable 100-Point Score Breakdown** (default Coding Agent preset): Streaming Throughput `20` · Sticky Cache `25` (`≥ 80% PASS`, `35–79% FLAKY`, `< 35% NO_CACHE`) · Tool Calling `15` · Concurrency `15` · Anti-Spoofing & Logic `15` · Long-Context Recall `10`. Customize all 6 weights anytime in **05 · Themes & Personalization**.
- **Effective Cost per 100M Tokens**: Default Coding Agent traffic mix (`2M` fresh input + `2M` output + `8M` cache write + `88M` reusable prefix context) — customizable per workload (`General Chat`, `Long-Context RAG`, `High-Throughput Batch`, or custom ratios) and unified into `RMB / USD / EUR / JPY` using editable FX rates.

---

## Quick Start

### Option A: Download Prebuilt Binaries (Windows / macOS / Linux)

Go to [**Releases**](https://github.com/wlkaqw/RelayBench/releases/latest) and download the package for your OS:

- **Windows (x64)**: `RelayBench-windows-x64.exe` (double-click to run; uses built-in Edge WebView2)
- **macOS (Apple Silicon / Intel)**: `RelayBench-macos-arm64.zip` or `RelayBench-macos-x64.zip` (unzip `RelayBench.app`; on first unsigned launch run `xattr -cr RelayBench.app` or right-click → Open)
- **Linux (x64)**: `RelayBench-linux-x64.tar.gz` (extract and run `./relaybench`; auto-falls back to `--web` browser mode on headless servers)

API keys are encrypted locally using **Windows DPAPI**, **macOS Keychain + AES/Fernet**, or **Linux `0600` Vault Key + AES/Fernet**.

### Option B: One-Line Install via `pip` / `pipx` / `uvx` (Python 3.10+)

```bash
# Install globally as a CLI/Desktop command
pipx install git+https://github.com/wlkaqw/RelayBench.git
relaybench            # Native desktop app (auto-falls back to --web on headless Linux)
relaybench --web      # Browser Web UI on http://127.0.0.1:8765
relaybench --bench --tag prod --parallel --json report.json
```

### Option C: Run from Source

Requires **Python 3.10+**:

```bash
git clone https://github.com/wlkaqw/RelayBench.git
cd RelayBench
pip install -r requirements.txt

# Launch native desktop app (Windows WebView2 / macOS Cocoa / Linux GTK)
python app.py

# Or launch Cross-Platform Browser Web Mode (works on macOS / Linux / SSH / any browser)
python app.py --web --port 8765

# Or run Headless CLI Benchmark (CI / cron / Windows Task Scheduler)
python app.py --bench --tag prod --preset standard --parallel --json report.json --md report.md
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

- `Ctrl + 1..5` — Switch between the 5 main views (`Profiles / Bench / Blind / History / Settings`)
- `Ctrl + Enter` — Submit active drawer form or trigger Blind Arena comparison
- `Esc` — Close slide-over editor drawer or diagnostic detail panel

## License

[MIT](./LICENSE) © 2026 [wlkaqw](https://github.com/wlkaqw)
