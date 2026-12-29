<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/hero-light.png" />
  <img alt="RelayBench — 本地大模型 API 中转站体检与防偷换审计仪" src="docs/hero-light.png" width="100%" />
</picture>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong> &nbsp;|&nbsp;
  <a href="https://github.com/wlkaqw/RelayBench/releases"><img alt="Release" src="https://img.shields.io/github/v/release/wlkaqw/RelayBench?style=flat-square&color=c94a22" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-166534?style=flat-square" /></a>
  <a href="#快速开始"><img alt="Platform: Windows | macOS | Linux" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-141413?style=flat-square" /></a>
</p>

---

## 为什么做 RelayBench？

在日常使用 Claude Code、Codex、Cursor 等高上下文编码工具时，只看中转站的「标价倍率」极易踩坑：

- **号池乱切导致掉缓存**：标榜缓存 1 折，但多轮请求被路由到不同上游账号，缓存命中率剧烈波动，实际账单反而贵出 2–5 倍。
- **暗中降智与协议伪装**：返回模型名写着旗舰型号，实际剥离推理链、截断长上下文，或在嵌套 Tool Calling 上频繁出错。
- **在线测速不安全、脚本难复盘**：把真实 API Key 贴到网页测速站风险高，临时脚本又不便横向对比白天与晚高峰的稳定性。

**RelayBench** 100% 本机运行，支持 **Windows / macOS / Linux** 原生桌面端与 **`python app.py --web` 浏览器 Web 模式**（便携 SQLite + Windows DPAPI 密钥加密），内置 **11 个云端与本地免 Key 模板**（OpenAI / Anthropic / Gemini / OpenRouter / DeepSeek / 硅基流动 / Groq / Together / Ollama / LM Studio / vLLM）、**5 套编辑风主题 + 自定义外观引擎**、**简体中文 / English 实时无缝切换**，以及完全可定制的工作负载评分权重与多币种汇率系统。

---

## 界面预览

### 1. 站点与模型库 — 标签分组、本地免 Key 端点与脱敏 JSON 导入导出（暖纸陶土主题）
![站点与模型库](docs/screenshots/01-profiles-light.png)

### 2. 全面体检台：主从联动矩阵与常驻示波诊断（审计图录暗松石 · 英文界面 · USD 统一折算）
![全面体检台](docs/screenshots/02-bench-workbench-en-forest.png)

### 3. 左右分屏盲测竞技场与个人自建题库（彭博深曜石终端 · 英文界面）
![左右分屏盲测](docs/screenshots/03-blind-arena-en-obsidian.png)

### 4. 历史 KPI 读数带、多格式导出与常驻审计裁定面板（暖纸陶土深炭夜间）
![历史与报表](docs/screenshots/04-history-audit-dark.png)

### 5. 5 主题画廊、自定义外观引擎、工作负载权重与多币种汇率（北欧冷石普鲁士蓝）
![主题与个性化设置](docs/screenshots/05-settings-themes-nordic.png)

---

## 核心功能

| 模块 | 能力说明 |
|---|---|
| **01 · 站点与模型库** | 极简 5 列高可读表与悬停浮现操作；**⚡ 全站并发探活（Ping All）**与单站快测；**官方参考价 × 中转站倍率一键填价**（USD / 汇率 RMB / 1:1）；**本机配置只读探测导入**（`~/.claude/settings.json` / `~/.codex/config.toml` / `.env`）；**一键复制客户端配置片段**（Claude Code / Codex / `.env`，默认脱敏占位）；11 个厂商/本地免 Key 模板、DPAPI 加密与脱敏 JSON 导入导出。 |
| **02 · 全面体检台** | 清晰 `1 → 2 → 3` 引导流与跑前成本估算；**多样本中位数测速（1–5 次防抖动）**与**双语测试题**；**多站并行体检**；3–7 轮粘滞缓存衰减曲线与**每亿 Token 实测成本**；嵌套 Tool、并发压测、防偷换审计、`16K–128K` 捞针、Agentic 闭环；右侧常驻示波诊断（支持 `↑ / ↓` 切行）；支持一键生成 **2x 高清去 AI 味战报图 PNG**。 |
| **03 · 左右分屏盲测** | 内置 4 道**中英双语**高区分度架构/并发/SQL 工程题 + **个人自建题库增删保存**；盲测遮罩随机打乱左右并隐藏站名，投票后自动揭晓并触发胜出扫光；自动展示速度差徽章、安全 Markdown/代码块渲染、平局投票与历次胜率档案。 |
| **04 · 历史、趋势与 Diff** | 便携式 SQLite 本地档案（`data/relaybench.db`）；动态计数 KPI 读数带（含掉缓存异常计数）；**单站历史趋势 SVG 折线图**（白天 vs 晚高峰一眼看穿）；**双记录 A/B Diff 对比面板**；`↑ / ↓` 方向键切行与多币种汇率折算；支持 **2x 战报图 PNG** 与 **Markdown / CSV / JSON** 导出。 |
| **05 · 主题、巡检与 CLI** | **3 页签清爽分栏**（`外观与主题` / `评分与汇率` / `数据与运行`）；**`Ctrl+K` 全局命令面板**；**5 套编辑/仪器主题 + 自定义主题引擎**；顶栏一键 **`中 / EN`** 秒切；**双轨定时巡检**（应用内后台定时跑 + 一键复制 Windows `schtasks` / Linux `cron` 命令）与 **无头 CLI 模式**（`python app.py --bench --tag prod --parallel --json report.json`）。 |

### 评分权重与实测成本折算口径

- **可定制 100 分综合评分**（默认编码 Agent 场景）：流式吞吐 `20` · 粘滞缓存 `25`（≥ 80% `PASS` / 35–79% `FLAKY` / < 35% `NO_CACHE`） · Tool `15` · 并发 `15` · 防偷换与逻辑 `15` · 长上下文 `10`。可在 **05 · 主题与个性化设置** 中一键切换场景或自由改权重。
- **每亿 Token 实测折算成本**：默认编码 Agent 流量构成（新输入 `2M` + 输出 `2M` + 缓存写 `8M` + 可复用上下文 `88M`），支持按日常对话/长文 RAG/高并发批处理自由调整配比，并按自定义汇率统一折算为 `RMB / USD / EUR / JPY`。

---

## 快速开始

### 方式一：直接下载各平台预编译包（Windows / macOS / Linux）

前往 [**Releases**](https://github.com/wlkaqw/RelayBench/releases/latest) 下载对应平台安装包：

- **Windows (x64)**：`RelayBench-windows-x64.exe`（双击即用，复用系统自带 Edge WebView2）
- **macOS (Apple Silicon / Intel)**：`RelayBench-macos-arm64.zip` 或 `RelayBench-macos-x64.zip`（解压 `RelayBench.app`，首次打开若提示未签名可执行 `xattr -cr RelayBench.app` 或右键「打开」）
- **Linux (x64)**：`RelayBench-linux-x64.tar.gz`（解压运行 `./relaybench`，无桌面环境时自动优雅降级为 `--web` 浏览器模式）

本地密钥按平台真加密：**Windows 原生 DPAPI** / **macOS 系统 Keychain + AES(Fernet)** / **Linux `0600` 私有密钥 + AES(Fernet)**。

### 方式二：`pip` / `pipx` 一条命令安装（Python 3.10+）

```bash
pipx install git+https://github.com/wlkaqw/RelayBench.git
relaybench            # 原生桌面端（无头 Linux 自动回退浏览器模式）
relaybench --web      # 浏览器 Web 模式 (http://127.0.0.1:8765)
relaybench --bench --tag prod --parallel --json report.json
```

### 方式三：跨平台源码运行

需要 **Python 3.10+**：

```bash
git clone https://github.com/wlkaqw/RelayBench.git
cd RelayBench
pip install -r requirements.txt

# 启动原生桌面端（Windows WebView2 / macOS Cocoa / Linux GTK）
python app.py

# 或启动跨平台浏览器 Web 模式（支持 macOS / Linux / SSH 远程浏览器访问）
python app.py --web --port 8765

# 或无头 CLI 体检模式（可直接接入脚本 / 定时任务 / CI）
python app.py --bench --tag prod --preset standard --parallel --json report.json --md report.md
```

### 自行重新打包单文件 `.exe`

```powershell
pip install pyinstaller
.\build.ps1
# 输出产物：dist\RelayBench.exe
```

---

## 安全与隐私设计

- **纯本地、零遥测**：除向你主动配置的 API 地址发起测试请求外，不连接任何第三方统计或云端服务。
- **DPAPI 密钥保护**：所有 API Key 入库前均通过 Windows `CryptProtectData` 绑定当前系统用户加密。
- **默认隔离敏感数据**：`.gitignore` 已彻底排除 `data/`、`*.db`、`dist/` 与构建产物，防止误提交个人密钥库。

---

## 快捷键

- `Ctrl + 1..5` — 切换 5 个主视图（站点 / 体检 / 盲测 / 历史 / 设置）
- `Ctrl + Enter` — 保存抽屉表单或发起左右盲测
- `Esc` — 关闭侧滑编辑抽屉或诊断明细面板

## 开源协议

[MIT](./LICENSE) © 2026 [wlkaqw](https://github.com/wlkaqw)
