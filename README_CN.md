<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/hero-light.png" />
  <img alt="RelayBench — 本地大模型 API 中转站体检与防偷换审计仪" src="docs/hero-light.png" width="100%" />
</picture>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong> &nbsp;|&nbsp;
  <a href="https://github.com/wlkaqw/RelayBench/releases"><img alt="Release" src="https://img.shields.io/github/v/release/wlkaqw/RelayBench?style=flat-square&color=c94a22" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-166534?style=flat-square" /></a>
  <a href="#快速开始"><img alt="Platform: Windows 10/11" src="https://img.shields.io/badge/Platform-Windows%2010%2F11-141413?style=flat-square" /></a>
</p>

---

## 为什么做 RelayBench？

在日常使用 Claude Code、Codex、Cursor 等高上下文编码工具时，只看中转站的「标价倍率」极易踩坑：

- **号池乱切导致掉缓存**：标榜缓存 1 折，但多轮请求被路由到不同上游账号，缓存命中率剧烈波动，实际账单反而贵出 2–5 倍。
- **暗中降智与协议伪装**：返回模型名写着旗舰型号，实际剥离推理链、截断长上下文，或在嵌套 Tool Calling 上频繁出错。
- **在线测速不安全、脚本难复盘**：把真实 API Key 贴到网页测速站风险高，临时脚本又不便横向对比白天与晚高峰的稳定性。

**RelayBench** 完全在 Windows 本地运行（Edge WebView2 + SQLite），所有 API Key 经 **Windows DPAPI** 本机加密落盘，自动测出多轮粘滞缓存衰减曲线与**计入掉缓存溢价后的每亿 Token 实测成本**，并内置左右分屏盲测竞技场。

---

## 界面预览

### 1. 站点与模型库（暖纸白主题 · 56px 包豪斯编号轨）
![站点与模型库](docs/screenshots/01-profiles-light.png)

### 2. 全面体检台：主从联动矩阵与常驻示波诊断面板
![全面体检台](docs/screenshots/02-bench-workbench-light.png)

### 3. 左右分屏盲测竞技场（深炭夜间主题）
![左右分屏盲测](docs/screenshots/03-blind-arena-dark.png)

### 4. 历史 KPI 读数带与常驻审计裁定面板
![历史与报表](docs/screenshots/04-history-audit-dark.png)

---

## 核心功能

| 模块 | 能力说明 |
|---|---|
| **01 · 站点与模型库** | 原生支持四协议（`OpenAI Chat`、`OpenAI Responses`、`Anthropic Messages`、`Gemini 原生`）；一键拉取 `/v1/models` 下拉选模型；Windows DPAPI 加密存 Key（界面仅显示尾号）；草稿态一键克隆同站多模型；顶部秒切「系统代理 / 强制直连 / 自定义代理」。 |
| **02 · 全面体检台** | 跑前实时估算 Token 与费用（高耗/含占位站二段门禁）；流式 TTFB 与吞吐 (`t/s`)；3–7 轮粘滞缓存衰减曲线与**实测每亿 Token 折算成本**；嵌套 Tool Calling 与并发压测；防偷换审计（协议/ID 校验、推理链完整性、严格 JSON、System Prompt 遵循度、代码逻辑陷阱）；阶梯长文捞针（`16K / 32K / 64K / 128K`）；Agentic 2 轮工具闭环；支持运行中安全中止。 |
| **03 · 左右分屏盲测** | 内置 4 道高区分度架构/并发/SQL 工程题 + 自定义题目；盲测遮罩随机打乱左右并隐藏站名，投票后自动揭晓；自动展示速度差徽章、安全 Markdown/代码块渲染、平局投票与历次胜率档案。 |
| **04 · 历史与报表** | 便携式 SQLite 本地档案（`data/relaybench.db`）；顶部 4 格 KPI 摘要带；支持按站点名或模型名检索；表头支持键盘/鼠标多维度排序（每亿成本自动按 `USD × 7.2` 统一折算人民币比较）；结构化诊断面板 + 原始 JSON 折叠查看；一键导出 Markdown 对比报告。 |

### 评分权重与实测成本折算口径

- **100 分综合评分**：流式吞吐 `20` 分（≥ 35 t/s 满分） · 粘滞缓存 `25` 分（均值 ≥ 80% `PASS` / 35–79% `FLAKY` / < 35% `NO_CACHE`） · Tool Calling `15` 分 · 并发稳定性 `15` 分 · 防偷换与逻辑陷阱 `15` 分 · 长上下文召回 `10` 分。
- **每亿 Token 实测折算成本**：按典型编码 Agent 流量结构（新输入 `2M` + 输出 `2M` + 缓存写 `8M` + 可复用上下文 `88M`）建模，将实测掉缓存比例回落按全价输入计费，直观揭露「低标价、高掉缓存」的隐性成本。

---

## 快速开始

### 方式一：直接下载独立 `.exe`（推荐）

1. 前往 [**Releases**](https://github.com/wlkaqw/RelayBench/releases/latest) 下载 `RelayBench.exe`。
2. 在 Windows 10/11 直接双击运行（复用系统自带 Microsoft Edge WebView2，免装 Python）。
3. 数据默认便携保存在程序同级 `data/relaybench.db`（目录只读时自动回退至 `%APPDATA%\RelayBench\relaybench.db`）。

### 方式二：源码运行

需要 Windows **Python 3.10+**：

```powershell
git clone https://github.com/wlkaqw/RelayBench.git
cd RelayBench
pip install -r requirements.txt

# 启动桌面端
python app.py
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

- `Ctrl + 1..4` — 切换 4 个主视图
- `Ctrl + Enter` — 保存抽屉表单或发起左右盲测
- `Esc` — 关闭侧滑编辑抽屉或诊断明细面板

## 开源协议

[MIT](./LICENSE) © 2026 [wlkaqw](https://github.com/wlkaqw)
