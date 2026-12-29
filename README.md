<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/hero-light.png" />
  <img alt="RelayBench — Local LLM API Relay Benchmark & Anti-Spoofing Audit Instrument" src="docs/hero-light.png" width="100%" />
</picture>

<p align="center">
  <strong>English</strong> · <a href="./README_CN.md">简体中文</a> &nbsp;|&nbsp;
  <a href="https://github.com/wlkaqw/RelayBench/releases"><img alt="Release" src="https://img.shields.io/github/v/release/wlkaqw/RelayBench?style=flat-square&color=c94a22" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-166534?style=flat-square" /></a>
  <a href="#quick-start"><img alt="Platform: Windows 10/11" src="https://img.shields.io/badge/Platform-Windows%2010%2F11-141413?style=flat-square" /></a>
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
| **01 · Stations & Models** | Four native protocols (`OpenAI Chat`, `OpenAI Responses`, `Anthropic Messages`, `Gemini Native`); **11 one-click provider & local templates** (`OpenAI`, `Anthropic`, `Gemini`, `OpenRouter`, `DeepSeek`, `SiliconFlow`, `Groq`, `Together`, `Ollama`, `LM Studio`, `vLLM`); **local no-key endpoint support**; station **tags & tag filtering**; per-station **Custom Headers JSON & timeout overrides**; one-click `/v1/models` fetch; Windows DPAPI key encryption; **sanitized JSON batch import/export**. |
| **02 · Benchmark Workbench** | Pre-run token & multi-currency cost estimator with high-spend guard; tag-based quick selection; streaming TTFB & throughput (`t/s`); 3–7 turn sticky prompt-cache decay curve + **real effective cost per 100M tokens**; nested Tool Calling & concurrent stress test; anti-spoofing audit; tiered needle-in-a-haystack (`16K / 32K / 64K / 128K`); 2-turn agentic tool loop; permanent right-hand **Oscilloscope Inspector** (`Oscilloscope / Live Log / Raw JSON`); live safe abort. |
| **03 · Blind A/B Arena** | 4 native **bilingual (EN/ZH)** high-signal engineering prompts + **personal saved prompt library**; blind mask randomly swaps A/B and hides provider names until vote; auto speed-delta badges; safe Markdown & code-block rendering; tie support and cumulative win-rate archive. |
| **04 · History & Audit Ledger** | Portable local SQLite database (`data/relaybench.db`); top KPI readout band with Cache Anomaly counter; filter by station **or** model name; keyboard-accessible column sorting with customizable **multi-currency FX (`RMB / USD / EUR / JPY`)**; permanent Audit Inspector; **multi-format export (`Markdown / CSV for Excel / JSON`)**. |
| **05 · Themes & Personalization** | **5 curated editorial/instrument themes** (`Claude × Braun`, `Editorial Forest`, `Obsidian Terminal`, `Bauhaus Vermilion`, `Nordic Slate`) with Light/Dark/Auto modes + **Custom Theme Engine** (custom accent with auto-contrast ink, corner radius, density, font size, monospace stack, Theme JSON import/export); instant **`EN / 简体中文`** switching; **4 workload presets** (`Coding Agent`, `General Chat`, `Long-Context RAG`, `High-Throughput Batch`) + custom 6-dimension weights & 100M-token traffic mix. |

### Scoring & Effective Cost Methodology

- **Customizable 100-Point Score Breakdown** (default Coding Agent preset): Streaming Throughput `20` · Sticky Cache `25` (`≥ 80% PASS`, `35–79% FLAKY`, `< 35% NO_CACHE`) · Tool Calling `15` · Concurrency `15` · Anti-Spoofing & Logic `15` · Long-Context Recall `10`. Customize all 6 weights anytime in **05 · Themes & Personalization**.
- **Effective Cost per 100M Tokens**: Default Coding Agent traffic mix (`2M` fresh input + `2M` output + `8M` cache write + `88M` reusable prefix context) — customizable per workload (`General Chat`, `Long-Context RAG`, `High-Throughput Batch`, or custom ratios) and unified into `RMB / USD / EUR / JPY` using editable FX rates.

---

## Quick Start

### Option A: Download Standalone Windows `.exe` (Recommended)

1. Go to [**Releases**](https://github.com/wlkaqw/RelayBench/releases/latest) and download `RelayBench.exe`.
2. Double-click `RelayBench.exe` on Windows 10/11 (uses built-in Microsoft Edge WebView2; no Python required).
3. Data is stored portably alongside the executable in `data/relaybench.db` (falls back to OS user data directory if read-only).

### Option B: Run from Source (Windows / macOS / Linux)

Requires **Python 3.10+**:

```bash
git clone https://github.com/wlkaqw/RelayBench.git
cd RelayBench
pip install -r requirements.txt

# Launch native desktop app (Windows WebView2 / macOS Cocoa / Linux GTK)
python app.py

# Or launch Cross-Platform Browser Web Mode (works on macOS / Linux / SSH / any browser)
python app.py --web --port 8765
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
