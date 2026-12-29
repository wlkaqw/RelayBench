const STATE = {
  runtimeMode: "desktop",
  lang: "zh-CN",
  currentView: "profiles",
  settingsTab: "appearance",
  settings: {},
  themePreset: "claude-braun",
  themeMode: "auto",
  customTheme: {},
  displayCurrency: "RMB",
  fxRates: { USD: 1.0, RMB: 7.2, EUR: 0.92, JPY: 155.0 },
  workloadPreset: "coding_agent",
  scoringWeights: { speed: 20, cache: 25, tool: 15, concurrency: 15, audit: 15, needle: 10 },
  trafficMix: { fresh_in: 2, output: 2, cache_write: 8, cache_reusable: 88 },

  profiles: [],
  pingResults: {},
  profileFilter: "all",
  profileTagFilter: "",
  runs: [],
  historyFilter: "",
  inspectingRunId: null,
  benchResults: [],
  benchInspectingId: null,
  benchInspectorTab: "diag",
  historyInspectorTab: "diag",
  blindPromptsByLang: { "zh-CN": [], en: [] },
  customPrompts: [],
  blindHistory: [],
  preset: "quick",
  editingProfileId: null,
  cloneFromId: null,
  formInitialSnapshot: "",
  drawerReturnFocusEl: null,
  currentBatchRunIds: [],
  benchPollTimer: null,
  blindPollTimer: null,
  renderedLogCount: 0,
  renderedResultCount: 0,
  activeBlind: null,
  revealedBlind: false,
  lastExportPath: "",
  historySort: { key: "created_at", asc: false },

  cmdOpen: false,
  cmdItems: [],
  cmdActiveIdx: 0,
  historyMode: "ledger",
  configModalProfileId: null,
  configModalTarget: "claude_code",
};

const PROTO_LABELS = {
  openai_chat: "OpenAI Chat",
  openai_responses: "OpenAI Resp",
  anthropic: "Anthropic",
  gemini: "Gemini",
};

const CURRENCY_SYM = { RMB: "¥", USD: "$", EUR: "€", JPY: "¥" };
const REDUCED_MOTION = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------- Unified Desktop (pywebview) + Browser (--web) RPC Bridge ----------------

async function callApi(method, ...args) {
  if (window.pywebview && window.pywebview.api && typeof window.pywebview.api[method] === "function") {
    return await window.pywebview.api[method](...args);
  }
  const resp = await fetch(`/api/${encodeURIComponent(method)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ args }),
  });
  const payload = await resp.json();
  if (!payload.ok) throw new Error(payload.error || `API error: ${method}`);
  return payload.data;
}

function triggerBrowserDownload(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 200);
}

// ---------------- Motion Helpers (Count-Up, 3D Tilt, Clipboard) ----------------

function animateCountUp(el, targetNum, opts = {}) {
  if (!el || targetNum == null || Number.isNaN(Number(targetNum))) return;
  const digits = opts.digits ?? 0;
  const prefix = opts.prefix || "";
  const suffix = opts.suffix || "";
  const end = Number(targetNum);
  if (REDUCED_MOTION() || end === 0) {
    el.textContent = `${prefix}${end.toFixed(digits)}${suffix}`;
    return;
  }
  const duration = opts.duration || 320;
  const start = performance.now();
  function frame(now) {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = `${prefix}${(end * eased).toFixed(digits)}${suffix}`;
    if (p < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function initGlobalTiltDelegation() {
  document.addEventListener("mousemove", (e) => {
    if (REDUCED_MOTION()) return;
    const card = e.target.closest(".tilt-card");
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const rx = (0.5 - y) * 5.5;
    const ry = (x - 0.5) * 6.5;
    card.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
    card.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
    card.style.transform = `perspective(720px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-1px)`;
  });
  document.addEventListener("mouseout", (e) => {
    const card = e.target.closest(".tilt-card");
    if (!card) return;
    if (!card.contains(e.relatedTarget)) {
      card.style.transform = "";
    }
  });
}

async function copyTextWithFeedback(text) {
  if (!text) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(`${t("copied_tip")}: ${text.length > 42 ? text.slice(0, 42) + "…" : text}`);
  } catch {
    showToast("Copy failed", true);
  }
}

// ---------------- Helpers ----------------

function esc(s) { return String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"); }
function fmtTime(ts) {
  if (!ts) return "-";
  const d = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtNum(v, digits = 2) { return (v == null || Number.isNaN(Number(v))) ? "-" : Number(v).toFixed(digits); }

function convertCurrency(amount, fromCur, toCur) {
  const f = String(fromCur || "RMB").toUpperCase();
  const dest = String(toCur || STATE.displayCurrency || "RMB").toUpperCase();
  if (f === dest) return Number(amount || 0);
  const rFrom = Number(STATE.fxRates[f] || (f === "USD" ? 1.0 : 7.2));
  const rTo = Number(STATE.fxRates[dest] || (dest === "USD" ? 1.0 : 7.2));
  return (Number(amount || 0) / rFrom) * rTo;
}

function fmtDisplayCost(amount, sourceCur, digits = 2) {
  const cur = STATE.displayCurrency || "RMB";
  const sym = CURRENCY_SYM[cur] || "¥";
  const val = convertCurrency(amount, sourceCur, cur);
  return `${sym}${fmtNum(val, cur === "JPY" ? 0 : digits)}`;
}

function costInDisplayCurrency(costObj) {
  if (!costObj || !costObj.has_price) return 999999999;
  return convertCurrency(costObj.effective_100m || 0, costObj.currency || "RMB", STATE.displayCurrency);
}

function showToast(msg, isError = false, openPath = "") {
  const bar = document.getElementById("toastBar");
  const txt = document.getElementById("toastText");
  const openBtn = document.getElementById("toastOpenDirBtn");
  txt.textContent = msg;
  bar.classList.toggle("error", isError);
  bar.setAttribute("role", isError ? "alert" : "status");
  STATE.lastExportPath = openPath || "";
  openBtn.classList.toggle("hidden", !openPath || STATE.runtimeMode !== "desktop");
  bar.classList.remove("hidden");
  clearTimeout(bar._t);
  if (!isError && !openPath) bar._t = setTimeout(() => bar.classList.add("hidden"), 4200);
}

function tagHtml(text, kind) { return `<span class="tag tag-${kind}">${esc(text)}</span>`; }
function statusTag(val, prefix = "") {
  const label = prefix ? `${prefix} ${val || "SKIP"}` : (val || "SKIP");
  if (!val || val === "SKIP") return tagHtml(label, "mute");
  if (val.startsWith("PASS") || val === "2/2") return tagHtml(label, "pass");
  if (val.startsWith("FLAKY") || val.startsWith("WARN") || val === "1/2") return tagHtml(label, "warn");
  return tagHtml(label, "fail");
}

function renderSafeMarkdown(raw) {
  const text = String(raw || "");
  const segments = text.split(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g);
  let html = "";
  for (let i = 0; i < segments.length; i += 3) {
    const plain = segments[i] || "";
    for (const blk of plain.split(/\n{2,}/)) {
      const trimmed = blk.trim();
      if (!trimmed) continue;
      const lineHtml = esc(trimmed)
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\n/g, "<br />");
      if (/^###\s+/.test(trimmed)) html += `<h4>${lineHtml.replace(/^###\s+/, "")}</h4>`;
      else if (/^##?\s+/.test(trimmed)) html += `<h3>${lineHtml.replace(/^##?\s+/, "")}</h3>`;
      else html += `<p>${lineHtml}</p>`;
    }
    if (i + 2 < segments.length) html += `<pre><code>${esc(segments[i + 2] || "")}</code></pre>`;
  }
  return html || `<p class="muted">—</p>`;
}

// ---------------- Theme & Language ----------------

function updateModeCycleIcon() {
  const btn = document.getElementById("themeModeCycleBtn");
  if (!btn) return;
  const glyphs = { auto: "◐", light: "☀", dark: "☾" };
  btn.textContent = glyphs[STATE.themeMode] || "◐";
  btn.title = `${t("mode_" + STATE.themeMode)} (click to cycle)`;
}

function applyCurrentTheme() {
  applyThemeSystem(STATE.themePreset, STATE.themeMode, STATE.customTheme);
  document.getElementById("themeModeSelect").value = STATE.themeMode;
  updateModeCycleIcon();
  renderThemeGallery();
  syncCustomThemeInputs();
}

async function persistThemeState() {
  applyCurrentTheme();
  const res = await callApi("save_settings", {
    theme_preset: STATE.themePreset,
    theme_mode: STATE.themeMode,
    custom_theme_json: JSON.stringify(STATE.customTheme),
  });
  if (res.ok) STATE.settings = res.settings;
  updateHeaderContext();
}

function applyLanguageUI(lang) {
  STATE.lang = lang;
  applyDomTranslations(lang);
  document.getElementById("langToggleBtn").textContent = lang === "zh-CN" ? "EN" : "中";
  updateModeCycleIcon();
  renderProviderPresetOptions();
  renderMethodHelpBox();
  renderProfiles();
  renderBenchResults(STATE.benchResults);
  renderBlindPrompts();
  renderBlindHistory();
  if (STATE.activeBlind) renderBlindResult();
  renderHistory();
  renderThemeGallery();
  updateHeaderContext();
}

async function switchLanguage(lang) {
  applyLanguageUI(lang);
  const res = await callApi("save_settings", { language: lang });
  if (res.ok) STATE.settings = res.settings;
}

// ---------------- Ctrl+K Command Palette ----------------

function buildCommandItems() {
  const isEn = STATE.lang === "en";
  const items = [
    { id: "v:profiles", cat: "VIEW", label: `01 · ${t("view_profiles")}`, run: () => switchView("profiles") },
    { id: "v:bench", cat: "VIEW", label: `02 · ${t("view_bench")}`, run: () => switchView("bench") },
    { id: "v:blind", cat: "VIEW", label: `03 · ${t("view_blind")}`, run: () => switchView("blind") },
    { id: "v:history", cat: "VIEW", label: `04 · ${t("view_history")}`, run: () => switchView("history") },
    { id: "v:settings", cat: "VIEW", label: `05 · ${t("view_settings")}`, run: () => switchView("settings") },
    { id: "a:new", cat: "ACTION", label: isEn ? "New Station (+ New)" : "新建站点 (+ 新建)", run: () => { switchView("profiles"); resetProfileForm(); openEditorDrawer("new"); } },
    { id: "a:ping_all", cat: "ACTION", label: isEn ? "⚡ Ping All Stations" : "⚡ 全站并发探活 (Ping All)", run: () => { switchView("profiles"); pingAllStations(); } },
    { id: "a:detect", cat: "ACTION", label: isEn ? "Auto-Detect Local Configs (Claude / Codex / .env)" : "探测本机配置 (Claude Code / Codex / .env)", run: () => { switchView("profiles"); openDetectModal(); } },
    { id: "a:trend", cat: "VIEW", label: isEn ? "History Trend Chart (Day vs Peak)" : "历史趋势图（白天 vs 晚高峰）", run: () => { switchView("history"); setHistoryMode("trend"); } },
    { id: "a:png", cat: "ACTION", label: isEn ? "Export 2x Scorecard PNG" : "导出 2x 高清战报图 PNG", run: () => exportScorecardPng(STATE.benchResults.length ? STATE.benchResults : STATE.runs.slice(0, 6)) },
    { id: "a:lang", cat: "ACTION", label: isEn ? "Switch Language → 简体中文" : "切换语言 → English", run: () => switchLanguage(STATE.lang === "zh-CN" ? "en" : "zh-CN") },
    { id: "a:light", cat: "MODE", label: isEn ? "Switch to Light Mode" : "切换为浅色模式", run: () => { STATE.themeMode = "light"; persistThemeState(); } },
    { id: "a:dark", cat: "MODE", label: isEn ? "Switch to Dark Mode" : "切换为深色模式", run: () => { STATE.themeMode = "dark"; persistThemeState(); } },
    { id: "a:export_p", cat: "ACTION", label: isEn ? "Export Sanitized Profiles JSON" : "导出脱敏站点配置 JSON", run: () => document.getElementById("exportProfilesBtn").click() },
  ];
  for (const th of Object.values(window.RB_THEMES)) {
    items.push({
      id: `th:${th.id}`,
      cat: "THEME",
      label: th.name[STATE.lang] || th.id,
      run: () => { STATE.themePreset = th.id; delete STATE.customTheme.accent; persistThemeState(); showToast(t("toast_theme_saved")); },
    });
  }
  for (const p of STATE.profiles) {
    items.push({
      id: `p:edit:${p.id}`,
      cat: "SITE",
      label: `${p.name} (${p.model})`,
      run: () => { switchView("profiles"); loadProfileIntoForm(p.id, false); },
    });
  }
  return items;
}

function openCmdPalette() {
  STATE.cmdOpen = true;
  STATE.cmdActiveIdx = 0;
  document.getElementById("cmdBackdrop").classList.add("open");
  document.getElementById("cmdPalette").classList.add("open");
  const inp = document.getElementById("cmdSearchInput");
  inp.value = "";
  renderCmdList("");
  setTimeout(() => inp.focus(), 20);
}

function closeCmdPalette() {
  STATE.cmdOpen = false;
  document.getElementById("cmdBackdrop").classList.remove("open");
  document.getElementById("cmdPalette").classList.remove("open");
}

function renderCmdList(query) {
  const q = String(query || "").trim().toLowerCase();
  const all = buildCommandItems();
  STATE.cmdItems = q ? all.filter((it) => it.label.toLowerCase().includes(q) || it.cat.toLowerCase().includes(q)) : all;
  STATE.cmdActiveIdx = Math.min(STATE.cmdActiveIdx, Math.max(0, STATE.cmdItems.length - 1));
  const box = document.getElementById("cmdList");
  if (!STATE.cmdItems.length) {
    box.innerHTML = `<div class="empty-cell" style="padding:18px !important;">${esc(t("cmd_empty"))}</div>`;
    return;
  }
  box.innerHTML = STATE.cmdItems.map((it, idx) => `
    <button type="button" class="cmd-item ${idx === STATE.cmdActiveIdx ? "active" : ""}" data-cmd-idx="${idx}" role="option">
      <span>${esc(it.label)}</span>
      <span class="cmd-item-cat">${esc(it.cat)}</span>
    </button>`).join("");
}

function execCmdAt(idx) {
  const item = STATE.cmdItems[idx];
  if (!item) return;
  closeCmdPalette();
  item.run();
}

// ---------------- Shared Oscilloscope Diagnostics Renderer ----------------

function renderRunInspectorHTML(r, scope = "bench") {
  if (!r) {
    const title = scope === "history" ? t("insp_pick_title") : t("insp_wait_title");
    const desc = scope === "history" ? t("insp_pick_desc") : t("insp_wait_desc");
    return `
      <div class="inspector-empty">
        <div class="mono inspector-kicker">${scope === "history" ? "AUDIT" : "OSCILLOSCOPE"}</div>
        <div class="inspector-empty-title">${esc(title)}</div>
        <p>${esc(desc)}</p>
      </div>`;
  }

  const s = r.summary || {};
  const d = r.details || {};
  const c = s.cost_estimate || {};
  const score = Number(s.overall_score || 0);
  const scoreColor = score >= 85 ? "var(--pass)" : (score < 60 ? "var(--fail)" : "var(--accent)");
  const rounds = Array.isArray(s.cache_rounds) ? s.cache_rounds : [];
  const premPct = c.has_price && c.ideal_100m > 0 ? Math.round((c.effective_100m - c.ideal_100m) / c.ideal_100m * 100) : 0;

  let alertHtml = "";
  if (s.cache_status === "FLAKY" || s.cache_status === "NO_CACHE") {
    const dropIdx = rounds.findIndex((pct, idx) => idx > 0 && pct < 35);
    const dropDesc = dropIdx > 0 ? t("drop_turn_msg", { turn: dropIdx + 1, pct: Math.round(rounds[dropIdx]) }) : t("drop_low_msg", { pct: s.cache_avg_hit ?? 0 });
    const premMsg = premPct > 5 ? t("drop_prem_suffix", { pct: premPct }) : "";
    alertHtml = `<div class="diag-alert-strip"><strong>CACHE · ${esc(s.cache_status)}</strong>${esc(dropDesc)}${esc(premMsg)}</div>`;
  } else if (s.spoof_status && !s.spoof_status.startsWith("PASS") && s.spoof_status !== "SKIP") {
    alertHtml = `<div class="diag-alert-strip"><strong>PROTOCOL WARNING</strong>${esc((d.spoof?.warnings || []).join("; ") || t("spoof_warn_default"))}</div>`;
  }

  let oscHtml = "";
  if (rounds.length) {
    const cols = rounds.map((pct, i) => {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      const barH = Math.max(6, Math.round((p / 100) * 58));
      const cls = i === 0 ? "" : (p >= 80 ? "hi" : (p >= 35 ? "mid" : "lo"));
      const txtCls = i > 0 && p < 35 ? 'style="color:var(--accent)"' : "";
      return `<div class="osc-col"><span class="osc-pct mono" ${txtCls}>${p}%</span><span class="osc-bar ${cls}" style="height:${barH}px;--bar-idx:${i}"></span></div>`;
    }).join("");
    const labels = rounds.map((pct, i) => i === 0 ? `<span>T1 W</span>` : `<span>T${i + 1} ${pct >= 80 ? "HIT" : (pct < 35 ? "DROP" : "PART")}</span>`).join("");
    oscHtml = `
      <div class="osc-section">
        <div class="osc-head mono"><span class="muted">CACHE · ${s.cache_avg_hit != null ? fmtNum(s.cache_avg_hit, 1) + "%" : "-"}</span>${statusTag(s.cache_status)}</div>
        <div class="osc-bars">${cols}</div>
        <div class="osc-labels mono">${labels}</div>
      </div>`;
  }

  const billHtml = c.has_price
    ? `<div class="bill-strip">
         <div><div class="mono sub-inline">REAL / 100M (${esc(STATE.displayCurrency)})</div><div class="bill-main mono">${fmtDisplayCost(c.effective_100m, c.currency)}</div></div>
         <div class="mono" style="text-align:right;font-size:var(--fs-xs);"><div class="muted">${esc(t("cost_ideal_prefix"))} ${fmtDisplayCost(c.ideal_100m, c.currency)}</div><div class="${premPct > 15 ? "bill-prem" : "muted"}">${premPct > 0 ? esc(t("cost_prem_label", { pct: premPct })) : esc(t("cost_zero_loss"))}</div></div>
       </div>`
    : `<div class="bill-strip"><span class="mono sub-inline">REAL / 100M</span><span class="muted" style="font-size:var(--fs-xs);">${esc(t("cost_unpriced_hint"))}</span></div>`;

  const spoofNote = (d.spoof?.warnings || []).length ? d.spoof.warnings.join("; ") : (d.audit?.spoof_note || t("spoof_ok_default"));
  const needleDesc = Array.isArray(d.needle) && d.needle.length ? d.needle.map((n) => `${n.tier_k}K ${n.matched ? "PASS" : "FAIL"}`).join(" / ") : (s.needle_status || "-");
  const returnedModel = s.returned_model || d.speed?.model_returned || r.model || "-";
  const respId = s.response_id || d.speed?.response_id || "-";

  return `
    <div class="diag-top">
      <div>
        <div class="mono inspector-kicker">${esc(PROTO_LABELS[r.protocol] || r.protocol)}</div>
        <div class="diag-station">${esc(r.profile_name)}</div>
        <div class="sub-meta">${esc(r.model)}</div>
      </div>
      <div class="diag-score-box">
        <div class="diag-score-num mono" data-count-score="${score}" style="color:${scoreColor}">${score}</div>
        <div class="sub-meta">/ 100</div>
      </div>
    </div>
    ${alertHtml}${oscHtml}${billHtml}
    <ul class="kv-list">
      <li><span class="kv-key">${esc(t("kv_speed"))}</span><span class="kv-val mono">${fmtNum(s.ttfb, 2)}s · ${fmtNum(s.tps, 1)} t/s</span></li>
      <li><span class="kv-key">${esc(t("kv_tool_conc"))}</span><span class="kv-val mono">${esc(s.tool_status || "-")} · ${esc(s.concurrency_status || "-")}</span></li>
      <li><span class="kv-key">${esc(t("kv_spoof"))}</span><span class="kv-val">${esc(spoofNote)}</span></li>
      <li><span class="kv-key">${esc(t("kv_reason_logic"))}</span><span class="kv-val mono">${esc(s.reasoning_status || d.audit?.reasoning_status || "-")} · ${esc(s.logic_status || "-")}</span></li>
      <li><span class="kv-key">${esc(t("kv_needle_agent"))}</span><span class="kv-val mono">${esc(needleDesc)} · ${esc(s.agentic_status || "-")}</span></li>
      <li><span class="kv-key">${esc(t("kv_ret_model"))}</span><span class="kv-val mono">${esc(returnedModel)} · ${esc(String(respId).slice(0, 18))}</span></li>
    </ul>
    ${d.note ? `<div class="diag-note">${esc(d.note)}</div>` : ""}
  `;
}

function setInspectorTab(scope, tab) {
  if (scope === "bench") {
    STATE.benchInspectorTab = tab;
    document.getElementById("benchDiagPanel").classList.toggle("hidden", tab !== "diag");
    document.getElementById("benchLogsPanel").classList.toggle("hidden", tab !== "logs");
    document.getElementById("benchJsonPanel").classList.toggle("hidden", tab !== "json");
  } else {
    STATE.historyInspectorTab = tab;
    document.getElementById("historyDiagPanel").classList.toggle("hidden", tab !== "diag");
    document.getElementById("historyJsonPanel").classList.toggle("hidden", tab !== "json");
  }
  document.querySelectorAll(`.itab[data-scope="${scope}"]`).forEach((b) => {
    const act = b.dataset.tab === tab;
    b.classList.toggle("active", act);
    b.setAttribute("aria-selected", String(act));
  });
}

// ---------------- Navigation & Context Header ----------------

function updateHeaderContext() {
  const v = STATE.currentView;
  document.getElementById("pageHeadline").textContent = t(`view_${v}`);
  const pill = document.getElementById("pageContextPill");
  const readyCnt = STATE.profiles.filter((p) => !p.is_placeholder).length;
  if (v === "profiles") pill.textContent = t("ctx_profiles", { total: STATE.profiles.length, ready: readyCnt });
  else if (v === "bench") pill.textContent = t("ctx_bench", { checked: document.querySelectorAll(".bench-prof-chk:checked").length });
  else if (v === "blind") pill.textContent = t("ctx_blind", { n: STATE.blindHistory.length });
  else if (v === "history") pill.textContent = STATE.historyFilter ? t("ctx_history_filter", { q: STATE.historyFilter, n: STATE.runs.length }) : t("ctx_history", { n: STATE.runs.length });
  else if (v === "settings") {
    const thObj = window.RB_THEMES[STATE.themePreset] || window.RB_THEMES["claude-braun"];
    pill.textContent = t("ctx_settings", { theme: thObj.name[STATE.lang].split("·")[0].trim(), cur: STATE.displayCurrency });
  }
}

function switchView(view) {
  STATE.currentView = view;
  document.querySelectorAll(".nav-item").forEach((b) => {
    const active = b.dataset.view === view;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach((sec) => sec.classList.toggle("active", sec.id === `view-${view}`));
  updateHeaderContext();
}

function switchSettingsTab(tab) {
  STATE.settingsTab = tab;
  document.querySelectorAll(".stab").forEach((b) => {
    const act = b.dataset.stab === tab;
    b.classList.toggle("active", act);
    b.setAttribute("aria-selected", String(act));
  });
  document.querySelectorAll(".settings-panel").forEach((p) => p.classList.toggle("active", p.id === `stab-${tab}`));
}

function renderSettingsState() {
  const s = STATE.settings || {};
  const mode = s.proxy_mode || "system";
  document.getElementById("proxyModeSelect").value = mode;
  const customInput = document.getElementById("customProxyInput");
  customInput.value = s.custom_proxy || "http://127.0.0.1:7897";
  customInput.classList.toggle("hidden", mode !== "custom");
  document.getElementById("saveProxyBtn").classList.toggle("hidden", mode !== "custom");

  const fullPath = s.db_path || "data/relaybench.db";
  const vaultName = s.vault_backend || "DPAPI";
  document.getElementById("dbPathLabel").title = `SQLite · ${fullPath} · Vault: ${vaultName}`;
  document.getElementById("railRuntimeTag").textContent = STATE.runtimeMode === "web" ? "WEB" : (vaultName === "KEYCHAIN" ? "MAC" : (vaultName === "AES-0600" ? "AES" : "KEY"));
  document.getElementById("setRuntimeInfo").textContent = `${STATE.runtimeMode.toUpperCase()} · ${s.platform || "unknown"} · Vault: ${vaultName}`;
  document.getElementById("setDbPathInfo").textContent = fullPath;

  const isMac = (s.platform === "darwin") || /Mac|iPhone|iPad/i.test(navigator.platform || "");
  const cmdKbd = document.querySelector("#cmdOpenBtn kbd");
  if (cmdKbd) cmdKbd.textContent = isMac ? "⌘K" : "Ctrl+K";

  STATE.themePreset = s.theme_preset && window.RB_THEMES[s.theme_preset] ? s.theme_preset : "claude-braun";
  STATE.themeMode = s.theme_mode || "auto";
  try { STATE.customTheme = JSON.parse(s.custom_theme_json || "{}"); } catch { STATE.customTheme = {}; }
  STATE.displayCurrency = s.display_currency || "RMB";
  try { STATE.fxRates = Object.assign({ USD: 1.0, RMB: 7.2, EUR: 0.92, JPY: 155.0 }, JSON.parse(s.fx_rates_json || "{}")); } catch {}
  STATE.workloadPreset = s.workload_preset || "coding_agent";
  try { STATE.scoringWeights = Object.assign({ speed: 20, cache: 25, tool: 15, concurrency: 15, audit: 15, needle: 10 }, JSON.parse(s.scoring_weights_json || "{}")); } catch {}
  try { STATE.trafficMix = Object.assign({ fresh_in: 2, output: 2, cache_write: 8, cache_reusable: 88 }, JSON.parse(s.traffic_mix_json || "{}")); } catch {}

  document.getElementById("setWorkloadSelect").value = STATE.workloadPreset;
  document.getElementById("setDisplayCurrency").value = STATE.displayCurrency;
  document.getElementById("setGlobalTimeout").value = Number(s.timeout_sec || 90);
  syncPersonalizationInputs();
  applyCurrentTheme();
}

// ---------------- View 01: Profiles, Hover Actions, Quick Ping & Click-to-Copy ----------------

function renderProviderPresetOptions() {
  const sel = document.getElementById("pfProviderPreset");
  if (!sel) return;
  sel.innerHTML = `<option value="">${esc(t("opt_provider_choose"))}</option>` +
    window.RB_PROVIDER_PRESETS.map((p) => `<option value="${p.id}">${esc(p.label)} · ${esc(PROTO_LABELS[p.protocol] || p.protocol)}</option>`).join("");
}

function applyProviderPreset(presetId) {
  const p = window.RB_PROVIDER_PRESETS.find((x) => x.id === presetId);
  if (!p) return;
  document.getElementById("pfName").value = p.label.split(" (")[0];
  document.getElementById("pfProtocol").value = p.protocol;
  document.getElementById("pfBaseUrl").value = p.base_url;
  document.getElementById("pfModel").value = p.model;
  document.getElementById("pfCurrency").value = p.currency;
  document.getElementById("pfAllowEmptyKey").checked = Boolean(p.allow_empty_key);
  toggleAllowEmptyKeyUI();
  document.getElementById("pfPriceIn").value = p.price_in || "";
  document.getElementById("pfPriceOut").value = p.price_out || "";
  document.getElementById("pfPriceCR").value = p.price_cache_read || "";
  document.getElementById("pfPriceCW").value = p.price_cache_write || "";
  document.getElementById("pfTags").value = p.tags || "";
  document.getElementById("pfCustomHeaders").value = Object.keys(p.custom_headers || {}).length ? JSON.stringify(p.custom_headers) : "";
}

function toggleAllowEmptyKeyUI() {
  document.getElementById("pfApiKeyField").classList.toggle("hidden", document.getElementById("pfAllowEmptyKey").checked);
}

function getFormSnapshot() {
  return JSON.stringify([
    document.getElementById("pfName").value, document.getElementById("pfProtocol").value,
    document.getElementById("pfCurrency").value, document.getElementById("pfBaseUrl").value,
    document.getElementById("pfAllowEmptyKey").checked, document.getElementById("pfApiKey").value,
    document.getElementById("pfModel").value, document.getElementById("pfTags").value,
    document.getElementById("pfPriceIn").value, document.getElementById("pfPriceOut").value,
    document.getElementById("pfPriceCR").value, document.getElementById("pfPriceCW").value,
    document.getElementById("pfTimeoutOverride").value, document.getElementById("pfCustomHeaders").value,
    document.getElementById("pfNotes").value,
  ]);
}

function isDrawerOpen() { return document.getElementById("editorDrawer").classList.contains("open"); }

function openEditorDrawer(mode = "new") {
  STATE.drawerReturnFocusEl = document.activeElement;
  document.querySelector(".shell").inert = true;
  document.getElementById("editorBackdrop").classList.add("open");
  const panel = document.getElementById("editorDrawer");
  panel.classList.add("open");
  panel.setAttribute("aria-hidden", "false");
  document.getElementById("saveProfileSubmitBtn").textContent = mode === "edit" ? t("btn_save_edit") : t("btn_save_new");
  const cancelBtn = document.getElementById("cancelEditBtn");
  cancelBtn.textContent = t("btn_cancel_edit");
  cancelBtn.dataset.armed = "0";
  cancelBtn.classList.remove("confirming");
  document.getElementById("pfApiKey").type = "password";
  document.getElementById("toggleKeyVisBtn").textContent = t("btn_show");
  toggleAllowEmptyKeyUI();
  STATE.formInitialSnapshot = getFormSnapshot();
  setTimeout(() => document.getElementById("pfName").focus(), 40);
}

function forceCloseEditorDrawer() {
  STATE.editingProfileId = null;
  STATE.cloneFromId = null;
  document.querySelector(".shell").inert = false;
  document.getElementById("editorBackdrop").classList.remove("open");
  const panel = document.getElementById("editorDrawer");
  panel.classList.remove("open");
  panel.setAttribute("aria-hidden", "true");
  document.querySelectorAll("#profilesTableBody tr.editing-row").forEach((tr) => tr.classList.remove("editing-row"));
  if (STATE.drawerReturnFocusEl && typeof STATE.drawerReturnFocusEl.focus === "function") STATE.drawerReturnFocusEl.focus();
}

function requestCloseEditorDrawer() {
  if (getFormSnapshot() === STATE.formInitialSnapshot) { forceCloseEditorDrawer(); return; }
  const btn = document.getElementById("cancelEditBtn");
  if (btn.dataset.armed === "1") { clearTimeout(btn._armTimer); forceCloseEditorDrawer(); return; }
  btn.dataset.armed = "1";
  btn.textContent = t("btn_confirm_discard");
  btn.classList.add("confirming");
  btn.focus();
  btn._armTimer = setTimeout(() => { btn.dataset.armed = "0"; btn.textContent = t("btn_cancel_edit"); btn.classList.remove("confirming"); }, 3500);
}

function resetProfileForm() {
  STATE.editingProfileId = null;
  STATE.cloneFromId = null;
  document.getElementById("pfId").value = "";
  document.getElementById("pfProviderPreset").value = "";
  document.getElementById("editorTitle").textContent = t("drawer_new_title");
  ["pfName", "pfBaseUrl", "pfApiKey", "pfModel", "pfTags", "pfPriceIn", "pfPriceOut", "pfPriceCR", "pfPriceCW", "pfTimeoutOverride", "pfCustomHeaders", "pfNotes"].forEach((id) => { document.getElementById(id).value = ""; });
  document.getElementById("pfProtocol").value = "openai_chat";
  document.getElementById("pfCurrency").value = STATE.displayCurrency || "RMB";
  document.getElementById("pfAllowEmptyKey").checked = false;
  document.getElementById("pfApiKey").placeholder = "sk-...";
  document.getElementById("fetchModelsHint").textContent = t("hint_fetch_models");
}

function loadProfileIntoForm(id, asClone = false) {
  const p = STATE.profiles.find((x) => x.id === id);
  if (!p) return;
  document.getElementById("pfProviderPreset").value = "";
  if (asClone) {
    STATE.editingProfileId = null; STATE.cloneFromId = p.id;
    document.getElementById("pfId").value = "";
    document.getElementById("editorTitle").textContent = t("drawer_clone_title", { name: p.name });
    document.getElementById("pfName").value = `${p.name}-Copy`;
    document.getElementById("pfApiKey").placeholder = p.is_placeholder ? "sk-..." : `Keep ${p.api_key_masked}`;
  } else {
    STATE.editingProfileId = id; STATE.cloneFromId = null;
    document.getElementById("pfId").value = p.id;
    document.getElementById("editorTitle").textContent = t("drawer_edit_title", { name: p.name });
    document.getElementById("pfName").value = p.name;
    document.getElementById("pfApiKey").placeholder = p.is_placeholder ? "sk-..." : `${p.api_key_masked}`;
  }
  document.getElementById("pfProtocol").value = p.protocol;
  document.getElementById("pfCurrency").value = p.currency || "RMB";
  document.getElementById("pfBaseUrl").value = p.base_url;
  document.getElementById("pfAllowEmptyKey").checked = Boolean(p.allow_empty_key);
  document.getElementById("pfApiKey").value = "";
  document.getElementById("pfModel").value = p.model;
  document.getElementById("pfTags").value = p.tags || "";
  document.getElementById("pfPriceIn").value = p.price_in || "";
  document.getElementById("pfPriceOut").value = p.price_out || "";
  document.getElementById("pfPriceCR").value = p.price_cache_read || "";
  document.getElementById("pfPriceCW").value = p.price_cache_write || "";
  document.getElementById("pfTimeoutOverride").value = p.timeout_override || "";
  document.getElementById("pfCustomHeaders").value = p.custom_headers && Object.keys(p.custom_headers).length ? JSON.stringify(p.custom_headers) : "";
  document.getElementById("pfNotes").value = p.notes || "";
  renderProfiles();
  openEditorDrawer(asClone ? "new" : "edit");
}

function getOrderedProfiles() {
  return [...STATE.profiles.filter((p) => !p.is_placeholder), ...STATE.profiles.filter((p) => p.is_placeholder)];
}

function getAllUniqueTags() {
  const set = new Set();
  for (const p of STATE.profiles) for (const tg of (p.tags_list || [])) set.add(tg);
  return [...set].sort();
}

async function quickPingStation(id, btnEl) {
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = t("btn_pinging"); }
  try {
    const res = await callApi("quick_ping_profile", id);
    STATE.pingResults[id] = res;
    renderProfiles();
    if (!res.ok) showToast(`Ping failed: ${res.error}`, true);
  } catch (err) {
    STATE.pingResults[id] = { ok: false, error: String(err) };
    renderProfiles();
  }
}

function renderProfiles() {
  const ordered = getOrderedProfiles();
  const allTags = getAllUniqueTags();

  const tagBar = document.getElementById("profileTagFilterBar");
  if (!allTags.length) {
    STATE.profileTagFilter = "";
    tagBar.classList.add("hidden");
  } else {
    tagBar.classList.remove("hidden");
    tagBar.innerHTML = allTags.slice(0, 6).map((tg) =>
      `<button type="button" class="tag-chip-btn ${STATE.profileTagFilter === tg ? "active" : ""}" data-tag="${esc(tg)}">#${esc(tg)}</button>`
    ).join("");
  }

  const benchTagBar = document.getElementById("benchTagSelectBar");
  benchTagBar.innerHTML = allTags.slice(0, 5).map((tg) =>
    `<button type="button" class="tag-chip-btn" data-bench-tag="${esc(tg)}">#${esc(tg)}</button>`
  ).join("");

  const filtered = ordered.filter((p) => {
    if (STATE.profileFilter === "ready" && p.is_placeholder) return false;
    if (STATE.profileFilter === "placeholder" && !p.is_placeholder) return false;
    if (STATE.profileFilter === "local" && !p.allow_empty_key) return false;
    if (STATE.profileTagFilter && !(p.tags_list || []).includes(STATE.profileTagFilter)) return false;
    return true;
  });

  const tbody = document.getElementById("profilesTableBody");
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${esc(t("empty_profiles"))}</td></tr>`;
  } else {
    tbody.innerHTML = filtered.map((p) => {
      const sym = CURRENCY_SYM[p.currency] || "¥";
      const priceTxt = (p.price_in || p.price_out)
        ? `${sym}${p.price_in} / ${p.price_out} / ${p.price_cache_read}`
        : `<span class="muted">${esc(t("price_unset"))}</span>`;

      let dotCls = "sdot-pass", stLabel = t("tag_ready");
      if (p.is_placeholder) { dotCls = "sdot-warn"; stLabel = t("tag_pending_key"); }
      else if (p.allow_empty_key) { dotCls = "sdot-accent"; stLabel = t("tag_local_nokey"); }

      const ping = STATE.pingResults[p.id];
      const pingHtml = ping
        ? (ping.ok ? `<div class="ping-badge">${ping.ttfb_ms}ms</div>` : `<div class="ping-badge err" title="${esc(ping.error)}">ERR</div>`)
        : "";
      const inlineTags = (p.tags_list || []).slice(0, 2).map((tg) => `<span class="mini-tag">${esc(tg)}</span>`).join("");
      const rowCls = STATE.editingProfileId === p.id ? "editing-row" : "";
      const pingBtnHtml = !p.is_placeholder
        ? `<button type="button" class="btn-link" data-action="ping" data-id="${p.id}">${esc(t("btn_ping"))}</button>`
        : "";
      return `
        <tr class="${rowCls}">
          <td>
            <span class="status-pill-dot"><span class="sdot ${dotCls}"></span>${esc(stLabel)}</span>
            ${pingHtml}
          </td>
          <td class="col-station">
            <strong>${esc(p.name)}</strong><span class="station-inline-tags">${inlineTags}</span>
            <div class="sub-meta"><span class="copyable" data-copy="${esc(p.base_url)}" title="Click to copy">${esc(p.base_url)}</span></div>
          </td>
          <td class="nowrap">
            <span class="tag tag-mute">${esc(PROTO_LABELS[p.protocol] || p.protocol)}</span>
            <div class="sub-meta"><span class="copyable" data-copy="${esc(p.model)}" title="Click to copy">${esc(p.model)}</span></div>
          </td>
          <td class="num nowrap">${priceTxt}</td>
          <td class="num">
            <div class="row-actions-reveal">
              ${pingBtnHtml}
              <button type="button" class="btn-link" data-action="config" data-id="${p.id}">${esc(t("btn_config_snip"))}</button>
              <button type="button" class="btn-link" data-action="edit" data-id="${p.id}">${esc(t("btn_edit"))}</button>
              <button type="button" class="btn-link" data-action="clone" data-id="${p.id}">${esc(t("btn_clone"))}</button>
              <button type="button" class="btn-danger-link" data-action="delete" data-id="${p.id}">${esc(t("btn_delete"))}</button>
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  // Sync View 02 station chips (with 3D tilt-card class)
  const prevChecked = new Set([...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value)));
  const chkWrap = document.getElementById("benchProfileList");
  if (!ordered.length) {
    chkWrap.innerHTML = `<div class="muted">${esc(t("empty_profiles"))}</div>`;
  } else {
    chkWrap.innerHTML = ordered.map((p) => {
      const checkedAttr = prevChecked.has(p.id) ? "checked" : "";
      const phCls = p.is_placeholder ? "placeholder" : "";
      const badge = p.is_placeholder ? ` ${tagHtml(t("tag_pending_key"), "warn")}` : (p.allow_empty_key ? ` ${tagHtml(t("tag_local_nokey"), "accent")}` : "");
      return `
        <label class="profile-chk-item tilt-card ${phCls}">
          <input type="checkbox" class="bench-prof-chk" value="${p.id}" data-placeholder="${p.is_placeholder ? 1 : 0}" data-tags="${esc(p.tags || "")}" ${checkedAttr} />
          <div style="min-width:0;">
            <strong>${esc(p.name)}${badge}</strong>
            <small>${esc(p.model)}</small>
          </div>
        </label>`;
    }).join("");
  }

  const readyProfiles = ordered.filter((p) => !p.is_placeholder);
  const opts = ordered.map((p) => `<option value="${p.id}">${p.is_placeholder ? `[${t("tag_pending_key")}] ` : ""}${esc(p.name)} (${esc(p.model)})</option>`).join("");
  const leftSel = document.getElementById("blindLeftSelect");
  const rightSel = document.getElementById("blindRightSelect");
  leftSel.innerHTML = opts || `<option value="">-</option>`;
  rightSel.innerHTML = opts || `<option value="">-</option>`;
  if (readyProfiles.length >= 2) { leftSel.value = String(readyProfiles[0].id); rightSel.value = String(readyProfiles[1].id); }
  else if (ordered.length >= 2) rightSel.selectedIndex = 1;

  updateBenchCostPreview();
  updateHeaderContext();
}

function armDeleteButton(btn, onConfirm) {
  if (btn.dataset.armed === "1") { clearTimeout(btn._armTimer); onConfirm(); return; }
  btn.dataset.armed = "1";
  const orig = btn.textContent;
  btn.textContent = t("btn_confirm_delete");
  btn.classList.add("confirming");
  btn._armTimer = setTimeout(() => { btn.dataset.armed = "0"; btn.textContent = orig; btn.classList.remove("confirming"); }, 3000);
}

// ---------------- View 02: Benchmark Workbench ----------------

function renderMethodHelpBox() {
  const w = STATE.scoringWeights, m = STATE.trafficMix;
  const box = document.getElementById("methodHelpBox");
  if (!box) return;
  box.innerHTML = STATE.lang === "en"
    ? `<strong>${esc(STATE.workloadPreset)}</strong>: Speed ${w.speed} · Cache ${w.cache} · Tool ${w.tool} · Conc ${w.concurrency} · Audit ${w.audit} · Needle ${w.needle} | Mix ${m.fresh_in}/${m.output}/${m.cache_write}/${m.cache_reusable}M (${esc(STATE.displayCurrency)})`
    : `<strong>${esc(STATE.workloadPreset)}</strong>：速度 ${w.speed} · 缓存 ${w.cache} · Tool ${w.tool} · 并发 ${w.concurrency} · 防伪 ${w.audit} · 长文 ${w.needle} ｜ 配比 ${m.fresh_in}/${m.output}/${m.cache_write}/${m.cache_reusable}M（${esc(STATE.displayCurrency)}）`;
}

function toggleConfigTray(forceCollapsed) {
  const tray = document.getElementById("benchConfigTray");
  const btn = document.getElementById("toggleConfigBtn");
  const collapsed = typeof forceCollapsed === "boolean" ? tray.classList.toggle("collapsed", forceCollapsed) : tray.classList.toggle("collapsed");
  btn.setAttribute("aria-expanded", String(!collapsed));
  btn.textContent = collapsed ? t("btn_tray_expand") : t("btn_tray_collapse");
}

function readBenchOptions() {
  return {
    preset: STATE.preset,
    lang: STATE.lang,
    core_speed: document.getElementById("optSpeed").checked,
    speed_samples: Number(document.getElementById("optSpeedSamples")?.value || 1),
    core_cache: document.getElementById("optCache").checked,
    cache_rounds: Number(document.getElementById("optCacheRounds").value || 3),
    core_tool: document.getElementById("optTool").checked,
    core_concurrency: document.getElementById("optConc").checked,
    concurrency: Number(document.getElementById("optConcNum").value || 5),
    audit_pack: document.getElementById("optAudit").checked,
    agentic_loop: document.getElementById("optAgentic").checked,
    parallel_stations: Boolean(document.getElementById("optParallelStations")?.checked),
    needle_tiers: [...document.querySelectorAll(".needle-chk:checked")].map((c) => Number(c.value)),
  };
}

function estimateTokensPerStation(opt) {
  let inTok = 0, outTok = 0;
  if (opt.core_speed) { inTok += 60; outTok += 240; }
  if (opt.core_cache) { inTok += 5400 * opt.cache_rounds; outTok += 20 * opt.cache_rounds; }
  if (opt.core_tool) { inTok += 260; outTok += 80; }
  if (opt.core_concurrency) { inTok += 40 * opt.concurrency; outTok += 15 * opt.concurrency; }
  if (opt.audit_pack) { inTok += 500; outTok += 320; }
  if (opt.agentic_loop) { inTok += 450; outTok += 160; }
  for (const k of opt.needle_tiers) { inTok += k * 1000; outTok += 25; }
  return { inTok, outTok };
}

function resetBenchConfirmState() {
  const btn = document.getElementById("startBenchBtn");
  clearTimeout(btn._armTimer);
  btn.dataset.armed = "0";
  btn.classList.remove("confirming");
  btn.textContent = t("btn_start_bench");
}

function updateBenchCostPreview() {
  const opt = readBenchOptions();
  const checkedIds = [...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value));
  const readyChks = [...document.querySelectorAll('.bench-prof-chk[data-placeholder="0"]')];
  const allReadyChecked = readyChks.length > 0 && readyChks.every((c) => c.checked);

  document.getElementById("benchProfileHeading").textContent = t("bench_step1", { sel: checkedIds.length, ready: readyChks.length });
  document.getElementById("selectAllProfilesBtn").textContent = allReadyChecked ? t("btn_unselect_all") : t("btn_select_all_ready");

  const preview = document.getElementById("benchCostPreview");
  const isEn = STATE.lang === "en";
  const parts = [];
  if (opt.core_speed) parts.push(isEn ? "Speed" : "速度");
  if (opt.core_cache) parts.push(isEn ? `${opt.cache_rounds}T` : `${opt.cache_rounds}轮缓存`);
  if (opt.core_tool) parts.push("Tool");
  if (opt.core_concurrency) parts.push(`${opt.concurrency}×`);
  if (opt.audit_pack) parts.push(isEn ? "Audit" : "防伪");
  if (opt.agentic_loop) parts.push("Agent");
  if (opt.needle_tiers.length) parts.push(`${opt.needle_tiers.join("/")}K`);
  const desc = parts.length ? parts.join(" · ") : "-";
  document.getElementById("benchPresetSummary").textContent = desc;
  document.getElementById("modulesCompactSummary").textContent = desc;

  const startBtn = document.getElementById("startBenchBtn");
  resetBenchConfirmState();
  const running = Boolean(STATE.benchPollTimer);
  if (!checkedIds.length || !parts.length) {
    preview.textContent = !checkedIds.length ? t("preview_pick_station") : t("preview_pick_mod");
    preview.classList.remove("warn");
    if (!running) startBtn.disabled = true;
    startBtn.dataset.needConfirm = "0";
    updateHeaderContext();
    return;
  }

  if (!running) startBtn.disabled = false;
  const { inTok, outTok } = estimateTokensPerStation(opt);
  let totalDisp = 0, totalUsd = 0, placeholderWarn = 0;
  for (const id of checkedIds) {
    const p = STATE.profiles.find((x) => x.id === id);
    if (!p) continue;
    if (p.is_placeholder) placeholderWarn++;
    const rawCost = (inTok / 1e6) * (p.price_in || 0) + (outTok / 1e6) * (p.price_out || 0);
    totalDisp += convertCurrency(rawCost, p.currency || "RMB", STATE.displayCurrency);
    totalUsd += convertCurrency(rawCost, p.currency || "RMB", "USD");
  }
  const tokK = Math.round((inTok + outTok) * checkedIds.length / 1000);
  const sym = CURRENCY_SYM[STATE.displayCurrency] || "¥";
  const costStr = `${sym}${totalDisp.toFixed(STATE.displayCurrency === "JPY" ? 1 : 3)}`;
  startBtn.dataset.needConfirm = (placeholderWarn > 0 || totalUsd >= 0.15) ? "1" : "0";
  startBtn.dataset.estDisp = costStr;
  startBtn.dataset.phCount = String(placeholderWarn);

  preview.textContent = placeholderWarn > 0
    ? t("preview_with_ph", { ph: placeholderWarn, k: tokK, cost: costStr })
    : t("preview_ready", { n: checkedIds.length, k: tokK, cost: costStr });
  preview.classList.toggle("warn", placeholderWarn > 0 || totalUsd >= 0.15);
  updateHeaderContext();
}

function setPresetActive(preset) {
  STATE.preset = preset;
  document.querySelectorAll(".preset-btn").forEach((b) => {
    const active = b.dataset.preset === preset;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

function applyPreset(preset) {
  setPresetActive(preset);
  const panel = document.getElementById("moduleChecksPanel");
  const compact = document.getElementById("modulesCompactSummary");
  const toggleBtn = document.getElementById("toggleModulesBtn");
  if (preset === "quick") {
    document.getElementById("optSpeed").checked = true;
    if (document.getElementById("optSpeedSamples")) document.getElementById("optSpeedSamples").value = 1;
    document.getElementById("optCache").checked = true;
    document.getElementById("optCacheRounds").value = 3;
    document.getElementById("optTool").checked = true;
    document.getElementById("optConc").checked = true;
    document.getElementById("optConcNum").value = 5;
    document.getElementById("optAudit").checked = true;
    document.getElementById("optAgentic").checked = false;
    document.querySelectorAll(".needle-chk").forEach((c) => { c.checked = c.value === "16"; });
    panel.classList.add("hidden"); compact.classList.remove("hidden"); toggleBtn.textContent = t("btn_expand_mod");
  } else if (preset === "deep") {
    document.getElementById("optSpeed").checked = true;
    if (document.getElementById("optSpeedSamples")) document.getElementById("optSpeedSamples").value = 3;
    document.getElementById("optCache").checked = true;
    document.getElementById("optCacheRounds").value = 5;
    document.getElementById("optTool").checked = true;
    document.getElementById("optConc").checked = true;
    document.getElementById("optConcNum").value = 5;
    document.getElementById("optAudit").checked = true;
    document.getElementById("optAgentic").checked = true;
    document.querySelectorAll(".needle-chk").forEach((c) => { c.checked = c.value === "32" || c.value === "64"; });
    panel.classList.add("hidden"); compact.classList.remove("hidden"); toggleBtn.textContent = t("btn_expand_mod");
  } else {
    panel.classList.remove("hidden"); compact.classList.add("hidden"); toggleBtn.textContent = t("btn_collapse_mod");
  }
  updateBenchCostPreview();
}

function renderScoreBar(score) {
  const val = Number(score || 0);
  const cls = val >= 85 ? "good" : (val < 60 ? "bad" : "");
  return `<span class="score-cell"><span class="score-bar" aria-hidden="true"><span class="score-bar-fill ${cls}" style="width:${Math.min(100, val)}%"></span></span><strong>${val}</strong></span>`;
}

function renderCacheMicroBars(rounds, status) {
  if (!rounds || !rounds.length) return statusTag(status);
  const bars = rounds.map((pct, i) => {
    const h = Math.max(15, Math.min(100, Math.round(pct)));
    const cls = i === 0 ? "" : (pct >= 80 ? "hi" : (pct >= 35 ? "mid" : "lo"));
    return `<span class="cache-bar-col ${cls}" style="height:${h}%;--bar-idx:${i}" title="R${i + 1}: ${pct}%"></span>`;
  }).join("");
  return `<div><span class="cache-inline"><span class="cache-bars" aria-hidden="true">${bars}</span>${statusTag(status)}</span><div class="sub-meta">${rounds.map((x) => `${Math.round(x)}%`).join("→")}</div></div>`;
}

function selectBenchRun(id, switchToDiag = true) {
  STATE.benchInspectingId = id;
  const r = STATE.benchResults.find((x) => x.id === id) || null;
  const panel = document.getElementById("benchDiagPanel");
  panel.innerHTML = renderRunInspectorHTML(r, "bench");
  const scoreEl = panel.querySelector("[data-count-score]");
  if (scoreEl && r) animateCountUp(scoreEl, Number(scoreEl.dataset.countScore), { duration: 280 });
  document.getElementById("benchJsonBox").textContent = r ? JSON.stringify({ summary: r.summary, details: r.details }, null, 2) : "-";
  document.querySelectorAll("#benchResultsBody tr[data-run-id]").forEach((tr) => {
    tr.classList.toggle("selected-row", Number(tr.dataset.runId) === id);
  });
  if (switchToDiag && r) setInspectorTab("bench", "diag");
}

function renderBenchResults(results) {
  STATE.benchResults = results || [];
  const tbody = document.getElementById("benchResultsBody");
  const exportBtn = document.getElementById("exportCurrentBtn");
  const pngBtn = document.getElementById("benchScorecardBtn");
  if (!STATE.benchResults.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${esc(t("empty_bench_results"))}</td></tr>`;
    exportBtn.disabled = true;
    if (pngBtn) pngBtn.disabled = true;
    selectBenchRun(null, false);
    return;
  }
  STATE.currentBatchRunIds = STATE.benchResults.map((r) => r.id);
  exportBtn.disabled = false;
  if (pngBtn) pngBtn.disabled = false;
  const bestScore = Math.max(...STATE.benchResults.map((r) => (r.summary || {}).overall_score || 0));

  if (!STATE.benchResults.some((x) => x.id === STATE.benchInspectingId)) {
    const flaky = STATE.benchResults.find((x) => x.summary?.cache_status === "FLAKY" || x.summary?.cache_status === "NO_CACHE");
    STATE.benchInspectingId = (flaky || STATE.benchResults[0]).id;
  }

  tbody.innerHTML = STATE.benchResults.map((r) => {
    const s = r.summary || {};
    const c = s.cost_estimate || {};
    let costHtml = `<span class="muted">${esc(t("price_unset"))}</span>`;
    if (c.has_price) {
      const prem = c.ideal_100m > 0 ? Math.round((c.effective_100m - c.ideal_100m) / c.ideal_100m * 100) : 0;
      const premTxt = prem > 5 ? ` · +${prem}%` : "";
      costHtml = `<strong>${fmtDisplayCost(c.effective_100m, c.currency)}</strong><div class="sub-meta">${esc(t("cost_ideal_prefix"))} ${fmtDisplayCost(c.ideal_100m, c.currency)}${premTxt}</div>`;
    }
    const isBest = STATE.benchResults.length > 1 && (s.overall_score || 0) === bestScore;
    const isSel = r.id === STATE.benchInspectingId;
    return `
      <tr class="clickable-row ${isBest ? "best-row" : ""} ${isSel ? "selected-row" : ""}" data-run-id="${r.id}">
        <td class="col-station"><strong>${esc(r.profile_name)}</strong>${isBest ? " " + tagHtml(t("badge_top"), "accent") : ""}<div class="sub-meta">${esc(r.model)}</div></td>
        <td class="num">${renderScoreBar(s.overall_score)}</td>
        <td class="num nowrap">${s.ttfb != null ? fmtNum(s.ttfb, 2) + "s" : "-"} / ${s.tps != null ? fmtNum(s.tps, 1) : "-"}</td>
        <td>${renderCacheMicroBars(s.cache_rounds, s.cache_status)}</td>
        <td class="num nowrap">${costHtml}</td>
      </tr>`;
  }).join("");

  selectBenchRun(STATE.benchInspectingId, false);
}

async function pollBenchmark() {
  try {
    const st = await callApi("get_benchmark_status");
    const logs = st.logs || [];
    const logBox = document.getElementById("benchLogBox");
    if (logs.length > STATE.renderedLogCount) {
      const delta = logs.slice(STATE.renderedLogCount).join("\n") + "\n";
      if (STATE.renderedLogCount === 0) logBox.textContent = delta;
      else logBox.appendChild(document.createTextNode(delta));
      STATE.renderedLogCount = logs.length;
      logBox.scrollTop = logBox.scrollHeight;
    }

    document.getElementById("benchCommandBand").classList.toggle("is-running", Boolean(st.running));
    document.getElementById("benchProgressLabel").textContent = `${st.progress} / ${st.total}`;
    document.getElementById("benchStatusText").textContent = st.running
      ? t("status_running", { sec: fmtNum(st.elapsed, 0), name: st.current_name || "...", done: st.progress, total: st.total })
      : (st.cancelled ? t("status_aborted") : t("status_done"));

    const results = st.results || [];
    if (results.length > STATE.renderedResultCount) { renderBenchResults(results); STATE.renderedResultCount = results.length; }

    if (!st.running) {
      clearInterval(STATE.benchPollTimer);
      STATE.benchPollTimer = null;
      document.getElementById("benchCommandBand").classList.remove("is-running");
      document.getElementById("stopBenchBtn").classList.add("hidden");
      updateBenchCostPreview();
      STATE.runs = await callApi("list_runs", STATE.historyFilter);
      renderHistory();
      if (results.length) selectBenchRun(STATE.benchInspectingId || results[0].id, true);
      if (st.error) showToast(st.error, true);
    }
  } catch (err) {
    clearInterval(STATE.benchPollTimer);
    STATE.benchPollTimer = null;
    document.getElementById("benchCommandBand").classList.remove("is-running");
    document.getElementById("stopBenchBtn").classList.add("hidden");
    updateBenchCostPreview();
    showToast(String(err), true);
  }
}

// ---------------- View 03: Blind Arena ----------------

function getActiveBuiltinPrompts() { return STATE.blindPromptsByLang[STATE.lang] || STATE.blindPromptsByLang["zh-CN"] || []; }

function renderBlindPrompts() {
  const sel = document.getElementById("blindPresetSelect");
  const prevVal = sel.value;
  const builtins = getActiveBuiltinPrompts();
  let html = builtins.map((p, idx) => `<option value="b:${idx}">${esc(p.title)}</option>`).join("");
  if (STATE.customPrompts.length) html += STATE.customPrompts.map((cp) => `<option value="c:${cp.id}">[Saved] ${esc(cp.title)}</option>`).join("");
  html += `<option value="custom">${STATE.lang === "en" ? "Custom..." : "自定义..."}</option>`;
  sel.innerHTML = html;
  if (prevVal && [...sel.options].some((o) => o.value === prevVal)) sel.value = prevVal;
  else if (builtins.length) sel.value = "b:0";
  syncBlindPromptSelection();
}

function syncBlindPromptSelection() {
  const val = document.getElementById("blindPresetSelect").value;
  document.getElementById("delCustomPromptBtn").classList.toggle("hidden", !val.startsWith("c:"));
  if (val.startsWith("b:")) {
    const p = getActiveBuiltinPrompts()[Number(val.slice(2))];
    if (p) document.getElementById("blindPromptInput").value = p.prompt;
  } else if (val.startsWith("c:")) {
    const cp = STATE.customPrompts.find((x) => x.id === Number(val.slice(2)));
    if (cp) document.getElementById("blindPromptInput").value = cp.prompt;
  }
}

function renderBlindResult() {
  const b = STATE.activeBlind;
  if (!b) return;
  const masked = b.blind_mode && !STATE.revealedBlind;
  document.getElementById("blindALabel").textContent = masked ? t("blind_masked_a") : b.left_name;
  document.getElementById("blindAModel").textContent = masked ? "" : ` · ${b.left_model}`;
  document.getElementById("blindBLabel").textContent = masked ? t("blind_masked_b") : b.right_name;
  document.getElementById("blindBModel").textContent = masked ? "" : ` · ${b.right_model}`;

  const fmtM = (r) => r.ok ? `TTFB ${fmtNum(r.ttfb, 2)}s · ${fmtNum(r.tps, 1)} t/s · ${r.output_tokens} tok` : `FAIL: ${r.error}`;
  document.getElementById("blindAMetrics").textContent = fmtM(b.left);
  document.getElementById("blindBMetrics").textContent = fmtM(b.right);
  document.getElementById("blindAOutput").innerHTML = b.left.ok ? renderSafeMarkdown(b.left.text) : `<p class="tag tag-fail">${esc(b.left.error)}</p>`;
  document.getElementById("blindBOutput").innerHTML = b.right.ok ? renderSafeMarkdown(b.right.text) : `<p class="tag tag-fail">${esc(b.right.error)}</p>`;

  const diffStrip = document.getElementById("blindDiffStrip");
  if (b.left.ok && b.right.ok) {
    const ttfbDiff = b.left.ttfb < b.right.ttfb ? `TTFB: A -${Math.round((1 - b.left.ttfb / b.right.ttfb) * 100)}%` : `TTFB: B -${Math.round((1 - b.right.ttfb / b.left.ttfb) * 100)}%`;
    const tpsDiff = b.left.tps >= b.right.tps ? `TPS: A +${Math.round((b.left.tps / Math.max(b.right.tps, 0.1) - 1) * 100)}%` : `TPS: B +${Math.round((b.right.tps / Math.max(b.left.tps, 0.1) - 1) * 100)}%`;
    diffStrip.innerHTML = `${tagHtml(t("blind_speed_tag"), "accent")} <span class="mono">${esc(ttfbDiff)}</span> · <span class="mono">${esc(tpsDiff)}</span>`;
    diffStrip.classList.remove("hidden");
  } else diffStrip.classList.add("hidden");

  document.getElementById("revealBlindBtn").classList.toggle("hidden", !masked);
  const voted = Boolean(b.winner);
  document.querySelectorAll(".vote-btn").forEach((btn) => { btn.disabled = voted; });
  const cols = document.querySelectorAll(".blind-col");
  cols[0]?.classList.toggle("winner-col", voted && b.winner === b.left_name);
  cols[1]?.classList.toggle("winner-col", voted && b.winner === b.right_name);
}

function renderBlindHistory() {
  document.getElementById("blindHistCount").textContent = STATE.blindHistory.length;
  const tbody = document.getElementById("blindHistoryBody");
  const summary = document.getElementById("blindWinSummary");
  if (!STATE.blindHistory.length) {
    summary.textContent = t("blind_no_votes");
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">${esc(t("blind_empty_hist"))}</td></tr>`;
    return;
  }
  const wins = {};
  for (const h of STATE.blindHistory) if (h.winner && h.winner !== "平局" && h.winner !== "Tie") wins[h.winner] = (wins[h.winner] || 0) + 1;
  summary.textContent = Object.entries(wins).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}W`).join(" · ") || "-";
  tbody.innerHTML = STATE.blindHistory.map((h) => `
    <tr>
      <td class="mono muted nowrap">${fmtTime(h.created_at)}</td>
      <td>${esc(h.prompt_title)}</td>
      <td class="mono">${esc(h.left_name)} <span class="muted">vs</span> ${esc(h.right_name)}</td>
      <td>${h.winner ? tagHtml(h.winner, (h.winner === "平局" || h.winner === "Tie") ? "mute" : "accent") : tagHtml(t("blind_unvoted"), "mute")}</td>
    </tr>`).join("");
  updateHeaderContext();
}

async function pollBlind() {
  try {
    const st = await callApi("get_blind_status");
    document.getElementById("blindElapsedLabel").textContent = st.running ? `${fmtNum(st.elapsed, 0)}s` : "";
    if (!st.running) {
      clearInterval(STATE.blindPollTimer); STATE.blindPollTimer = null;
      document.getElementById("runBlindBtn").disabled = false;
      document.getElementById("stopBlindBtn").classList.add("hidden");
      if (st.cancelled) return;
      if (st.error) { showToast(st.error, true); return; }
      STATE.activeBlind = st.result; STATE.revealedBlind = false;
      renderBlindResult();
      const boot = await callApi("get_bootstrap");
      STATE.blindHistory = boot.blind_history || [];
      renderBlindHistory();
    }
  } catch (err) {
    clearInterval(STATE.blindPollTimer); STATE.blindPollTimer = null;
    document.getElementById("runBlindBtn").disabled = false;
    document.getElementById("stopBlindBtn").classList.add("hidden");
    showToast(String(err), true);
  }
}

// ---------------- View 04: History KPI Band & Audit Inspector ----------------

function renderHistoryKpis() {
  const strip = document.getElementById("historyKpiStrip");
  if (!STATE.runs.length) {
    strip.innerHTML = `
      <div class="kpi-cell tilt-card"><div class="kpi-label">${esc(t("kpi_top_score"))}</div><div class="kpi-value">-</div><div class="kpi-sub">${esc(t("kpi_wait_first"))}</div></div>
      <div class="kpi-cell tilt-card"><div class="kpi-label">${esc(t("kpi_min_bill"))}</div><div class="kpi-value">-</div><div class="kpi-sub">${esc(STATE.displayCurrency)}</div></div>
      <div class="kpi-cell tilt-card"><div class="kpi-label">${esc(t("kpi_peak_speed"))}</div><div class="kpi-value">-</div><div class="kpi-sub">-</div></div>
      <div class="kpi-cell tilt-card"><div class="kpi-label">${esc(t("kpi_anomaly"))}</div><div class="kpi-value">0</div><div class="kpi-sub">SQLite</div></div>`;
    return;
  }

  const bestScoreRun = [...STATE.runs].sort((a, b) => ((b.summary?.overall_score || 0) - (a.summary?.overall_score || 0)))[0];
  const pricedRuns = STATE.runs.filter((r) => r.summary?.cost_estimate?.has_price);
  const cheapestRun = pricedRuns.length ? [...pricedRuns].sort((a, b) => costInDisplayCurrency(a.summary.cost_estimate) - costInDisplayCurrency(b.summary.cost_estimate))[0] : null;
  const fastestRun = [...STATE.runs].sort((a, b) => ((b.summary?.tps || 0) - (a.summary?.tps || 0)))[0];
  const flakyRuns = STATE.runs.filter((r) => ["FLAKY", "NO_CACHE"].includes(r.summary?.cache_status || ""));

  const cheapVal = cheapestRun ? fmtDisplayCost(cheapestRun.summary.cost_estimate.effective_100m, cheapestRun.summary.cost_estimate.currency) : "-";
  const coverN = new Set(STATE.runs.map((r) => r.profile_name)).size;
  const anomalyVal = flakyRuns.length ? t("kpi_anomaly_cnt", { n: flakyRuns.length }) : t("kpi_all_green", { n: STATE.runs.length });
  const anomalySub = flakyRuns.length ? `${flakyRuns[0].profile_name} · ${t("kpi_cover", { n: coverN })}` : t("kpi_cover", { n: coverN });

  strip.innerHTML = `
    <div class="kpi-cell tilt-card">
      <div class="kpi-label">${esc(t("kpi_top_score"))}</div>
      <div class="kpi-value"><span id="kpiBestScoreNum">${bestScoreRun.summary?.overall_score ?? 0}</span> <span style="font-size:14px;opacity:0.65">/ 100</span></div>
      <div class="kpi-sub">${esc(bestScoreRun.profile_name)}</div>
    </div>
    <div class="kpi-cell tilt-card">
      <div class="kpi-label">${esc(t("kpi_min_bill"))} (${esc(STATE.displayCurrency)})</div>
      <div class="kpi-value">${cheapVal}</div>
      <div class="kpi-sub">${cheapestRun ? esc(cheapestRun.profile_name) : esc(t("price_unset"))}</div>
    </div>
    <div class="kpi-cell tilt-card">
      <div class="kpi-label">${esc(t("kpi_peak_speed"))}</div>
      <div class="kpi-value"><span id="kpiPeakTpsNum">${fmtNum(fastestRun.summary?.tps, 1)}</span> <span style="font-size:14px;opacity:0.65">t/s</span></div>
      <div class="kpi-sub">${esc(fastestRun.profile_name)}</div>
    </div>
    <div class="kpi-cell tilt-card">
      <div class="kpi-label">${esc(t("kpi_anomaly"))}</div>
      <div class="kpi-value ${flakyRuns.length ? "alert-val" : ""}">${esc(anomalyVal)}</div>
      <div class="kpi-sub">${esc(anomalySub)}</div>
    </div>`;

  animateCountUp(document.getElementById("kpiBestScoreNum"), bestScoreRun.summary?.overall_score ?? 0, { duration: 300 });
  animateCountUp(document.getElementById("kpiPeakTpsNum"), fastestRun.summary?.tps ?? 0, { digits: 1, duration: 340 });
}

function updateSortIndicators() {
  document.querySelectorAll("#view-history th .sort-btn").forEach((btn) => {
    const th = btn.closest("th"), ind = btn.querySelector(".sort-ind");
    if (btn.dataset.sort === STATE.historySort.key) { th.setAttribute("aria-sort", STATE.historySort.asc ? "ascending" : "descending"); ind.textContent = STATE.historySort.asc ? "↑" : "↓"; }
    else { th.setAttribute("aria-sort", "none"); ind.textContent = "⇅"; }
  });
}

function updateHistoryExportButton() {
  const cnt = document.querySelectorAll(".hist-chk:checked").length;
  const btn = document.getElementById("exportSelectedHistoryBtn");
  btn.textContent = t("btn_export_selected", { n: cnt });
  btn.disabled = cnt === 0;
}

function sortRunsList(list) {
  const { key, asc } = STATE.historySort;
  const getVal = (r) => {
    if (key === "created_at") return r.created_at || 0;
    if (key === "overall_score") return r.summary?.overall_score ?? -1;
    if (key === "tps") return r.summary?.tps ?? -1;
    if (key === "cache_avg_hit") return r.summary?.cache_avg_hit ?? -1;
    if (key === "effective_100m") return costInDisplayCurrency(r.summary?.cost_estimate);
    return 0;
  };
  return [...list].sort((a, b) => asc ? getVal(a) - getVal(b) : getVal(b) - getVal(a));
}

function showRunDetail(id) {
  const r = STATE.runs.find((x) => x.id === id) || null;
  STATE.inspectingRunId = r ? r.id : null;
  const panel = document.getElementById("historyDiagPanel");
  panel.innerHTML = renderRunInspectorHTML(r, "history");
  const scoreEl = panel.querySelector("[data-count-score]");
  if (scoreEl && r) animateCountUp(scoreEl, Number(scoreEl.dataset.countScore), { duration: 280 });
  document.getElementById("historyJsonBox").textContent = r ? JSON.stringify({ summary: r.summary, details: r.details }, null, 2) : "-";
  document.getElementById("historyInspectTime").textContent = r ? fmtTime(r.created_at) : "-";
  document.querySelectorAll("#historyTableBody tr[data-run-id]").forEach((tr) => {
    tr.classList.toggle("selected-row", r && Number(tr.dataset.runId) === r.id);
  });
}

function renderHistory() {
  renderHistoryKpis();
  updateSortIndicators();
  const tbody = document.getElementById("historyTableBody");
  if (!STATE.runs.length) {
    tbody.innerHTML = STATE.historyFilter
      ? `<tr><td colspan="8" class="empty-cell">${esc(t("empty_history_match", { q: STATE.historyFilter }))} <button type="button" class="btn-link" data-action="clear-filter">${esc(t("btn_clear_filter"))}</button></td></tr>`
      : `<tr><td colspan="8" class="empty-cell">${esc(t("empty_history"))}</td></tr>`;
    showRunDetail(null); updateHistoryExportButton(); updateHeaderContext(); return;
  }

  const sorted = sortRunsList(STATE.runs);
  if (!STATE.runs.some((x) => x.id === STATE.inspectingRunId)) STATE.inspectingRunId = sorted[0].id;

  tbody.innerHTML = sorted.map((r) => {
    const s = r.summary || {}, c = s.cost_estimate || {};
    const costTxt = c.has_price ? fmtDisplayCost(c.effective_100m, c.currency) : "-";
    const rowCls = STATE.inspectingRunId === r.id ? "selected-row" : "";
    return `
      <tr class="clickable-row ${rowCls}" data-run-id="${r.id}">
        <td><input type="checkbox" class="hist-chk" value="${r.id}" aria-label="${esc(r.profile_name)}" /></td>
        <td class="mono muted nowrap">${fmtTime(r.created_at).replace(" ", "<br/>")}</td>
        <td class="col-station"><strong>${esc(r.profile_name)}</strong><div class="sub-meta">${esc(r.model)}</div></td>
        <td class="num">${renderScoreBar(s.overall_score)}</td>
        <td class="num nowrap">${s.ttfb != null ? fmtNum(s.ttfb, 2) + "s" : "-"} / ${s.tps != null ? fmtNum(s.tps, 1) : "-"}</td>
        <td>${renderCacheMicroBars(s.cache_rounds, s.cache_status)}</td>
        <td class="num nowrap"><strong>${costTxt}</strong></td>
        <td class="num"><div class="row-actions-reveal"><button type="button" class="btn-danger-link" data-action="delete" data-id="${r.id}">${esc(t("btn_delete"))}</button></div></td>
      </tr>`;
  }).join("");

  showRunDetail(STATE.inspectingRunId);
  updateHistoryExportButton();
  updateHeaderContext();
}

// ---------------- View 05: Theme Gallery & Personalization ----------------

function renderThemeGallery() {
  const grid = document.getElementById("themeGalleryGrid");
  if (!grid) return;
  grid.innerHTML = Object.values(window.RB_THEMES).map((th) => {
    const active = th.id === STATE.themePreset ? "active" : "";
    const sw = th.swatches.map((hex) => `<span class="theme-swatch" style="background:${hex}"></span>`).join("");
    return `
      <button type="button" class="theme-card tilt-card ${active}" data-theme-id="${th.id}">
        <div class="theme-swatches">${sw}</div>
        <div class="theme-card-name">${esc(th.name[STATE.lang] || th.name["zh-CN"])}</div>
        <div class="theme-card-desc">${esc(th.desc[STATE.lang] || th.desc["zh-CN"])}</div>
      </button>`;
  }).join("");
}

function syncCustomThemeInputs() {
  const cfg = STATE.customTheme || {};
  const computedAccent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#C94A22";
  document.getElementById("setAccentColor").value = cfg.accent && /^#[0-9a-f]{6}$/i.test(cfg.accent) ? cfg.accent : (computedAccent.startsWith("#") ? computedAccent : "#C94A22");
  document.getElementById("setAccentHex").textContent = cfg.accent ? cfg.accent.toUpperCase() : "Preset";
  document.getElementById("setRadiusSelect").value = cfg.radius || "2px";
  document.getElementById("setDensitySelect").value = cfg.density || "standard";
  document.getElementById("setFontSizeSelect").value = String(cfg.font_size || 14);
  document.getElementById("setMonoFontSelect").value = cfg.mono_font || "cascadia";
  document.getElementById("setBgLightHex").value = cfg.bg_light || "";
  document.getElementById("setBgDarkHex").value = cfg.bg_dark || "";
}

function syncPersonalizationInputs() {
  const w = STATE.scoringWeights;
  document.getElementById("wSpeed").value = w.speed;
  document.getElementById("wCache").value = w.cache;
  document.getElementById("wTool").value = w.tool;
  document.getElementById("wConc").value = w.concurrency;
  document.getElementById("wAudit").value = w.audit;
  document.getElementById("wNeedle").value = w.needle;
  updateWeightSumReadout();

  const m = STATE.trafficMix;
  document.getElementById("mixIn").value = m.fresh_in;
  document.getElementById("mixOut").value = m.output;
  document.getElementById("mixCW").value = m.cache_write;
  document.getElementById("mixCR").value = m.cache_reusable;

  document.getElementById("fxRmb").value = STATE.fxRates.RMB ?? 7.2;
  document.getElementById("fxEur").value = STATE.fxRates.EUR ?? 0.92;
  document.getElementById("fxJpy").value = STATE.fxRates.JPY ?? 155;
  renderMethodHelpBox();
}

function updateWeightSumReadout() {
  const sum = ["wSpeed", "wCache", "wTool", "wConc", "wAudit", "wNeedle"].reduce((a, id) => a + Math.max(0, Number(document.getElementById(id).value || 0)), 0);
  document.getElementById("weightSumLabel").textContent = `Sum: ${sum} → 100`;
}

async function handleExportResult(res, mime = "text/plain;charset=utf-8") {
  if (!res.ok) { showToast(res.error || "Export failed", true); return; }
  if (res.path) showToast(t("toast_exported", { name: res.path }), false, res.path);
  else if (res.content != null) { triggerBrowserDownload(res.filename || "relaybench_export.txt", res.content, mime); showToast(t("toast_exported", { name: res.filename || "download" })); }
}

// ---------------- Event Bindings ----------------

function stepRowSelection(delta) {
  if (STATE.currentView === "bench" && STATE.benchResults.length) {
    const idx = STATE.benchResults.findIndex((r) => r.id === STATE.benchInspectingId);
    const next = Math.max(0, Math.min(STATE.benchResults.length - 1, (idx < 0 ? 0 : idx) + delta));
    selectBenchRun(STATE.benchResults[next].id, true);
  } else if (STATE.currentView === "history" && STATE.runs.length) {
    const sorted = sortRunsList(STATE.runs);
    const idx = sorted.findIndex((r) => r.id === STATE.inspectingRunId);
    const next = Math.max(0, Math.min(sorted.length - 1, (idx < 0 ? 0 : idx) + delta));
    showRunDetail(sorted[next].id);
  }
}

function bindEvents() {
  initGlobalTiltDelegation();

  document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
  document.querySelectorAll(".itab").forEach((b) => b.addEventListener("click", () => setInspectorTab(b.dataset.scope, b.dataset.tab)));
  document.querySelectorAll(".stab").forEach((b) => b.addEventListener("click", () => switchSettingsTab(b.dataset.stab)));

  // Global keyboard shortcuts (Ctrl+K, Ctrl+1..5, Ctrl+Enter, ↑/↓ row nav, Esc)
  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    const inInput = tag === "input" || tag === "textarea" || tag === "select";

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (STATE.cmdOpen) closeCmdPalette(); else openCmdPalette();
      return;
    }

    if (STATE.cmdOpen) {
      if (e.key === "Escape") { e.preventDefault(); closeCmdPalette(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); STATE.cmdActiveIdx = Math.min(STATE.cmdItems.length - 1, STATE.cmdActiveIdx + 1); renderCmdList(document.getElementById("cmdSearchInput").value); }
      else if (e.key === "ArrowUp") { e.preventDefault(); STATE.cmdActiveIdx = Math.max(0, STATE.cmdActiveIdx - 1); renderCmdList(document.getElementById("cmdSearchInput").value); }
      else if (e.key === "Enter") { e.preventDefault(); execCmdAt(STATE.cmdActiveIdx); }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      if (e.key === "Enter") {
        if (isDrawerOpen()) { e.preventDefault(); document.getElementById("profileForm").requestSubmit(); }
        else if (STATE.currentView === "blind" && !document.getElementById("runBlindBtn").disabled) { e.preventDefault(); document.getElementById("runBlindBtn").click(); }
        return;
      }
      if (isDrawerOpen()) return;
      const map = { "1": "profiles", "2": "bench", "3": "blind", "4": "history", "5": "settings" };
      if (map[e.key]) { e.preventDefault(); switchView(map[e.key]); }
    } else if (e.key === "Escape" && isDrawerOpen()) {
      requestCloseEditorDrawer();
    } else if (!inInput && !isDrawerOpen() && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      if (STATE.currentView === "bench" || STATE.currentView === "history") {
        e.preventDefault();
        stepRowSelection(e.key === "ArrowDown" ? 1 : -1);
      }
    }
  });

  // Command palette UI events
  document.getElementById("cmdOpenBtn").addEventListener("click", openCmdPalette);
  document.getElementById("cmdBackdrop").addEventListener("click", closeCmdPalette);
  document.getElementById("cmdSearchInput").addEventListener("input", (e) => { STATE.cmdActiveIdx = 0; renderCmdList(e.target.value); });
  document.getElementById("cmdList").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cmd-idx]");
    if (btn) execCmdAt(Number(btn.dataset.cmdIdx));
  });

  document.getElementById("toastCloseBtn").addEventListener("click", () => document.getElementById("toastBar").classList.add("hidden"));
  document.getElementById("toastOpenDirBtn").addEventListener("click", async () => { if (STATE.lastExportPath) await callApi("open_path", STATE.lastExportPath); });

  // Topbar: Proxy, 1-click Mode Cycle, Language
  document.getElementById("proxyModeSelect").addEventListener("change", async (e) => {
    const mode = e.target.value, isCustom = mode === "custom";
    document.getElementById("customProxyInput").classList.toggle("hidden", !isCustom);
    document.getElementById("saveProxyBtn").classList.toggle("hidden", !isCustom);
    if (!isCustom) { const res = await callApi("save_settings", { proxy_mode: mode }); if (res.ok) { STATE.settings = res.settings; updateHeaderContext(); } }
  });
  document.getElementById("saveProxyBtn").addEventListener("click", async () => {
    const custom = document.getElementById("customProxyInput").value.trim();
    if (!/^(https?|socks5h?):\/\/\S+$/i.test(custom)) { showToast("Invalid proxy URL", true); return; }
    const res = await callApi("save_settings", { proxy_mode: "custom", custom_proxy: custom });
    if (res.ok) { STATE.settings = res.settings; showToast(`Proxy: ${custom}`); updateHeaderContext(); }
  });

  document.getElementById("themeModeCycleBtn").addEventListener("click", async () => {
    const order = ["auto", "light", "dark"];
    STATE.themeMode = order[(order.indexOf(STATE.themeMode) + 1) % order.length];
    await persistThemeState();
  });
  document.getElementById("themeModeSelect").addEventListener("change", async (e) => {
    STATE.themeMode = e.target.value;
    await persistThemeState();
  });
  document.getElementById("langToggleBtn").addEventListener("click", () => switchLanguage(STATE.lang === "zh-CN" ? "en" : "zh-CN"));

  // View 01: Filters, Tags, Import/Export, Click-to-Copy, Quick Ping, Drawer
  document.querySelectorAll("#profileFilterPills .pill-btn").forEach((b) => {
    b.addEventListener("click", () => {
      STATE.profileFilter = b.dataset.filter;
      document.querySelectorAll("#profileFilterPills .pill-btn").forEach((x) => { const act = x.dataset.filter === STATE.profileFilter; x.classList.toggle("active", act); x.setAttribute("aria-pressed", String(act)); });
      renderProfiles();
    });
  });
  document.getElementById("profileTagFilterBar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tag]");
    if (!btn) return;
    STATE.profileTagFilter = STATE.profileTagFilter === btn.dataset.tag ? "" : btn.dataset.tag;
    renderProfiles();
  });
  document.getElementById("exportProfilesBtn").addEventListener("click", async () => handleExportResult(await callApi("export_profiles_json"), "application/json;charset=utf-8"));
  document.getElementById("importProfilesBtn").addEventListener("click", () => document.getElementById("importProfilesFileInput").click());
  document.getElementById("importProfilesFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const text = await file.text(); e.target.value = "";
    const res = await callApi("import_profiles_json", text);
    if (res.ok) { STATE.profiles = res.profiles; renderProfiles(); showToast(t("toast_imported_profiles", { n: res.imported })); }
    else showToast(res.error, true);
  });

  document.getElementById("newProfileBtn").addEventListener("click", () => { resetProfileForm(); openEditorDrawer("new"); });
  document.getElementById("closeEditorBtn").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("cancelEditBtn").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("editorBackdrop").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("pfProviderPreset").addEventListener("change", (e) => applyProviderPreset(e.target.value));
  document.getElementById("pfAllowEmptyKey").addEventListener("change", toggleAllowEmptyKeyUI);
  document.getElementById("toggleKeyVisBtn").addEventListener("click", (e) => {
    const inp = document.getElementById("pfApiKey"), showing = inp.type === "text";
    inp.type = showing ? "password" : "text"; e.target.textContent = showing ? t("btn_show") : t("btn_hide");
  });

  document.getElementById("profilesTableBody").addEventListener("click", (e) => {
    const copyEl = e.target.closest(".copyable");
    if (copyEl) { copyTextWithFeedback(copyEl.dataset.copy); return; }
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === "ping") quickPingStation(id, btn);
    else if (btn.dataset.action === "config") openConfigModal(id);
    else if (btn.dataset.action === "edit") loadProfileIntoForm(id, false);
    else if (btn.dataset.action === "clone") loadProfileIntoForm(id, true);
    else if (btn.dataset.action === "delete") {
      armDeleteButton(btn, async () => {
        const res = await callApi("delete_profile", id);
        if (res.ok) { STATE.profiles = res.profiles; renderProfiles(); showToast(t("toast_deleted_profile")); }
      });
    }
  });

  document.getElementById("fetchModelsBtn").addEventListener("click", async () => {
    const hint = document.getElementById("fetchModelsHint");
    hint.textContent = "Fetching...";
    const res = await callApi("fetch_profile_models", {
      id: document.getElementById("pfId").value || STATE.cloneFromId || null,
      protocol: document.getElementById("pfProtocol").value,
      base_url: document.getElementById("pfBaseUrl").value,
      api_key: document.getElementById("pfApiKey").value,
      allow_empty_key: document.getElementById("pfAllowEmptyKey").checked,
      custom_headers: document.getElementById("pfCustomHeaders").value.trim() || "{}",
    });
    if (res.ok) { document.getElementById("fetchedModelsList").innerHTML = res.models.map((m) => `<option value="${esc(m)}"></option>`).join(""); hint.textContent = `${res.models.length} models`; }
    else { hint.textContent = res.error; showToast(res.error, true); }
  });

  document.getElementById("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await callApi("save_profile", {
      id: document.getElementById("pfId").value ? Number(document.getElementById("pfId").value) : null,
      clone_from_id: STATE.cloneFromId,
      name: document.getElementById("pfName").value,
      protocol: document.getElementById("pfProtocol").value,
      currency: document.getElementById("pfCurrency").value,
      base_url: document.getElementById("pfBaseUrl").value,
      allow_empty_key: document.getElementById("pfAllowEmptyKey").checked,
      api_key: document.getElementById("pfApiKey").value,
      model: document.getElementById("pfModel").value,
      tags: document.getElementById("pfTags").value,
      price_in: document.getElementById("pfPriceIn").value || 0,
      price_out: document.getElementById("pfPriceOut").value || 0,
      price_cache_read: document.getElementById("pfPriceCR").value || 0,
      price_cache_write: document.getElementById("pfPriceCW").value || 0,
      timeout_override: document.getElementById("pfTimeoutOverride").value || 0,
      custom_headers: document.getElementById("pfCustomHeaders").value.trim() || "{}",
      notes: document.getElementById("pfNotes").value,
    });
    if (res.ok) { STATE.profiles = res.profiles; forceCloseEditorDrawer(); renderProfiles(); showToast(t("toast_saved_profile")); }
    else showToast(res.error, true);
  });

  // View 02
  document.querySelectorAll(".preset-btn").forEach((b) => b.addEventListener("click", () => applyPreset(b.dataset.preset)));
  document.getElementById("toggleConfigBtn").addEventListener("click", () => toggleConfigTray());
  document.getElementById("toggleMethodHelpBtn").addEventListener("click", () => document.getElementById("methodHelpBox").classList.toggle("hidden"));
  document.getElementById("toggleModulesBtn").addEventListener("click", (e) => {
    const panel = document.getElementById("moduleChecksPanel"), compact = document.getElementById("modulesCompactSummary");
    const hidden = panel.classList.toggle("hidden"); compact.classList.toggle("hidden", !hidden);
    e.target.textContent = hidden ? t("btn_expand_mod") : t("btn_collapse_mod");
  });
  document.getElementById("moduleChecksPanel").addEventListener("change", () => { setPresetActive("custom"); updateBenchCostPreview(); });
  document.getElementById("benchProfileList").addEventListener("change", updateBenchCostPreview);
  document.getElementById("benchTagSelectBar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bench-tag]"); if (!btn) return;
    const tag = btn.dataset.benchTag;
    document.querySelectorAll(".bench-prof-chk").forEach((c) => {
      if ((c.dataset.tags || "").split(",").map((x) => x.trim()).includes(tag) && c.dataset.placeholder === "0") c.checked = true;
    });
    updateBenchCostPreview();
  });
  document.getElementById("selectAllProfilesBtn").addEventListener("click", () => {
    const readyChks = [...document.querySelectorAll('.bench-prof-chk[data-placeholder="0"]')];
    const target = readyChks.length ? readyChks : [...document.querySelectorAll(".bench-prof-chk")];
    const allChecked = target.every((c) => c.checked);
    target.forEach((c) => { c.checked = !allChecked; });
    updateBenchCostPreview();
  });
  document.getElementById("benchResultsBody").addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-run-id]"); if (tr) selectBenchRun(Number(tr.dataset.runId), true);
  });
  document.getElementById("startBenchBtn").addEventListener("click", async () => {
    const btn = document.getElementById("startBenchBtn");
    const ids = [...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value));
    if (!ids.length) return;
    if (btn.dataset.needConfirm === "1" && btn.dataset.armed !== "1") {
      btn.dataset.armed = "1"; btn.classList.add("confirming");
      const ph = Number(btn.dataset.phCount || 0);
      btn.textContent = ph > 0 ? t("confirm_ph_run", { ph }) : t("confirm_high_cost", { cost: btn.dataset.estDisp });
      btn._armTimer = setTimeout(resetBenchConfirmState, 4000);
      return;
    }
    resetBenchConfirmState();
    const res = await callApi("start_benchmark", ids, readBenchOptions());
    if (!res.ok) { showToast(res.error, true); return; }
    STATE.renderedLogCount = 0; STATE.renderedResultCount = 0; STATE.benchResults = []; STATE.benchInspectingId = null;
    document.getElementById("benchLogBox").textContent = "";
    btn.disabled = true;
    document.getElementById("stopBenchBtn").classList.remove("hidden");
    document.getElementById("benchCommandBand").classList.add("is-running");
    toggleConfigTray(true);
    setInspectorTab("bench", "logs");
    document.getElementById("benchResultsBody").innerHTML = `<tr><td colspan="5" class="empty-cell">${esc(t("bench_running_hint"))}</td></tr>`;
    STATE.benchPollTimer = setInterval(pollBenchmark, 450);
  });
  document.getElementById("stopBenchBtn").addEventListener("click", async () => { await callApi("stop_benchmark"); });
  document.getElementById("exportCurrentBtn").addEventListener("click", async () => {
    if (!STATE.currentBatchRunIds.length) return;
    await handleExportResult(await callApi("export_runs", STATE.currentBatchRunIds, document.getElementById("benchExportFmt").value, STATE.lang));
  });

  // View 03
  document.getElementById("blindPresetSelect").addEventListener("change", syncBlindPromptSelection);
  document.getElementById("saveCustomPromptBtn").addEventListener("click", async () => {
    const titleInp = document.getElementById("customPromptTitleInput");
    const promptText = document.getElementById("blindPromptInput").value.trim();
    if (!promptText) { showToast("Prompt is empty", true); return; }
    if (titleInp.classList.contains("hidden")) { titleInp.classList.remove("hidden"); titleInp.value = ""; titleInp.focus(); return; }
    const res = await callApi("save_custom_prompt", { title: titleInp.value.trim() || promptText.slice(0, 28), prompt: promptText });
    if (res.ok) {
      STATE.customPrompts = res.custom_prompts || []; titleInp.classList.add("hidden"); renderBlindPrompts();
      document.getElementById("blindPresetSelect").value = `c:${res.prompt.id}`; syncBlindPromptSelection(); showToast(t("toast_prompt_saved"));
    } else showToast(res.error, true);
  });
  document.getElementById("delCustomPromptBtn").addEventListener("click", async () => {
    const val = document.getElementById("blindPresetSelect").value; if (!val.startsWith("c:")) return;
    const res = await callApi("delete_custom_prompt", Number(val.slice(2)));
    if (res.ok) { STATE.customPrompts = res.custom_prompts || []; renderBlindPrompts(); showToast(t("toast_prompt_deleted")); }
  });
  document.getElementById("runBlindBtn").addEventListener("click", async () => {
    const leftId = Number(document.getElementById("blindLeftSelect").value || 0);
    const rightId = Number(document.getElementById("blindRightSelect").value || 0);
    if (leftId === rightId) { showToast("Pick two different stations", true); return; }
    const sel = document.getElementById("blindPresetSelect");
    const res = await callApi("start_blind_test", {
      left_id: leftId, right_id: rightId, prompt_title: sel.options[sel.selectedIndex]?.textContent || "Custom",
      prompt_text: document.getElementById("blindPromptInput").value.trim(), blind_mode: document.getElementById("blindMaskCheck").checked,
    });
    if (!res.ok) { showToast(res.error, true); return; }
    document.getElementById("runBlindBtn").disabled = true;
    document.getElementById("stopBlindBtn").classList.remove("hidden");
    document.getElementById("blindDiffStrip").classList.add("hidden");
    document.querySelectorAll(".blind-col").forEach((c) => c.classList.remove("winner-col"));
    document.getElementById("blindAOutput").innerHTML = `<p class="muted">Running A...</p>`;
    document.getElementById("blindBOutput").innerHTML = `<p class="muted">Running B...</p>`;
    STATE.blindPollTimer = setInterval(pollBlind, 500);
  });
  document.getElementById("stopBlindBtn").addEventListener("click", async () => { await callApi("stop_blind_test"); });
  document.getElementById("revealBlindBtn").addEventListener("click", () => { STATE.revealedBlind = true; renderBlindResult(); });
  document.querySelectorAll(".vote-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!STATE.activeBlind || STATE.activeBlind.winner) return;
      const side = btn.dataset.side;
      const winnerName = side === "tie" ? t("blind_tie") : (side === "left" ? STATE.activeBlind.left_name : STATE.activeBlind.right_name);
      STATE.activeBlind.winner = winnerName; STATE.revealedBlind = true; renderBlindResult();
      const res = await callApi("vote_blind_winner", STATE.activeBlind.id, winnerName);
      if (res.ok) { STATE.blindHistory = res.blind_history || []; renderBlindHistory(); }
    });
  });

  // View 04
  async function runHistoryFilter() {
    const q = document.getElementById("historyFilterInput").value.trim();
    STATE.historyFilter = q;
    document.getElementById("clearHistoryFilterBtn").classList.toggle("hidden", !q);
    STATE.runs = await callApi("list_runs", q);
    renderHistory();
  }
  document.getElementById("refreshHistoryBtn").addEventListener("click", runHistoryFilter);
  document.getElementById("historyFilterInput").addEventListener("keydown", (e) => { if (e.key === "Enter") runHistoryFilter(); });
  document.getElementById("clearHistoryFilterBtn").addEventListener("click", () => { document.getElementById("historyFilterInput").value = ""; runHistoryFilter(); });
  document.querySelectorAll("#view-history th .sort-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.sort;
      if (STATE.historySort.key === key) STATE.historySort.asc = !STATE.historySort.asc;
      else STATE.historySort = { key, asc: key === "effective_100m" };
      renderHistory();
    });
  });
  document.getElementById("historyCheckAll").addEventListener("change", (e) => { document.querySelectorAll(".hist-chk").forEach((c) => { c.checked = e.target.checked; }); updateHistoryExportButton(); });
  document.getElementById("historyTableBody").addEventListener("change", (e) => { if (e.target.classList.contains("hist-chk")) updateHistoryExportButton(); });
  document.getElementById("historyTableBody").addEventListener("click", (e) => {
    if (e.target.closest("input[type='checkbox']")) return;
    const btn = e.target.closest("button[data-action]");
    if (btn) {
      if (btn.dataset.action === "clear-filter") { document.getElementById("historyFilterInput").value = ""; runHistoryFilter(); return; }
      const id = Number(btn.dataset.id);
      if (btn.dataset.action === "delete") armDeleteButton(btn, async () => { const res = await callApi("delete_run", id); if (res.ok) { STATE.runs = await callApi("list_runs", STATE.historyFilter); renderHistory(); } });
      return;
    }
    const tr = e.target.closest("tr[data-run-id]");
    if (tr) showRunDetail(Number(tr.dataset.runId));
  });
  document.getElementById("exportSelectedHistoryBtn").addEventListener("click", async () => {
    const ids = [...document.querySelectorAll(".hist-chk:checked")].map((c) => Number(c.value));
    if (!ids.length) return;
    await handleExportResult(await callApi("export_runs", ids, document.getElementById("historyExportFmt").value, STATE.lang));
  });

  // View 05
  document.getElementById("themeGalleryGrid").addEventListener("click", async (e) => {
    const card = e.target.closest("button[data-theme-id]"); if (!card) return;
    STATE.themePreset = card.dataset.themeId; delete STATE.customTheme.accent;
    await persistThemeState(); showToast(t("toast_theme_saved"));
  });
  document.getElementById("setAccentColor").addEventListener("input", (e) => { STATE.customTheme.accent = e.target.value; applyCurrentTheme(); });
  document.getElementById("setAccentColor").addEventListener("change", () => persistThemeState());
  document.getElementById("resetAccentBtn").addEventListener("click", async () => { delete STATE.customTheme.accent; delete STATE.customTheme.bg_light; delete STATE.customTheme.bg_dark; await persistThemeState(); showToast(t("toast_theme_saved")); });
  ["setRadiusSelect", "setDensitySelect", "setFontSizeSelect", "setMonoFontSelect"].forEach((id) => {
    document.getElementById(id).addEventListener("change", async () => {
      STATE.customTheme.radius = document.getElementById("setRadiusSelect").value;
      STATE.customTheme.density = document.getElementById("setDensitySelect").value;
      STATE.customTheme.font_size = Number(document.getElementById("setFontSizeSelect").value);
      STATE.customTheme.mono_font = document.getElementById("setMonoFontSelect").value;
      await persistThemeState();
    });
  });
  ["setBgLightHex", "setBgDarkHex"].forEach((id) => {
    document.getElementById(id).addEventListener("change", async () => {
      const l = document.getElementById("setBgLightHex").value.trim(), d = document.getElementById("setBgDarkHex").value.trim();
      if (l) STATE.customTheme.bg_light = l; else delete STATE.customTheme.bg_light;
      if (d) STATE.customTheme.bg_dark = d; else delete STATE.customTheme.bg_dark;
      await persistThemeState();
    });
  });
  document.getElementById("exportThemeBtn").addEventListener("click", () => {
    const payload = { schema: "relaybench.theme.v1", theme_preset: STATE.themePreset, theme_mode: STATE.themeMode, custom_theme: STATE.customTheme };
    triggerBrowserDownload(`relaybench_theme_${STATE.themePreset}.json`, JSON.stringify(payload, null, 2), "application/json");
    showToast(t("toast_exported", { name: `relaybench_theme_${STATE.themePreset}.json` }));
  });
  document.getElementById("importThemeBtn").addEventListener("click", () => document.getElementById("importThemeFileInput").click());
  document.getElementById("importThemeFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    try {
      const obj = JSON.parse(await file.text()); e.target.value = "";
      if (obj.theme_preset && window.RB_THEMES[obj.theme_preset]) STATE.themePreset = obj.theme_preset;
      if (["auto", "light", "dark"].includes(obj.theme_mode)) STATE.themeMode = obj.theme_mode;
      if (obj.custom_theme && typeof obj.custom_theme === "object") STATE.customTheme = obj.custom_theme;
      await persistThemeState(); showToast(t("toast_theme_saved"));
    } catch (err) { showToast(`Invalid Theme JSON: ${err}`, true); }
  });
  document.getElementById("setWorkloadSelect").addEventListener("change", (e) => {
    STATE.workloadPreset = e.target.value;
    const preset = window.RB_WORKLOAD_PRESETS[STATE.workloadPreset];
    if (preset) { STATE.scoringWeights = Object.assign({}, preset.weights); STATE.trafficMix = Object.assign({}, preset.traffic_mix); syncPersonalizationInputs(); }
  });
  document.querySelectorAll(".weight-inp, .mix-inp").forEach((el) => el.addEventListener("input", () => { STATE.workloadPreset = "custom"; document.getElementById("setWorkloadSelect").value = "custom"; updateWeightSumReadout(); }));
  document.getElementById("savePersonalBtn").addEventListener("click", async () => {
    STATE.displayCurrency = document.getElementById("setDisplayCurrency").value;
    STATE.fxRates = { USD: 1.0, RMB: Math.max(0.01, Number(document.getElementById("fxRmb").value || 7.2)), EUR: Math.max(0.01, Number(document.getElementById("fxEur").value || 0.92)), JPY: Math.max(0.1, Number(document.getElementById("fxJpy").value || 155)) };
    STATE.scoringWeights = { speed: Math.max(0, Number(document.getElementById("wSpeed").value || 0)), cache: Math.max(0, Number(document.getElementById("wCache").value || 0)), tool: Math.max(0, Number(document.getElementById("wTool").value || 0)), concurrency: Math.max(0, Number(document.getElementById("wConc").value || 0)), audit: Math.max(0, Number(document.getElementById("wAudit").value || 0)), needle: Math.max(0, Number(document.getElementById("wNeedle").value || 0)) };
    STATE.trafficMix = { fresh_in: Math.max(0, Number(document.getElementById("mixIn").value || 0)), output: Math.max(0, Number(document.getElementById("mixOut").value || 0)), cache_write: Math.max(0, Number(document.getElementById("mixCW").value || 0)), cache_reusable: Math.max(0, Number(document.getElementById("mixCR").value || 0)) };
    const res = await callApi("save_settings", {
      display_currency: STATE.displayCurrency, fx_rates_json: JSON.stringify(STATE.fxRates),
      workload_preset: STATE.workloadPreset, scoring_weights_json: JSON.stringify(STATE.scoringWeights),
      traffic_mix_json: JSON.stringify(STATE.trafficMix), timeout_sec: String(Math.max(15, Math.min(600, Number(document.getElementById("setGlobalTimeout").value || 90)))),
    });
    if (res.ok) { STATE.settings = res.settings; renderMethodHelpBox(); updateBenchCostPreview(); renderBenchResults(STATE.benchResults); renderHistory(); updateHeaderContext(); showToast(t("toast_personal_saved")); }
  });
  document.getElementById("resetPersonalBtn").addEventListener("click", () => {
    STATE.workloadPreset = "coding_agent"; STATE.displayCurrency = "RMB";
    STATE.fxRates = { USD: 1.0, RMB: 7.2, EUR: 0.92, JPY: 155.0 };
    STATE.scoringWeights = Object.assign({}, window.RB_WORKLOAD_PRESETS.coding_agent.weights);
    STATE.trafficMix = Object.assign({}, window.RB_WORKLOAD_PRESETS.coding_agent.traffic_mix);
    document.getElementById("setWorkloadSelect").value = "coding_agent";
    document.getElementById("setDisplayCurrency").value = "RMB";
    document.getElementById("setGlobalTimeout").value = 90;
    syncPersonalizationInputs(); document.getElementById("savePersonalBtn").click();
  });
}

let _eventsBound = false;
let _booted = false;
async function initApp() {
  if (_booted) return;
  if (!_eventsBound) { _eventsBound = true; bindEvents(); }
  const data = await callApi("get_bootstrap");
  _booted = true;
  STATE.runtimeMode = data.runtime_mode || (window.pywebview ? "desktop" : "web");
  STATE.settings = data.settings || {};
  STATE.profiles = data.profiles || [];
  STATE.runs = data.runs || [];
  STATE.blindPromptsByLang = data.blind_prompts_by_lang || { "zh-CN": data.blind_prompts || [], en: data.blind_prompts || [] };
  STATE.customPrompts = data.custom_prompts || [];
  STATE.blindHistory = data.blind_history || [];

  renderSettingsState();
  initV140Features();
  applyLanguageUI(detectInitialLang(STATE.settings.language));
  applyPreset("quick");
}

// ==================== v1.4.0 Modules: Ping All, Pricing Helper, Config Export, Local Detect, Scorecard PNG, Trend SVG, Diff & Watch ====================

async function pingAllStations() {
  const btn = document.getElementById("pingAllBtn");
  if (btn) { btn.disabled = true; btn.textContent = "⚡ ..."; }
  try {
    const res = await callApi("quick_ping_all", null);
    if (res && res.ok) {
      for (const [pid, r] of Object.entries(res.results || {})) {
        STATE.pingResults[Number(pid)] = r;
      }
      renderProfiles();
      const vals = Object.values(res.results || {});
      const okCnt = vals.filter((x) => x.ok).length;
      showToast(STATE.lang === "en" ? `Pinged ${vals.length} stations (${okCnt} online)` : `已并发探活 ${vals.length} 个站点（${okCnt} 在线）`);
    }
  } catch (err) {
    showToast(`Ping All failed: ${err}`, true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = t("btn_ping_all"); }
  }
}

function initPriceHelper() {
  const sel = document.getElementById("pfPriceRefSelect");
  if (!sel || !window.RB_PRICING) return;
  sel.innerHTML = `<option value="">-- Official Ref --</option>` + window.RB_PRICING.catalog.map((c) =>
    `<option value="${esc(c.id)}">${esc(c.label)} ($${c.in}/$${c.out})</option>`
  ).join("");
  document.getElementById("pfModel")?.addEventListener("input", (e) => {
    const m = window.RB_PRICING.match(e.target.value);
    if (m) sel.value = m.id;
  });
  document.getElementById("applyRefPriceBtn")?.addEventListener("click", () => {
    const refId = sel.value || window.RB_PRICING.match(document.getElementById("pfModel").value)?.id;
    const item = window.RB_PRICING.catalog.find((x) => x.id === refId);
    if (!item) { showToast(STATE.lang === "en" ? "Select a reference model first" : "请先选择官方参考模型", true); return; }
    const mult = Number(document.getElementById("pfPriceMult").value || 1);
    const mode = document.getElementById("pfPriceModeSelect").value || "usd";
    const fx = Number(STATE.fxRates.RMB || 7.2);
    const res = window.RB_PRICING.calc(item, mult, mode, fx);
    if (!res) return;
    document.getElementById("pfCurrency").value = res.currency;
    document.getElementById("pfPriceIn").value = res.price_in;
    document.getElementById("pfPriceOut").value = res.price_out;
    document.getElementById("pfPriceCR").value = res.price_cache_read;
    document.getElementById("pfPriceCW").value = res.price_cache_write;
    showToast(`${item.label} ×${mult} → ${res.currency}`);
  });
}

async function openConfigModal(profileId) {
  STATE.configModalProfileId = profileId;
  STATE.configModalTarget = "claude_code";
  const p = STATE.profiles.find((x) => x.id === profileId);
  document.getElementById("configModalTitle").textContent = p ? `${p.name} · Config` : "Config";
  document.getElementById("configIncludeSecretChk").checked = false;
  document.querySelectorAll("#configTargetPills .pill-btn").forEach((b) => b.classList.toggle("active", b.dataset.target === "claude_code"));
  document.getElementById("configModalBackdrop").classList.remove("hidden");
  document.getElementById("configModal").classList.remove("hidden");
  await refreshConfigSnippet();
}

async function refreshConfigSnippet() {
  if (!STATE.configModalProfileId) return;
  const inc = document.getElementById("configIncludeSecretChk").checked;
  const res = await callApi("get_config_snippet", STATE.configModalProfileId, STATE.configModalTarget, inc);
  if (res.ok) {
    document.getElementById("configFilenameHint").textContent = res.filename;
    document.getElementById("configSnippetPre").textContent = res.content;
  } else {
    showToast(res.error || "Failed", true);
  }
}

function closeConfigModal() {
  document.getElementById("configModalBackdrop").classList.add("hidden");
  document.getElementById("configModal").classList.add("hidden");
}

async function openDetectModal() {
  document.getElementById("detectModalBackdrop").classList.remove("hidden");
  document.getElementById("detectModal").classList.remove("hidden");
  const listEl = document.getElementById("detectCandidatesList");
  const impBtn = document.getElementById("importDetectedBtn");
  listEl.innerHTML = `<div class="muted mono">Scanning ~/.claude, ~/.codex, .env ...</div>`;
  impBtn.disabled = true;
  const res = await callApi("detect_local_configs");
  const items = (res && res.candidates) || [];
  if (!items.length) {
    listEl.innerHTML = `<div class="muted">${STATE.lang === "en" ? "No local Claude Code / Codex / .env configs detected." : "未在本机检测到 Claude Code / Codex / .env 配置。"}</div>`;
    return;
  }
  listEl.innerHTML = items.map((c) => `
    <label class="detect-item">
      <input type="checkbox" class="detect-chk" value="${c.index}" checked />
      <div style="min-width:0;">
        <strong>${esc(c.name)}</strong> <span class="tag tag-mute">${esc(PROTO_LABELS[c.protocol] || c.protocol)}</span>
        <div class="sub-meta">${esc(c.source)} · ${esc(c.model)}</div>
        <div class="sub-meta">${esc(c.base_url)} · Key: ${esc(c.api_key_masked)}</div>
      </div>
    </label>`).join("");
  impBtn.disabled = false;
}

function closeDetectModal() {
  document.getElementById("detectModalBackdrop").classList.add("hidden");
  document.getElementById("detectModal").classList.add("hidden");
}

async function exportScorecardPng(runs) {
  if (!runs || !runs.length) { showToast(STATE.lang === "en" ? "No runs to render" : "暂无可生成战报的记录", true); return; }
  if (!window.RB_SCORECARD) return;
  const th = window.RB_THEMES[STATE.themePreset];
  const themeName = th ? (th.name[STATE.lang] || th.name["zh-CN"]) : STATE.themePreset;
  const dataUrl = window.RB_SCORECARD.renderDataUrl(runs, {
    lang: STATE.lang,
    themeName,
    fmtCost: (amt, cur) => fmtDisplayCost(amt, cur),
  });
  if (!dataUrl) return;
  const fname = `relaybench_scorecard_${new Date().toISOString().slice(0, 10)}.png`;
  if (STATE.runtimeMode === "desktop" && window.pywebview?.api?.save_scorecard_png) {
    const res = await callApi("save_scorecard_png", dataUrl, fname);
    if (res.ok && res.path) showToast(t("toast_exported", { name: res.path }), false, res.path);
    else if (res.error && res.error !== "Cancelled") showToast(res.error, true);
  } else {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 200);
    showToast(t("toast_exported", { name: fname }));
  }
}

function setHistoryMode(mode) {
  STATE.historyMode = mode;
  document.querySelectorAll("#historyModePills .pill-btn").forEach((b) => {
    const active = b.dataset.hmode === mode;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  document.getElementById("historyLedgerSplit").classList.toggle("hidden", mode !== "ledger");
  document.getElementById("historyTrendPanel").classList.toggle("hidden", mode !== "trend");
  document.getElementById("historyDiffPanel").classList.toggle("hidden", mode !== "diff");
  if (mode === "trend") renderHistoryTrend();
  if (mode === "diff") renderHistoryDiff();
}

async function renderHistoryTrend() {
  const sel = document.getElementById("trendStationSelect");
  const wrap = document.getElementById("trendSvgWrap");
  const meta = document.getElementById("trendMetaSummary");
  const names = [...new Set(STATE.runs.map((r) => r.profile_name))];
  if (!names.length) {
    sel.innerHTML = `<option value="">-</option>`;
    wrap.innerHTML = `<div class="empty-cell">${esc(t("empty_history"))}</div>`;
    meta.textContent = "";
    return;
  }
  const prev = sel.value;
  sel.innerHTML = `<option value="">${STATE.lang === "en" ? "All Stations (Chronological)" : "全部站点（时间线）"}</option>` +
    names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
  if (prev && names.includes(prev)) sel.value = prev;

  const res = await callApi("get_station_trend", null, sel.value || "", 30);
  const pts = (res && res.points) || [];
  if (!pts.length) { wrap.innerHTML = `<div class="empty-cell">No data</div>`; return; }

  const W = 860, H = 250, padL = 44, padR = 46, padT = 24, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const xAt = (i) => pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW;
  const yPct = (v) => padT + plotH - (Math.max(0, Math.min(100, Number(v) || 0)) / 100) * plotH;

  const scorePts = pts.map((p, i) => `${xAt(i).toFixed(1)},${yPct(p.overall_score).toFixed(1)}`).join(" ");
  const cachePts = pts.map((p, i) => `${xAt(i).toFixed(1)},${yPct(p.cache_avg_hit ?? 0).toFixed(1)}`).join(" ");

  const gridLines = [0, 25, 50, 75, 100].map((v) => {
    const y = yPct(v).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--line)" stroke-dasharray="3 3" />
            <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--ink-muted)" font-size="10" font-family="var(--mono)">${v}</text>`;
  }).join("");

  const dots = pts.map((p, i) => {
    const x = xAt(i).toFixed(1);
    const ys = yPct(p.overall_score).toFixed(1);
    const yc = yPct(p.cache_avg_hit ?? 0).toFixed(1);
    const lbl = fmtTime(p.created_at);
    return `<circle cx="${x}" cy="${ys}" r="4" fill="var(--accent)"><title>${esc(p.profile_name)} (${lbl}) · Score ${p.overall_score} · TTFB ${fmtNum(p.ttfb, 2)}s · ${fmtNum(p.tps, 1)} t/s</title></circle>
            <circle cx="${x}" cy="${yc}" r="3.5" fill="var(--pass)"><title>Cache ${fmtNum(p.cache_avg_hit, 0)}%</title></circle>
            ${(i === 0 || i === pts.length - 1 || i % Math.max(1, Math.ceil(pts.length / 6)) === 0) ? `<text x="${x}" y="${H - 10}" text-anchor="middle" fill="var(--ink-muted)" font-size="10" font-family="var(--mono)">${lbl}</text>` : ""}`;
  }).join("");

  const avgScore = (pts.reduce((a, p) => a + (p.overall_score || 0), 0) / pts.length).toFixed(1);
  const avgTtfb = (pts.reduce((a, p) => a + (p.ttfb || 0), 0) / pts.length).toFixed(2);
  meta.textContent = `${pts.length} runs · Avg Score ${avgScore} · Avg TTFB ${avgTtfb}s`;

  wrap.innerHTML = `
    <svg class="trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Station Trend Chart">
      ${gridLines}
      <polyline fill="none" stroke="var(--pass)" stroke-width="2" stroke-dasharray="5 3" points="${cachePts}" />
      <polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${scorePts}" />
      ${dots}
      <g transform="translate(${padL}, 12)">
        <rect x="0" y="-6" width="12" height="3" fill="var(--accent)" /><text x="16" y="-2" fill="var(--ink)" font-size="11" font-family="var(--mono)">Score (0-100)</text>
        <rect x="120" y="-6" width="12" height="3" fill="var(--pass)" /><text x="136" y="-2" fill="var(--ink)" font-size="11" font-family="var(--mono)">Sticky Cache %</text>
      </g>
    </svg>`;
}

function renderHistoryDiff() {
  const selA = document.getElementById("diffRunASelect");
  const selB = document.getElementById("diffRunBSelect");
  const body = document.getElementById("diffCompareBody");
  if (STATE.runs.length < 2) {
    body.innerHTML = `<div class="muted">${STATE.lang === "en" ? "Need at least 2 historical runs to compare." : "至少需要 2 条历史记录才能做 A/B Diff 对比。"}</div>`;
    return;
  }
  const optsHtml = STATE.runs.map((r) => `<option value="${r.id}">#${r.id} · ${esc(r.profile_name)} (${esc(r.model)}) · ${fmtTime(r.created_at)}</option>`).join("");
  if (!selA.options.length || selA.options.length !== STATE.runs.length) {
    selA.innerHTML = optsHtml; selB.innerHTML = optsHtml;
    selA.selectedIndex = 0; selB.selectedIndex = Math.min(1, STATE.runs.length - 1);
  }
  const rA = STATE.runs.find((x) => x.id === Number(selA.value)) || STATE.runs[0];
  const rB = STATE.runs.find((x) => x.id === Number(selB.value)) || STATE.runs[1];
  const sA = rA.summary || {}, sB = rB.summary || {};

  const cards = [
    { lbl: "Score", a: sA.overall_score ?? 0, b: sB.overall_score ?? 0, fmt: (v) => String(v), higherBetter: true },
    { lbl: "TTFB (s)", a: sA.ttfb ?? 0, b: sB.ttfb ?? 0, fmt: (v) => fmtNum(v, 2) + "s", higherBetter: false },
    { lbl: "Throughput (t/s)", a: sA.tps ?? 0, b: sB.tps ?? 0, fmt: (v) => fmtNum(v, 1), higherBetter: true },
    { lbl: "Sticky Cache %", a: sA.cache_avg_hit ?? 0, b: sB.cache_avg_hit ?? 0, fmt: (v) => fmtNum(v, 1) + "%", higherBetter: true },
  ];
  body.innerHTML = cards.map((c) => {
    const d = Number((c.a - c.b).toFixed(2));
    const good = c.higherBetter ? d > 0 : d < 0;
    const cls = d === 0 ? "neu" : (good ? "pos" : "neg");
    const sign = d > 0 ? "+" : "";
    return `<div class="diff-card">
      <div class="diff-card-lbl">${esc(c.lbl)}</div>
      <div class="diff-card-vals"><span>A: ${c.fmt(c.a)}</span><span class="muted">B: ${c.fmt(c.b)}</span></div>
      <div class="diff-delta ${cls}">Δ ${sign}${d} (${d === 0 ? "=" : (good ? "A better" : "B better")})</div>
    </div>`;
  }).join("");
}

async function loadWatchStatus() {
  try {
    const ws = await callApi("get_watch_status");
    if (!ws) return;
    document.getElementById("watchEnabledChk").checked = Boolean(ws.enabled);
    document.getElementById("watchIntervalSelect").value = String(ws.interval_hours || "4");
    document.getElementById("watchTagInput").value = ws.tag || "";
    document.getElementById("watchPresetSelect").value = ws.preset || "quick";
    document.getElementById("watchStatusBadge").textContent = ws.running ? "Running..." : (ws.last_status || (ws.enabled ? "Armed" : "Off"));
    document.getElementById("watchCliCmd").textContent = ws.cli_cmd || "";
    document.getElementById("watchWinCmd").textContent = ws.win_task_cmd || "";
    document.getElementById("watchCronCmd").textContent = ws.cron_cmd || "";
  } catch {}
}

function initV140Features() {
  initPriceHelper();
  loadWatchStatus();

  document.getElementById("pingAllBtn")?.addEventListener("click", pingAllStations);
  document.getElementById("detectLocalBtn")?.addEventListener("click", openDetectModal);
  document.getElementById("closeDetectModalBtn")?.addEventListener("click", closeDetectModal);
  document.getElementById("detectModalBackdrop")?.addEventListener("click", closeDetectModal);
  document.getElementById("importDetectedBtn")?.addEventListener("click", async () => {
    const idxs = [...document.querySelectorAll(".detect-chk:checked")].map((c) => Number(c.value));
    if (!idxs.length) return;
    const res = await callApi("import_detected_configs", idxs);
    if (res.ok) { STATE.profiles = res.profiles; renderProfiles(); closeDetectModal(); showToast(t("toast_imported_profiles", { n: res.imported })); }
  });

  document.getElementById("closeConfigModalBtn")?.addEventListener("click", closeConfigModal);
  document.getElementById("configModalBackdrop")?.addEventListener("click", closeConfigModal);
  document.getElementById("configTargetPills")?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-target]"); if (!b) return;
    STATE.configModalTarget = b.dataset.target;
    document.querySelectorAll("#configTargetPills .pill-btn").forEach((x) => x.classList.toggle("active", x === b));
    refreshConfigSnippet();
  });
  document.getElementById("configIncludeSecretChk")?.addEventListener("change", refreshConfigSnippet);
  document.getElementById("copyConfigSnippetBtn")?.addEventListener("click", () => {
    copyTextWithFeedback(document.getElementById("configSnippetPre").textContent || "");
  });

  document.getElementById("benchScorecardBtn")?.addEventListener("click", () => exportScorecardPng(STATE.benchResults));
  document.getElementById("historyScorecardBtn")?.addEventListener("click", () => {
    const checkedIds = new Set([...document.querySelectorAll(".hist-chk:checked")].map((c) => Number(c.value)));
    const targets = checkedIds.size ? STATE.runs.filter((r) => checkedIds.has(r.id)) : STATE.runs.slice(0, 6);
    exportScorecardPng(targets);
  });

  document.getElementById("historyModePills")?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-hmode]"); if (b) setHistoryMode(b.dataset.hmode);
  });
  document.getElementById("trendStationSelect")?.addEventListener("change", renderHistoryTrend);
  document.getElementById("diffRunASelect")?.addEventListener("change", renderHistoryDiff);
  document.getElementById("diffRunBSelect")?.addEventListener("change", renderHistoryDiff);

  document.getElementById("saveWatchBtn")?.addEventListener("click", async () => {
    const res = await callApi("save_settings", {
      watch_enabled: document.getElementById("watchEnabledChk").checked ? "1" : "0",
      watch_interval_hours: document.getElementById("watchIntervalSelect").value,
      watch_tag: document.getElementById("watchTagInput").value.trim(),
      watch_preset: document.getElementById("watchPresetSelect").value,
    });
    if (res.ok) { STATE.settings = res.settings; await loadWatchStatus(); showToast(STATE.lang === "en" ? "Watch schedule saved" : "定时巡检已保存"); }
  });
  document.getElementById("triggerWatchNowBtn")?.addEventListener("click", async () => {
    const res = await callApi("trigger_watch_now");
    if (res.ok) { showToast(STATE.lang === "en" ? "Watch triggered in background" : "已在后台启动一次巡检"); setTimeout(loadWatchStatus, 1500); }
    else showToast(res.error || "Busy", true);
  });
  document.querySelectorAll("[data-copy-el]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const el = document.getElementById(btn.dataset.copyEl);
      if (el) copyTextWithFeedback(el.textContent || "");
    });
  });
}

window.addEventListener("pywebviewready", () => { initApp().catch((err) => showToast(`Bootstrap failed: ${err}`, true)); });
window.addEventListener("DOMContentLoaded", () => {
  const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
  if (isHttp || (window.pywebview && window.pywebview.api)) {
    initApp().catch((err) => showToast(`Bootstrap failed: ${err}`, true));
  }
});
