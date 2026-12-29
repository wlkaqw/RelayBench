/* RelayBench 5-Theme Editorial Gallery + Custom Theme Engine + Provider & Workload Presets */

window.RB_THEMES = {
  "claude-braun": {
    id: "claude-braun",
    name: { "zh-CN": "暖纸陶土 · Claude × Braun", "en": "Claude Paper × Braun" },
    desc: { "zh-CN": "默认主力：暖纸白/深炭双主题 + 56px 极黑轨道 + 陶土朱橙", "en": "Default: Warm paper & espresso charcoal + terracotta signal" },
    swatches: ["#F5F3EE", "#141413", "#C94A22"],
    defaultDarkOnAuto: false,
    light: {
      "--bg": "#F5F3EE", "--surface": "#FCFBF8", "--surface-subtle": "#ECE8DF",
      "--hover-tint": "rgba(20, 20, 19, 0.045)", "--row-active": "#F9EAE2",
      "--rail-bg": "#141413", "--rail-ink": "#A9A49B", "--rail-ink-strong": "#F5F3EE", "--rail-border": "#262522",
      "--band-bg": "#141413", "--band-ink": "#F5F3EE", "--band-muted": "#B7B2A8", "--band-line": "#2E2C28",
      "--band-ctrl-bg": "#22211E", "--band-ctrl-border": "#3A3833",
      "--ink": "#141413", "--ink-muted": "#5C5850", "--ink-rule": "#141413",
      "--accent": "#C94A22", "--accent-hover": "#A83B18", "--accent-ink": "#FFFFFF", "--accent-soft": "#FAEAE3", "--accent-border": "#C94A22",
      "--line": "#DDD8CC", "--line-strong": "#B5AFA2", "--focus-ring": "#C94A22",
      "--pass": "#166534", "--pass-bg": "#E7F4EC", "--warn": "#9A4D10", "--warn-bg": "#FDF1E2", "--fail": "#B42318", "--fail-bg": "#FCE9E7", "--mute-bg": "#E8E4DA",
      "--terminal-bg": "#141413", "--terminal-ink": "#ECEAE2", "--grid-rule": "rgba(20, 20, 19, 0.045)",
    },
    dark: {
      "--bg": "#141413", "--surface": "#1C1B19", "--surface-subtle": "#242320",
      "--hover-tint": "rgba(243, 241, 234, 0.055)", "--row-active": "rgba(226, 109, 71, 0.14)",
      "--rail-bg": "#0D0D0C", "--rail-ink": "#8E8A81", "--rail-ink-strong": "#F3F1EA", "--rail-border": "#242320",
      "--band-bg": "#1E1D1A", "--band-ink": "#F3F1EA", "--band-muted": "#B4AFA5", "--band-line": "#32302B",
      "--band-ctrl-bg": "#292824", "--band-ctrl-border": "#44423C",
      "--ink": "#F3F1EA", "--ink-muted": "#ACA89F", "--ink-rule": "#4A4842",
      "--accent": "#E26D47", "--accent-hover": "#EC815E", "--accent-ink": "#141413", "--accent-soft": "rgba(226, 109, 71, 0.16)", "--accent-border": "rgba(226, 109, 71, 0.55)",
      "--line": "#2F2D29", "--line-strong": "#4A4842", "--focus-ring": "#E26D47",
      "--pass": "#5CD692", "--pass-bg": "#122E1E", "--warn": "#F0B35B", "--warn-bg": "#32230C", "--fail": "#F88D86", "--fail-bg": "#381717", "--mute-bg": "#2A2925",
      "--terminal-bg": "#0D0D0C", "--terminal-ink": "#EAE7DF", "--grid-rule": "rgba(243, 241, 234, 0.04)",
    },
  },

  "editorial-forest": {
    id: "editorial-forest",
    name: { "zh-CN": "审计图录暗松石 · Editorial Forest", "en": "Editorial Forest Ledger" },
    desc: { "zh-CN": "象牙书纸 + 暗松石绿实底峰值 + 铁锈红警示，书刊级安静阅读感", "en": "Ivory book paper + deep pine invert peak + rust alerts" },
    swatches: ["#FBF9F4", "#1B4332", "#9B2226"],
    defaultDarkOnAuto: false,
    light: {
      "--bg": "#FBF9F4", "--surface": "#FFFFFF", "--surface-subtle": "#F1EFE7",
      "--hover-tint": "rgba(27, 67, 50, 0.05)", "--row-active": "#EAF3EE",
      "--rail-bg": "#111A16", "--rail-ink": "#9AB8A9", "--rail-ink-strong": "#F3F7F4", "--rail-border": "#1F3028",
      "--band-bg": "#131C18", "--band-ink": "#F3F7F4", "--band-muted": "#B7D7C6", "--band-line": "#273A31",
      "--band-ctrl-bg": "#1E2D26", "--band-ctrl-border": "#334C40",
      "--ink": "#121512", "--ink-muted": "#575B54", "--ink-rule": "#1B4332",
      "--accent": "#1E6B4B", "--accent-hover": "#165239", "--accent-ink": "#FFFFFF", "--accent-soft": "#E5F2EB", "--accent-border": "#1E6B4B",
      "--line": "#DFDDD2", "--line-strong": "#B6B3A4", "--focus-ring": "#1B4332",
      "--pass": "#166534", "--pass-bg": "#E7F4EC", "--warn": "#9A4D10", "--warn-bg": "#FDF1E2", "--fail": "#9B2226", "--fail-bg": "#FBEAEA", "--mute-bg": "#EBE8DE",
      "--terminal-bg": "#101E18", "--terminal-ink": "#E6EFEA", "--grid-rule": "rgba(27, 67, 50, 0.045)",
    },
    dark: {
      "--bg": "#101613", "--surface": "#161F1B", "--surface-subtle": "#1D2823",
      "--hover-tint": "rgba(183, 215, 198, 0.06)", "--row-active": "rgba(79, 178, 134, 0.14)",
      "--rail-bg": "#0B100E", "--rail-ink": "#7E9A8C", "--rail-ink-strong": "#EDF5F0", "--rail-border": "#1E2D26",
      "--band-bg": "#172920", "--band-ink": "#EDF5F0", "--band-muted": "#A3C4B3", "--band-line": "#264033",
      "--band-ctrl-bg": "#20362B", "--band-ctrl-border": "#335444",
      "--ink": "#EDF5F0", "--ink-muted": "#9AB1A4", "--ink-rule": "#385647",
      "--accent": "#4FB286", "--accent-hover": "#65C399", "--accent-ink": "#0B1410", "--accent-soft": "rgba(79, 178, 134, 0.16)", "--accent-border": "rgba(79, 178, 134, 0.5)",
      "--line": "#25342C", "--line-strong": "#3B5246", "--focus-ring": "#4FB286",
      "--pass": "#6EE7A0", "--pass-bg": "#123020", "--warn": "#F2BD68", "--warn-bg": "#33250C", "--fail": "#F88D86", "--fail-bg": "#3A1718", "--mute-bg": "#212E28",
      "--terminal-bg": "#0A0F0D", "--terminal-ink": "#E3EFE8", "--grid-rule": "rgba(183, 215, 198, 0.04)",
    },
  },

  "obsidian-terminal": {
    id: "obsidian-terminal",
    name: { "zh-CN": "彭博深曜石终端 · Obsidian Terminal", "en": "Obsidian Quant Terminal" },
    desc: { "zh-CN": "深曜石金融终端底 + 电光琥珀金信号 + 冷翠数据读数", "en": "Obsidian dark deck + amber telemetry + emerald pass readouts" },
    swatches: ["#0B0D0F", "#13161A", "#F59E0B"],
    defaultDarkOnAuto: true,
    light: {
      "--bg": "#EEF1F5", "--surface": "#FAFBFC", "--surface-subtle": "#E4E8EE",
      "--hover-tint": "rgba(15, 23, 42, 0.05)", "--row-active": "#FEF3D9",
      "--rail-bg": "#0B0D0F", "--rail-ink": "#8B93A1", "--rail-ink-strong": "#F3F5F8", "--rail-border": "#1F242D",
      "--band-bg": "#0E1217", "--band-ink": "#ECEEF2", "--band-muted": "#9BA3B0", "--band-line": "#232A35",
      "--band-ctrl-bg": "#1A2029", "--band-ctrl-border": "#303947",
      "--ink": "#0F141B", "--ink-muted": "#4E5868", "--ink-rule": "#0F141B",
      "--accent": "#B45309", "--accent-hover": "#92400E", "--accent-ink": "#FFFFFF", "--accent-soft": "#FEF3C7", "--accent-border": "#D97706",
      "--line": "#D2D8E2", "--line-strong": "#A4AEBE", "--focus-ring": "#B45309",
      "--pass": "#15803D", "--pass-bg": "#E6F6EC", "--warn": "#B45309", "--warn-bg": "#FEF3C7", "--fail": "#B91C1C", "--fail-bg": "#FEE2E2", "--mute-bg": "#E2E6EE",
      "--terminal-bg": "#0B0D0F", "--terminal-ink": "#E6EAF0", "--grid-rule": "rgba(15, 20, 27, 0.045)",
    },
    dark: {
      "--bg": "#0B0D0F", "--surface": "#13161A", "--surface-subtle": "#1A1F26",
      "--hover-tint": "rgba(236, 238, 242, 0.055)", "--row-active": "rgba(245, 158, 11, 0.14)",
      "--rail-bg": "#07090B", "--rail-ink": "#7E8796", "--rail-ink-strong": "#ECEEF2", "--rail-border": "#1D222B",
      "--band-bg": "#13171D", "--band-ink": "#ECEEF2", "--band-muted": "#99A2B0", "--band-line": "#252C37",
      "--band-ctrl-bg": "#1D232C", "--band-ctrl-border": "#333D4C",
      "--ink": "#ECEEF2", "--ink-muted": "#949DAC", "--ink-rule": "#384252",
      "--accent": "#F59E0B", "--accent-hover": "#FBBF24", "--accent-ink": "#0B0D0F", "--accent-soft": "rgba(245, 158, 11, 0.16)", "--accent-border": "rgba(245, 158, 11, 0.55)",
      "--line": "#232830", "--line-strong": "#3B4352", "--focus-ring": "#F59E0B",
      "--pass": "#22C55E", "--pass-bg": "#0E2A1A", "--warn": "#F59E0B", "--warn-bg": "#312208", "--fail": "#F87171", "--fail-bg": "#361518", "--mute-bg": "#20252E",
      "--terminal-bg": "#07090B", "--terminal-ink": "#E5E9F0", "--grid-rule": "rgba(255, 255, 255, 0.04)",
    },
  },

  "bauhaus-red": {
    id: "bauhaus-red",
    name: { "zh-CN": "包豪斯黑白朱红 · Bauhaus Vermilion", "en": "Bauhaus Mono Vermilion" },
    desc: { "zh-CN": "极纯黑白高反差构成 + 国际朱红峰值，海报级视觉冲击", "en": "Stark monochrome contrast + single vermilion signal peak" },
    swatches: ["#FFFFFF", "#111111", "#D92D20"],
    defaultDarkOnAuto: false,
    light: {
      "--bg": "#F7F7F5", "--surface": "#FFFFFF", "--surface-subtle": "#EFEFED",
      "--hover-tint": "rgba(17, 17, 17, 0.045)", "--row-active": "#FDECEB",
      "--rail-bg": "#111111", "--rail-ink": "#9A9A96", "--rail-ink-strong": "#FFFFFF", "--rail-border": "#262624",
      "--band-bg": "#111111", "--band-ink": "#FFFFFF", "--band-muted": "#B8B8B2", "--band-line": "#2D2D2B",
      "--band-ctrl-bg": "#222220", "--band-ctrl-border": "#3E3E3B",
      "--ink": "#111111", "--ink-muted": "#555552", "--ink-rule": "#111111",
      "--accent": "#D92D20", "--accent-hover": "#B42318", "--accent-ink": "#FFFFFF", "--accent-soft": "#FEE4E2", "--accent-border": "#D92D20",
      "--line": "#DCDBD6", "--line-strong": "#A8A7A2", "--focus-ring": "#D92D20",
      "--pass": "#15803D", "--pass-bg": "#E7F5EC", "--warn": "#B45309", "--warn-bg": "#FEF3C7", "--fail": "#D92D20", "--fail-bg": "#FEE4E2", "--mute-bg": "#EAEAЕ5".replace("Е", "E"),
      "--terminal-bg": "#111111", "--terminal-ink": "#F4F4F0", "--grid-rule": "rgba(17, 17, 17, 0.05)",
    },
    dark: {
      "--bg": "#111111", "--surface": "#181818", "--surface-subtle": "#222222",
      "--hover-tint": "rgba(255, 255, 255, 0.06)", "--row-active": "rgba(239, 68, 68, 0.16)",
      "--rail-bg": "#080808", "--rail-ink": "#8E8E8A", "--rail-ink-strong": "#FFFFFF", "--rail-border": "#242424",
      "--band-bg": "#1B1B1B", "--band-ink": "#FFFFFF", "--band-muted": "#B2B2AC", "--band-line": "#323230",
      "--band-ctrl-bg": "#282826", "--band-ctrl-border": "#444440",
      "--ink": "#FAFAFA", "--ink-muted": "#A8A8A3", "--ink-rule": "#52524E",
      "--accent": "#EF4444", "--accent-hover": "#F87171", "--accent-ink": "#FFFFFF", "--accent-soft": "rgba(239, 68, 68, 0.18)", "--accent-border": "rgba(239, 68, 68, 0.55)",
      "--line": "#2D2D2B", "--line-strong": "#4B4B47", "--focus-ring": "#EF4444",
      "--pass": "#4ADE80", "--pass-bg": "#102C1B", "--warn": "#FBBF24", "--warn-bg": "#32240A", "--fail": "#FCA5A5", "--fail-bg": "#3B1516", "--mute-bg": "#282826",
      "--terminal-bg": "#080808", "--terminal-ink": "#F2F2EE", "--grid-rule": "rgba(255, 255, 255, 0.045)",
    },
  },

  "nordic-slate": {
    id: "nordic-slate",
    name: { "zh-CN": "北欧冷石普鲁士蓝 · Nordic Slate", "en": "Nordic Prussian Slate" },
    desc: { "zh-CN": "冷静雪灰纸面 + 深海石板轨 + 普鲁士蓝工程主色", "en": "Cool architectural slate + deep marine rail + Prussian blue" },
    swatches: ["#F2F4F7", "#162032", "#1D4ED8"],
    defaultDarkOnAuto: false,
    light: {
      "--bg": "#F2F4F7", "--surface": "#FFFFFF", "--surface-subtle": "#E7ECF2",
      "--hover-tint": "rgba(22, 32, 50, 0.045)", "--row-active": "#E8F0FE",
      "--rail-bg": "#131C2E", "--rail-ink": "#94A3B8", "--rail-ink-strong": "#F8FAFC", "--rail-border": "#22304A",
      "--band-bg": "#162032", "--band-ink": "#F8FAFC", "--band-muted": "#A8B8CE", "--band-line": "#273752",
      "--band-ctrl-bg": "#202F47", "--band-ctrl-border": "#364B6E",
      "--ink": "#0F172A", "--ink-muted": "#475569", "--ink-rule": "#162032",
      "--accent": "#1D4ED8", "--accent-hover": "#1E40AF", "--accent-ink": "#FFFFFF", "--accent-soft": "#DBEAFE", "--accent-border": "#2563EB",
      "--line": "#D5DCE6", "--line-strong": "#A4B1C4", "--focus-ring": "#1D4ED8",
      "--pass": "#15803D", "--pass-bg": "#E6F5EC", "--warn": "#B45309", "--warn-bg": "#FEF3C7", "--fail": "#B91C1C", "--fail-bg": "#FEE2E2", "--mute-bg": "#E2E8F0",
      "--terminal-bg": "#0F172A", "--terminal-ink": "#E2E8F0", "--grid-rule": "rgba(22, 32, 50, 0.045)",
    },
    dark: {
      "--bg": "#10151F", "--surface": "#161D2B", "--surface-subtle": "#1E2738",
      "--hover-tint": "rgba(241, 245, 249, 0.055)", "--row-active": "rgba(96, 165, 250, 0.15)",
      "--rail-bg": "#0B0F17", "--rail-ink": "#7E8FA6", "--rail-ink-strong": "#F1F5F9", "--rail-border": "#1D2638",
      "--band-bg": "#172030", "--band-ink": "#F1F5F9", "--band-muted": "#9FB0C7", "--band-line": "#28354C",
      "--band-ctrl-bg": "#212D42", "--band-ctrl-border": "#364766",
      "--ink": "#F1F5F9", "--ink-muted": "#94A3B8", "--ink-rule": "#3B4D6B",
      "--accent": "#60A5FA", "--accent-hover": "#93C5FD", "--accent-ink": "#0B1120", "--accent-soft": "rgba(96, 165, 250, 0.16)", "--accent-border": "rgba(96, 165, 250, 0.5)",
      "--line": "#253147", "--line-strong": "#3B4C6B", "--focus-ring": "#60A5FA",
      "--pass": "#4ADE80", "--pass-bg": "#102B1D", "--warn": "#FBBF24", "--warn-bg": "#30230A", "--fail": "#FCA5A5", "--fail-bg": "#38161A", "--mute-bg": "#222C3E",
      "--terminal-bg": "#090D14", "--terminal-ink": "#E2E8F0", "--grid-rule": "rgba(241, 245, 249, 0.04)",
    },
  },
};

window.RB_PROVIDER_PRESETS = [
  { id: "openai", label: "OpenAI Official", protocol: "openai_responses", base_url: "https://api.openai.com", model: "gpt-4o", currency: "USD", allow_empty_key: false, price_in: 2.5, price_out: 10, price_cache_read: 1.25, tags: "Official, OpenAI", custom_headers: {} },
  { id: "anthropic", label: "Anthropic Official", protocol: "anthropic", base_url: "https://api.anthropic.com", model: "claude-sonnet-4-20250514", currency: "USD", allow_empty_key: false, price_in: 3.0, price_out: 15, price_cache_read: 0.3, price_cache_write: 3.75, tags: "Official, Claude", custom_headers: {} },
  { id: "gemini", label: "Google Gemini API", protocol: "gemini", base_url: "https://generativelanguage.googleapis.com", model: "gemini-2.5-pro", currency: "USD", allow_empty_key: false, price_in: 1.25, price_out: 10, price_cache_read: 0.31, tags: "Official, Gemini", custom_headers: {} },
  { id: "openrouter", label: "OpenRouter (Multi-Model)", protocol: "openai_chat", base_url: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4", currency: "USD", allow_empty_key: false, price_in: 3.0, price_out: 15, price_cache_read: 0.3, tags: "Gateway, OpenRouter", custom_headers: { "HTTP-Referer": "https://github.com/wlkaqw/RelayBench", "X-Title": "RelayBench" } },
  { id: "deepseek", label: "DeepSeek Official", protocol: "openai_chat", base_url: "https://api.deepseek.com", model: "deepseek-chat", currency: "RMB", allow_empty_key: false, price_in: 2.0, price_out: 8.0, price_cache_read: 0.5, tags: "Official, DeepSeek", custom_headers: {} },
  { id: "siliconflow", label: "SiliconFlow (硅基流动)", protocol: "openai_chat", base_url: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V3", currency: "RMB", allow_empty_key: false, price_in: 2.0, price_out: 8.0, price_cache_read: 0.5, tags: "Gateway, CN", custom_headers: {} },
  { id: "groq", label: "Groq Cloud (Ultra Fast)", protocol: "openai_chat", base_url: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", currency: "USD", allow_empty_key: false, price_in: 0.59, price_out: 0.79, price_cache_read: 0.59, tags: "Fast, Groq", custom_headers: {} },
  { id: "together", label: "Together AI", protocol: "openai_chat", base_url: "https://api.together.xyz/v1", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo", currency: "USD", allow_empty_key: false, price_in: 0.88, price_out: 0.88, price_cache_read: 0.88, tags: "Cloud, Open-Weights", custom_headers: {} },
  { id: "ollama", label: "Ollama (Local · No Key)", protocol: "openai_chat", base_url: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:14b", currency: "USD", allow_empty_key: true, price_in: 0, price_out: 0, price_cache_read: 0, tags: "Local, Ollama", custom_headers: {} },
  { id: "lmstudio", label: "LM Studio (Local · No Key)", protocol: "openai_chat", base_url: "http://127.0.0.1:1234/v1", model: "local-model", currency: "USD", allow_empty_key: true, price_in: 0, price_out: 0, price_cache_read: 0, tags: "Local, LMStudio", custom_headers: {} },
  { id: "vllm", label: "vLLM / SGLang (Local · No Key)", protocol: "openai_chat", base_url: "http://127.0.0.1:8000/v1", model: "Qwen/Qwen2.5-Coder-32B-Instruct", currency: "USD", allow_empty_key: true, price_in: 0, price_out: 0, price_cache_read: 0, tags: "Local, vLLM", custom_headers: {} },
];

window.RB_WORKLOAD_PRESETS = {
  coding_agent: {
    weights: { speed: 20, cache: 25, tool: 15, concurrency: 15, audit: 15, needle: 10 },
    traffic_mix: { fresh_in: 2, output: 2, cache_write: 8, cache_reusable: 88 },
  },
  general_chat: {
    weights: { speed: 35, cache: 10, tool: 10, concurrency: 20, audit: 15, needle: 10 },
    traffic_mix: { fresh_in: 45, output: 55, cache_write: 0, cache_reusable: 0 },
  },
  long_rag: {
    weights: { speed: 15, cache: 25, tool: 10, concurrency: 10, audit: 15, needle: 25 },
    traffic_mix: { fresh_in: 10, output: 5, cache_write: 15, cache_reusable: 70 },
  },
  high_throughput: {
    weights: { speed: 35, cache: 5, tool: 10, concurrency: 35, audit: 10, needle: 5 },
    traffic_mix: { fresh_in: 30, output: 70, cache_write: 0, cache_reusable: 0 },
  },
};

const MONO_STACKS = {
  cascadia: '"Cascadia Mono", "Consolas", ui-monospace, monospace',
  jetbrains: '"JetBrains Mono", "Cascadia Mono", "Consolas", ui-monospace, monospace',
  consolas: '"Consolas", "Courier New", ui-monospace, monospace',
  system: 'ui-monospace, "SF Mono", "Cascadia Mono", monospace',
};

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function contrastInkForHex(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return "#FFFFFF";
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.38 ? "#141413" : "#FFFFFF";
}

function shadeHex(hex, factor) {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const out = rgb.map((v) => clamp(factor >= 0 ? v + (255 - v) * factor : v * (1 + factor)));
  return "#" + out.map((x) => x.toString(16).padStart(2, "0")).join("");
}

function applyThemeSystem(presetId, mode, customCfg = {}) {
  const preset = window.RB_THEMES[presetId] || window.RB_THEMES["claude-braun"];
  const safeMode = ["auto", "light", "dark"].includes(mode) ? mode : "auto";
  const sysDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = safeMode === "dark" || (safeMode === "auto" && (preset.defaultDarkOnAuto || sysDark));

  const tokens = Object.assign({}, isDark ? preset.dark : preset.light);
  const cfg = customCfg && typeof customCfg === "object" ? customCfg : {};

  if (cfg.accent && hexToRgb(cfg.accent)) {
    const [r, g, b] = hexToRgb(cfg.accent);
    tokens["--accent"] = cfg.accent;
    tokens["--accent-hover"] = shadeHex(cfg.accent, isDark ? 0.14 : -0.14);
    tokens["--accent-ink"] = contrastInkForHex(cfg.accent);
    tokens["--accent-soft"] = `rgba(${r}, ${g}, ${b}, ${isDark ? 0.17 : 0.12})`;
    tokens["--accent-border"] = cfg.accent;
    tokens["--focus-ring"] = cfg.accent;
    tokens["--row-active"] = `rgba(${r}, ${g}, ${b}, ${isDark ? 0.15 : 0.09})`;
  }

  if (!isDark && cfg.bg_light && hexToRgb(cfg.bg_light)) {
    tokens["--bg"] = cfg.bg_light;
  }
  if (isDark && cfg.bg_dark && hexToRgb(cfg.bg_dark)) {
    tokens["--bg"] = cfg.bg_dark;
  }

  const root = document.documentElement;
  root.setAttribute("data-theme-preset", preset.id);
  root.setAttribute("data-theme", isDark ? "dark" : "light");
  for (const [k, v] of Object.entries(tokens)) {
    root.style.setProperty(k, v);
  }

  // Geometry, density & typography customization
  const radius = ["0px", "2px", "6px"].includes(cfg.radius) ? cfg.radius : "2px";
  root.style.setProperty("--radius", radius);

  const density = ["compact", "standard", "relaxed"].includes(cfg.density) ? cfg.density : "standard";
  root.setAttribute("data-density", density);
  const densMap = {
    compact: { cellY: "6px", viewPad: "14px 20px 22px", gap: "12px" },
    standard: { cellY: "10px", viewPad: "18px 24px 28px", gap: "16px" },
    relaxed: { cellY: "13px", viewPad: "22px 28px 34px", gap: "20px" },
  }[density];
  root.style.setProperty("--cell-py", densMap.cellY);
  root.style.setProperty("--view-pad", densMap.viewPad);
  root.style.setProperty("--split-gap", densMap.gap);

  const fs = [13, 14, 15].includes(Number(cfg.font_size)) ? Number(cfg.font_size) : 14;
  root.style.setProperty("--fs-xs", `${Math.max(12, fs - 2)}px`);
  root.style.setProperty("--fs-sm", `${fs}px`);
  root.style.setProperty("--fs-md", `${fs + 2}px`);
  root.style.setProperty("--fs-lg", `${fs + 6}px`);
  root.style.setProperty("--fs-xl", `${fs + 12}px`);

  const monoKey = MONO_STACKS[cfg.mono_font] ? cfg.mono_font : "cascadia";
  root.style.setProperty("--mono", MONO_STACKS[monoKey]);
}
