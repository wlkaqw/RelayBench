const STATE = {
  runtimeMode: "desktop",
  lang: "zh-CN",
  currentView: "profiles",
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
};

const PROTO_LABELS = {
  openai_chat: "OpenAI Chat",
  openai_responses: "OpenAI Resp",
  anthropic: "Anthropic",
  gemini: "Gemini",
};

const CURRENCY_SYM = { RMB: "¥", USD: "$", EUR: "€", JPY: "¥" };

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
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 200);
}

// ---------------- Helpers ----------------

function esc(s) {
  return String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function fmtTime(ts) {
  if (!ts) return "-";
  const d = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtNum(v, digits = 2) {
  if (v == null || Number.isNaN(Number(v))) return "-";
  return Number(v).toFixed(digits);
}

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

function proxyLabel(mode) {
  return t(`proxy_${mode || "system"}`);
}

function showToast(msg, isError = false, openPath = "") {
  const bar = document.getElementById("toastBar");
  const txt = document.getElementById("toastText");
  const openBtn = document.getElementById("toastOpenDirBtn");
  txt.textContent = msg;
  bar.classList.toggle("error", isError);
  bar.setAttribute("role", isError ? "alert" : "status");
  bar.setAttribute("aria-live", isError ? "assertive" : "polite");
  STATE.lastExportPath = openPath || "";
  openBtn.classList.toggle("hidden", !openPath || STATE.runtimeMode !== "desktop");
  bar.classList.remove("hidden");
  clearTimeout(bar._t);
  if (!isError && !openPath) {
    bar._t = setTimeout(() => bar.classList.add("hidden"), 5000);
  }
}

function tagHtml(text, kind) {
  return `<span class="tag tag-${kind}">${esc(text)}</span>`;
}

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
    const blocks = plain.split(/\n{2,}/);
    for (const blk of blocks) {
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
    if (i + 2 < segments.length) {
      html += `<pre><code>${esc(segments[i + 2] || "")}</code></pre>`;
    }
  }
  return html || `<p class="muted">—</p>`;
}

// ---------------- Theme & Language Orchestration ----------------

function applyCurrentTheme() {
  applyThemeSystem(STATE.themePreset, STATE.themeMode, STATE.customTheme);
  document.getElementById("themePresetQuickSelect").value = STATE.themePreset;
  document.getElementById("themeModeSelect").value = STATE.themeMode;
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
  document.getElementById("langToggleBtn").textContent = lang === "zh-CN" ? "EN" : "中文";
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

// ---------------- Shared Oscilloscope Diagnostics Renderer ----------------

function renderRunInspectorHTML(r, scope = "bench") {
  if (!r) {
    const title = scope === "history" ? t("insp_pick_title") : t("insp_wait_title");
    const desc = scope === "history" ? t("insp_pick_desc") : t("insp_wait_desc");
    const kicker = scope === "history" ? "AUDIT INSPECTOR" : "OSCILLOSCOPE INSPECTOR";
    return `
      <div class="inspector-empty">
        <div class="mono inspector-kicker">${kicker}</div>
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

  const premPct = c.has_price && c.ideal_100m > 0
    ? Math.round((c.effective_100m - c.ideal_100m) / c.ideal_100m * 100)
    : 0;

  let alertHtml = "";
  if (s.cache_status === "FLAKY" || s.cache_status === "NO_CACHE") {
    const dropIdx = rounds.findIndex((pct, idx) => idx > 0 && pct < 35);
    const dropDesc = dropIdx > 0
      ? t("drop_turn_msg", { turn: dropIdx + 1, pct: Math.round(rounds[dropIdx]) })
      : t("drop_low_msg", { pct: s.cache_avg_hit ?? 0 });
    const premMsg = premPct > 5 ? t("drop_prem_suffix", { pct: premPct }) : "";
    alertHtml = `
      <div class="diag-alert-strip">
        <strong>CACHE ANOMALY · ${esc(s.cache_status)}</strong>
        ${esc(dropDesc)}${esc(premMsg)}
      </div>`;
  } else if (s.spoof_status && !s.spoof_status.startsWith("PASS") && s.spoof_status !== "SKIP") {
    alertHtml = `
      <div class="diag-alert-strip">
        <strong>PROTOCOL / SPOOF WARNING</strong>
        ${esc((d.spoof?.warnings || []).join("; ") || t("spoof_warn_default"))}
      </div>`;
  }

  let oscHtml = "";
  if (rounds.length) {
    const cols = rounds.map((pct, i) => {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      const barH = Math.max(6, Math.round((p / 100) * 60));
      const cls = i === 0 ? "" : (p >= 80 ? "hi" : (p >= 35 ? "mid" : "lo"));
      const txtCls = i > 0 && p < 35 ? 'style="color:var(--accent)"' : "";
      return `
        <div class="osc-col">
          <span class="osc-pct mono" ${txtCls}>${p}%</span>
          <span class="osc-bar ${cls}" style="height:${barH}px"></span>
        </div>`;
    }).join("");
    const labels = rounds.map((pct, i) => (
      i === 0 ? `<span>T1 WRITE</span>` : `<span>T${i + 1} ${pct >= 80 ? "HIT" : (pct < 35 ? "DROP" : "PART")}</span>`
    )).join("");
    oscHtml = `
      <div class="osc-section">
        <div class="osc-head mono">
          <span class="muted">STICKY CACHE · ${s.cache_avg_hit != null ? fmtNum(s.cache_avg_hit, 1) + "%" : "-"}</span>
          ${statusTag(s.cache_status)}
        </div>
        <div class="osc-bars">${cols}</div>
        <div class="osc-labels mono">${labels}</div>
      </div>`;
  }

  const billHtml = c.has_price
    ? `
      <div class="bill-strip">
        <div>
          <div class="mono sub-inline">REAL BILL / 100M (${esc(STATE.displayCurrency)})</div>
          <div class="bill-main mono">${fmtDisplayCost(c.effective_100m, c.currency)}</div>
        </div>
        <div class="mono" style="text-align:right;font-size:var(--fs-xs);">
          <div class="muted">${esc(t("cost_ideal_prefix"))} ${fmtDisplayCost(c.ideal_100m, c.currency)}</div>
          <div class="${premPct > 15 ? "bill-prem" : "muted"}">${premPct > 0 ? esc(t("cost_prem_label", { pct: premPct })) : esc(t("cost_zero_loss"))}</div>
        </div>
      </div>`
    : `
      <div class="bill-strip">
        <span class="mono sub-inline">REAL BILL / 100M</span>
        <span class="muted" style="font-size:var(--fs-xs);">${esc(t("cost_unpriced_hint"))}</span>
      </div>`;

  const spoofNote = (d.spoof?.warnings || []).length
    ? d.spoof.warnings.join("; ")
    : (d.audit?.spoof_note || t("spoof_ok_default"));
  const needleDesc = Array.isArray(d.needle) && d.needle.length
    ? d.needle.map((n) => `${n.tier_k}K ${n.matched ? "PASS" : "FAIL"} (${n.elapsed}s)`).join(" / ")
    : (s.needle_status || "-");
  const returnedModel = s.returned_model || d.speed?.model_returned || r.model || "-";
  const respId = s.response_id || d.speed?.response_id || "-";

  return `
    <div class="diag-top">
      <div>
        <div class="mono inspector-kicker">${esc(PROTO_LABELS[r.protocol] || r.protocol)} · ${esc(proxyLabel(r.proxy_mode))}</div>
        <div class="diag-station">${esc(r.profile_name)}</div>
        <div class="sub-meta">${esc(r.model)}</div>
      </div>
      <div class="diag-score-box">
        <div class="diag-score-num mono" style="color:${scoreColor}">${score}</div>
        <div class="sub-meta">/ 100</div>
      </div>
    </div>
    ${alertHtml}
    ${oscHtml}
    ${billHtml}
    <ul class="kv-list">
      <li><span class="kv-key">${esc(t("kv_speed"))}</span><span class="kv-val mono">${fmtNum(s.ttfb, 2)}s · ${fmtNum(s.tps, 1)} t/s</span></li>
      <li><span class="kv-key">${esc(t("kv_tool_conc"))}</span><span class="kv-val mono">${esc(s.tool_status || "-")} · ${esc(s.concurrency_status || "-")}</span></li>
      <li><span class="kv-key">${esc(t("kv_spoof"))}</span><span class="kv-val">${esc(spoofNote)}</span></li>
      <li><span class="kv-key">${esc(t("kv_reason_logic"))}</span><span class="kv-val mono">${esc(s.reasoning_status || d.audit?.reasoning_status || "-")} · ${esc(s.logic_status || "-")}</span></li>
      <li><span class="kv-key">${esc(t("kv_needle_agent"))}</span><span class="kv-val mono">${esc(needleDesc)} · ${esc(s.agentic_status || "-")}</span></li>
      <li><span class="kv-key">${esc(t("kv_ret_model"))}</span><span class="kv-val mono">${esc(returnedModel)} · ${esc(String(respId).slice(0, 22))}</span></li>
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
  const todoCnt = STATE.profiles.length - readyCnt;

  if (v === "profiles") {
    pill.textContent = t("ctx_profiles", { total: STATE.profiles.length, ready: readyCnt, todo: todoCnt });
  } else if (v === "bench") {
    const checked = document.querySelectorAll(".bench-prof-chk:checked").length;
    pill.textContent = t("ctx_bench", { checked, proxy: proxyLabel(STATE.settings.proxy_mode) });
  } else if (v === "blind") {
    pill.textContent = t("ctx_blind", { n: STATE.blindHistory.length });
  } else if (v === "history") {
    pill.textContent = STATE.historyFilter
      ? t("ctx_history_filter", { q: STATE.historyFilter, n: STATE.runs.length })
      : t("ctx_history", { n: STATE.runs.length });
  } else if (v === "settings") {
    const thObj = window.RB_THEMES[STATE.themePreset] || window.RB_THEMES["claude-braun"];
    pill.textContent = t("ctx_settings", {
      theme: thObj.name[STATE.lang] || thObj.id,
      cur: STATE.displayCurrency,
      wl: STATE.workloadPreset,
    });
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
  document.querySelectorAll(".view").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${view}`);
  });
  updateHeaderContext();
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
  const railBadge = document.getElementById("dbPathLabel");
  if (railBadge) railBadge.title = `SQLite · ${fullPath}`;
  document.getElementById("railRuntimeTag").textContent = STATE.runtimeMode === "web" ? "WEB" : "KEY";
  document.getElementById("setRuntimeInfo").textContent = `${STATE.runtimeMode.toUpperCase()} · ${s.platform || "unknown"}`;
  document.getElementById("setDbPathInfo").textContent = fullPath;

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

// ---------------- View 01: Profiles, Provider Presets, Tags & JSON Import/Export ----------------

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
  document.getElementById("pfCustomHeaders").value = Object.keys(p.custom_headers || {}).length
    ? JSON.stringify(p.custom_headers)
    : "";
}

function toggleAllowEmptyKeyUI() {
  const noKey = document.getElementById("pfAllowEmptyKey").checked;
  document.getElementById("pfApiKeyField").classList.toggle("hidden", noKey);
}

function getFormSnapshot() {
  return JSON.stringify([
    document.getElementById("pfName").value,
    document.getElementById("pfProtocol").value,
    document.getElementById("pfCurrency").value,
    document.getElementById("pfBaseUrl").value,
    document.getElementById("pfAllowEmptyKey").checked,
    document.getElementById("pfApiKey").value,
    document.getElementById("pfModel").value,
    document.getElementById("pfTags").value,
    document.getElementById("pfPriceIn").value,
    document.getElementById("pfPriceOut").value,
    document.getElementById("pfPriceCR").value,
    document.getElementById("pfPriceCW").value,
    document.getElementById("pfTimeoutOverride").value,
    document.getElementById("pfCustomHeaders").value,
    document.getElementById("pfNotes").value,
  ]);
}

function isDrawerOpen() {
  return !document.getElementById("editorDrawer").classList.contains("hidden");
}

function openEditorDrawer(mode = "new") {
  STATE.drawerReturnFocusEl = document.activeElement;
  document.querySelector(".shell").inert = true;
  document.getElementById("editorBackdrop").classList.remove("hidden");
  document.getElementById("editorDrawer").classList.remove("hidden");
  document.getElementById("saveProfileSubmitBtn").textContent = mode === "edit" ? t("btn_save_edit") : t("btn_save_new");
  const cancelBtn = document.getElementById("cancelEditBtn");
  cancelBtn.textContent = t("btn_cancel_edit");
  cancelBtn.dataset.armed = "0";
  cancelBtn.classList.remove("confirming");
  document.getElementById("pfApiKey").type = "password";
  document.getElementById("toggleKeyVisBtn").textContent = t("btn_show");
  toggleAllowEmptyKeyUI();
  STATE.formInitialSnapshot = getFormSnapshot();
  document.getElementById("pfName").focus();
}

function forceCloseEditorDrawer() {
  STATE.editingProfileId = null;
  STATE.cloneFromId = null;
  document.querySelector(".shell").inert = false;
  document.getElementById("editorBackdrop").classList.add("hidden");
  document.getElementById("editorDrawer").classList.add("hidden");
  document.querySelectorAll("#profilesTableBody tr.editing-row").forEach((tr) => tr.classList.remove("editing-row"));
  if (STATE.drawerReturnFocusEl && typeof STATE.drawerReturnFocusEl.focus === "function") {
    STATE.drawerReturnFocusEl.focus();
  }
}

function requestCloseEditorDrawer() {
  const dirty = getFormSnapshot() !== STATE.formInitialSnapshot;
  if (!dirty) { forceCloseEditorDrawer(); return; }
  const btn = document.getElementById("cancelEditBtn");
  if (btn.dataset.armed === "1") { clearTimeout(btn._armTimer); forceCloseEditorDrawer(); return; }
  btn.dataset.armed = "1";
  btn.textContent = t("btn_confirm_discard");
  btn.classList.add("confirming");
  btn.focus();
  btn._armTimer = setTimeout(() => {
    btn.dataset.armed = "0";
    btn.textContent = t("btn_cancel_edit");
    btn.classList.remove("confirming");
  }, 3500);
}

function resetProfileForm() {
  STATE.editingProfileId = null;
  STATE.cloneFromId = null;
  document.getElementById("pfId").value = "";
  document.getElementById("pfProviderPreset").value = "";
  document.getElementById("editorTitle").textContent = t("drawer_new_title");
  document.getElementById("pfName").value = "";
  document.getElementById("pfProtocol").value = "openai_chat";
  document.getElementById("pfCurrency").value = STATE.displayCurrency || "RMB";
  document.getElementById("pfBaseUrl").value = "";
  document.getElementById("pfAllowEmptyKey").checked = false;
  document.getElementById("pfApiKey").value = "";
  document.getElementById("pfApiKey").placeholder = "sk-...";
  document.getElementById("pfModel").value = "";
  document.getElementById("pfTags").value = "";
  document.getElementById("pfPriceIn").value = "";
  document.getElementById("pfPriceOut").value = "";
  document.getElementById("pfPriceCR").value = "";
  document.getElementById("pfPriceCW").value = "";
  document.getElementById("pfTimeoutOverride").value = "";
  document.getElementById("pfCustomHeaders").value = "";
  document.getElementById("pfNotes").value = "";
  document.getElementById("fetchModelsHint").textContent = t("hint_fetch_models");
}

function loadProfileIntoForm(id, asClone = false) {
  const p = STATE.profiles.find((x) => x.id === id);
  if (!p) return;
  document.getElementById("pfProviderPreset").value = "";
  if (asClone) {
    STATE.editingProfileId = null;
    STATE.cloneFromId = p.id;
    document.getElementById("pfId").value = "";
    document.getElementById("editorTitle").textContent = t("drawer_clone_title", { name: p.name });
    document.getElementById("pfName").value = `${p.name}-Copy`;
    document.getElementById("pfApiKey").placeholder = p.is_placeholder ? "sk-..." : `Keep ${p.api_key_masked}`;
  } else {
    STATE.editingProfileId = id;
    STATE.cloneFromId = null;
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
  const hdrs = p.custom_headers && Object.keys(p.custom_headers).length ? JSON.stringify(p.custom_headers) : "";
  document.getElementById("pfCustomHeaders").value = hdrs;
  document.getElementById("pfNotes").value = p.notes || "";
  renderProfiles();
  openEditorDrawer(asClone ? "new" : "edit");
}

function getOrderedProfiles() {
  const ready = STATE.profiles.filter((p) => !p.is_placeholder);
  const todo = STATE.profiles.filter((p) => p.is_placeholder);
  return [...ready, ...todo];
}

function getAllUniqueTags() {
  const set = new Set();
  for (const p of STATE.profiles) {
    for (const tg of (p.tags_list || [])) set.add(tg);
  }
  return [...set].sort();
}

function renderProfiles() {
  const ordered = getOrderedProfiles();
  const allTags = getAllUniqueTags();

  // Dynamic tag filter bar in View 01
  const tagBar = document.getElementById("profileTagFilterBar");
  if (!allTags.length) {
    STATE.profileTagFilter = "";
    tagBar.classList.add("hidden");
  } else {
    tagBar.classList.remove("hidden");
    tagBar.innerHTML = `<button type="button" class="tag-chip-btn ${!STATE.profileTagFilter ? "active" : ""}" data-tag="">#${esc(t("filter_all"))}</button>` +
      allTags.map((tg) => `<button type="button" class="tag-chip-btn ${STATE.profileTagFilter === tg ? "active" : ""}" data-tag="${esc(tg)}">#${esc(tg)}</button>`).join("");
  }

  // Dynamic tag quick-select buttons in View 02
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
  document.getElementById("profileCount").textContent = filtered.length;

  const tbody = document.getElementById("profilesTableBody");
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${esc(t("empty_profiles"))}</td></tr>`;
  } else {
    tbody.innerHTML = filtered.map((p) => {
      const sym = CURRENCY_SYM[p.currency] || "¥";
      const priceTxt = (p.price_in || p.price_out)
        ? `${sym}${p.price_in} / ${sym}${p.price_out} / ${sym}${p.price_cache_read}`
        : `<span class="muted">${esc(t("price_unset"))}</span>`;
      let stateBadge = tagHtml(t("tag_ready"), "pass");
      if (p.is_placeholder) stateBadge = tagHtml(t("tag_pending_key"), "warn");
      else if (p.allow_empty_key) stateBadge = tagHtml(t("tag_local_nokey"), "accent");
      const tagsHtml = (p.tags_list || []).length
        ? `<div class="tag-row-list">${p.tags_list.map((tg) => tagHtml(tg, "mute")).join("")}</div>`
        : `<span class="muted">-</span>`;
      const keyTxt = p.allow_empty_key
        ? `<span class="muted">${esc(t("key_local_none"))}</span>`
        : (p.is_placeholder ? esc(t("key_unset")) : esc(p.api_key_masked));
      const rowCls = STATE.editingProfileId === p.id ? "editing-row" : "";
      return `
        <tr class="${rowCls}">
          <td>${stateBadge}</td>
          <td class="col-station">
            <strong>${esc(p.name)}</strong>
            <div class="sub-meta">${esc(p.base_url)}</div>
          </td>
          <td class="nowrap">
            <span class="tag tag-mute">${esc(PROTO_LABELS[p.protocol] || p.protocol)}</span>
            <div class="sub-meta">${esc(p.model)}</div>
          </td>
          <td>${tagsHtml}</td>
          <td class="mono muted nowrap">${keyTxt}</td>
          <td class="num nowrap">${priceTxt}</td>
          <td>
            <div class="action-cell">
              <button type="button" class="btn-link" data-action="edit" data-id="${p.id}">${esc(t("btn_edit"))}</button>
              <button type="button" class="btn-link" data-action="clone" data-id="${p.id}">${esc(t("btn_clone"))}</button>
              <button type="button" class="btn-danger-link" data-action="delete" data-id="${p.id}">${esc(t("btn_delete"))}</button>
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  // Sync View 02 station chips
  const prevChecked = new Set([...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value)));
  const chkWrap = document.getElementById("benchProfileList");
  if (!ordered.length) {
    chkWrap.innerHTML = `<div class="muted">${esc(t("empty_profiles"))}</div>`;
  } else {
    chkWrap.innerHTML = ordered.map((p) => {
      const checkedAttr = prevChecked.has(p.id) ? "checked" : "";
      const phCls = p.is_placeholder ? "placeholder" : "";
      const badge = p.is_placeholder
        ? ` ${tagHtml(t("tag_pending_key"), "warn")}`
        : (p.allow_empty_key ? ` ${tagHtml(t("tag_local_nokey"), "accent")}` : "");
      return `
        <label class="profile-chk-item ${phCls}">
          <input type="checkbox" class="bench-prof-chk" value="${p.id}" data-placeholder="${p.is_placeholder ? 1 : 0}" data-tags="${esc(p.tags || "")}" ${checkedAttr} />
          <div style="min-width:0;">
            <strong>${esc(p.name)}${badge}</strong>
            <small>${esc(PROTO_LABELS[p.protocol] || p.protocol)} · ${esc(p.model)}</small>
          </div>
        </label>`;
    }).join("");
  }

  // Sync View 03 selectors
  const readyProfiles = ordered.filter((p) => !p.is_placeholder);
  const opts = ordered.map((p) => `<option value="${p.id}">${p.is_placeholder ? `[${t("tag_pending_key")}] ` : ""}${esc(p.name)} (${esc(p.model)})</option>`).join("");
  const leftSel = document.getElementById("blindLeftSelect");
  const rightSel = document.getElementById("blindRightSelect");
  leftSel.innerHTML = opts || `<option value="">-</option>`;
  rightSel.innerHTML = opts || `<option value="">-</option>`;
  if (readyProfiles.length >= 2) {
    leftSel.value = String(readyProfiles[0].id);
    rightSel.value = String(readyProfiles[1].id);
  } else if (ordered.length >= 2) {
    rightSel.selectedIndex = 1;
  }

  updateBenchCostPreview();
  updateHeaderContext();
}

function armDeleteButton(btn, onConfirm) {
  if (btn.dataset.armed === "1") { clearTimeout(btn._armTimer); onConfirm(); return; }
  btn.dataset.armed = "1";
  const orig = btn.textContent;
  btn.textContent = t("btn_confirm_delete");
  btn.classList.add("confirming");
  btn._armTimer = setTimeout(() => {
    btn.dataset.armed = "0";
    btn.textContent = orig;
    btn.classList.remove("confirming");
  }, 3000);
}

// ---------------- View 02: Benchmark Workbench ----------------

function renderMethodHelpBox() {
  const w = STATE.scoringWeights;
  const m = STATE.trafficMix;
  const box = document.getElementById("methodHelpBox");
  if (!box) return;
  if (STATE.lang === "en") {
    box.innerHTML = `<strong>Active Weights (${esc(STATE.workloadPreset)})</strong>: Speed ${w.speed} · Sticky Cache ${w.cache} · Tool ${w.tool} · Concurrency ${w.concurrency} · Anti-Spoof/Logic ${w.audit} · Long Context ${w.needle}.<br/><strong>100M Token Mix</strong>: Fresh In ${m.fresh_in}M + Output ${m.output}M + Cache Write ${m.cache_write}M + Reusable Prefix ${m.cache_reusable}M (unified in ${esc(STATE.displayCurrency)}). Customize in 05 Prefs.`;
  } else {
    box.innerHTML = `<strong>当前评分权重（${esc(STATE.workloadPreset)}）</strong>：速度 ${w.speed} · 粘滞缓存 ${w.cache} · Tool ${w.tool} · 并发 ${w.concurrency} · 防伪逻辑 ${w.audit} · 长文召回 ${w.needle}。<br/><strong>每亿 Token 流量配比</strong>：新输入 ${m.fresh_in}M + 输出 ${m.output}M + 缓写 ${m.cache_write}M + 复用上下文 ${m.cache_reusable}M（按 ${esc(STATE.displayCurrency)} 统一折算，可在「05 设置」自由定制）。`;
  }
}

function toggleConfigTray(forceCollapsed) {
  const tray = document.getElementById("benchConfigTray");
  const btn = document.getElementById("toggleConfigBtn");
  const collapsed = typeof forceCollapsed === "boolean"
    ? tray.classList.toggle("collapsed", forceCollapsed)
    : tray.classList.toggle("collapsed");
  btn.setAttribute("aria-expanded", String(!collapsed));
  btn.textContent = collapsed ? t("btn_tray_expand") : t("btn_tray_collapse");
}

function readBenchOptions() {
  const tiers = [...document.querySelectorAll(".needle-chk:checked")].map((c) => Number(c.value));
  return {
    preset: STATE.preset,
    core_speed: document.getElementById("optSpeed").checked,
    core_cache: document.getElementById("optCache").checked,
    cache_rounds: Number(document.getElementById("optCacheRounds").value || 3),
    core_tool: document.getElementById("optTool").checked,
    core_concurrency: document.getElementById("optConc").checked,
    concurrency: Number(document.getElementById("optConcNum").value || 5),
    audit_pack: document.getElementById("optAudit").checked,
    agentic_loop: document.getElementById("optAgentic").checked,
    needle_tiers: tiers,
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
  const summaryEl = document.getElementById("benchPresetSummary");
  const compactMod = document.getElementById("modulesCompactSummary");

  const isEn = STATE.lang === "en";
  const parts = [];
  if (opt.core_speed) parts.push(isEn ? "Speed" : "速度");
  if (opt.core_cache) parts.push(isEn ? `${opt.cache_rounds}T Cache` : `${opt.cache_rounds}轮缓存`);
  if (opt.core_tool) parts.push("Tool");
  if (opt.core_concurrency) parts.push(isEn ? `${opt.concurrency}× Conc` : `${opt.concurrency}并发`);
  if (opt.audit_pack) parts.push(isEn ? "Audit" : "防伪审计");
  if (opt.agentic_loop) parts.push("Agentic");
  if (opt.needle_tiers.length) parts.push(`${isEn ? "Needle" : "捞针"} ${opt.needle_tiers.join("/")}K`);
  const desc = parts.length ? parts.join(" · ") : "-";
  summaryEl.textContent = desc;
  compactMod.textContent = desc;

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
  let totalDisp = 0;
  let totalUsd = 0;
  let placeholderWarn = 0;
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

  if (placeholderWarn > 0) {
    preview.textContent = t("preview_with_ph", { ph: placeholderWarn, k: tokK, cost: costStr });
    preview.classList.add("warn");
  } else {
    preview.textContent = t("preview_ready", { n: checkedIds.length, k: tokK, cost: costStr });
    preview.classList.toggle("warn", totalUsd >= 0.15);
  }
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
    document.getElementById("optCache").checked = true;
    document.getElementById("optCacheRounds").value = 3;
    document.getElementById("optTool").checked = true;
    document.getElementById("optConc").checked = true;
    document.getElementById("optConcNum").value = 5;
    document.getElementById("optAudit").checked = true;
    document.getElementById("optAgentic").checked = false;
    document.querySelectorAll(".needle-chk").forEach((c) => { c.checked = c.value === "16"; });
    panel.classList.add("hidden");
    compact.classList.remove("hidden");
    toggleBtn.textContent = t("btn_expand_mod");
  } else if (preset === "deep") {
    document.getElementById("optSpeed").checked = true;
    document.getElementById("optCache").checked = true;
    document.getElementById("optCacheRounds").value = 5;
    document.getElementById("optTool").checked = true;
    document.getElementById("optConc").checked = true;
    document.getElementById("optConcNum").value = 5;
    document.getElementById("optAudit").checked = true;
    document.getElementById("optAgentic").checked = true;
    document.querySelectorAll(".needle-chk").forEach((c) => { c.checked = c.value === "32" || c.value === "64"; });
    panel.classList.add("hidden");
    compact.classList.remove("hidden");
    toggleBtn.textContent = t("btn_expand_mod");
  } else {
    panel.classList.remove("hidden");
    compact.classList.add("hidden");
    toggleBtn.textContent = t("btn_collapse_mod");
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
    return `<span class="cache-bar-col ${cls}" style="height:${h}%" title="R${i + 1}: ${pct}%"></span>`;
  }).join("");
  return `<div><span class="cache-inline"><span class="cache-bars" aria-hidden="true">${bars}</span>${statusTag(status)}</span><div class="sub-meta">${rounds.map((x) => `${Math.round(x)}%`).join("→")}</div></div>`;
}

function selectBenchRun(id, switchToDiag = true) {
  STATE.benchInspectingId = id;
  const r = STATE.benchResults.find((x) => x.id === id) || null;
  document.getElementById("benchDiagPanel").innerHTML = renderRunInspectorHTML(r, "bench");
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
  if (!STATE.benchResults.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${esc(t("empty_bench_results"))}</td></tr>`;
    exportBtn.disabled = true;
    selectBenchRun(null, false);
    return;
  }
  STATE.currentBatchRunIds = STATE.benchResults.map((r) => r.id);
  exportBtn.disabled = false;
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

    document.getElementById("benchProgressLabel").textContent = `${st.progress} / ${st.total}`;
    document.getElementById("benchStatusText").textContent = st.running
      ? t("status_running", { sec: fmtNum(st.elapsed, 0), name: st.current_name || "...", done: st.progress, total: st.total })
      : (st.cancelled ? t("status_aborted") : t("status_done"));

    const results = st.results || [];
    if (results.length > STATE.renderedResultCount) {
      renderBenchResults(results);
      STATE.renderedResultCount = results.length;
    }

    if (!st.running) {
      clearInterval(STATE.benchPollTimer);
      STATE.benchPollTimer = null;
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
    document.getElementById("stopBenchBtn").classList.add("hidden");
    updateBenchCostPreview();
    showToast(String(err), true);
  }
}

// ---------------- View 03: Blind Arena & Custom Prompt Library ----------------

function getActiveBuiltinPrompts() {
  return STATE.blindPromptsByLang[STATE.lang] || STATE.blindPromptsByLang["zh-CN"] || [];
}

function renderBlindPrompts() {
  const sel = document.getElementById("blindPresetSelect");
  const prevVal = sel.value;
  const builtins = getActiveBuiltinPrompts();
  let html = builtins.map((p, idx) => `<option value="b:${idx}">${esc(p.title)}</option>`).join("");
  if (STATE.customPrompts.length) {
    html += STATE.customPrompts.map((cp) => `<option value="c:${cp.id}">[Saved] ${esc(cp.title)}</option>`).join("");
  }
  html += `<option value="custom">${STATE.lang === "en" ? "Custom Prompt..." : "自定义题目..."}</option>`;
  sel.innerHTML = html;

  if (prevVal && [...sel.options].some((o) => o.value === prevVal)) {
    sel.value = prevVal;
  } else if (builtins.length) {
    sel.value = "b:0";
  }
  syncBlindPromptSelection();
}

function syncBlindPromptSelection() {
  const val = document.getElementById("blindPresetSelect").value;
  const delBtn = document.getElementById("delCustomPromptBtn");
  delBtn.classList.toggle("hidden", !val.startsWith("c:"));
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

  const fmtM = (r) => r.ok
    ? `TTFB ${fmtNum(r.ttfb, 2)}s | ${fmtNum(r.total, 2)}s | ${fmtNum(r.tps, 1)} t/s | ${r.output_tokens} tok`
    : `FAIL: ${r.error}`;
  document.getElementById("blindAMetrics").textContent = fmtM(b.left);
  document.getElementById("blindBMetrics").textContent = fmtM(b.right);
  document.getElementById("blindAOutput").innerHTML = b.left.ok ? renderSafeMarkdown(b.left.text) : `<p class="tag tag-fail">${esc(b.left.error)}</p>`;
  document.getElementById("blindBOutput").innerHTML = b.right.ok ? renderSafeMarkdown(b.right.text) : `<p class="tag tag-fail">${esc(b.right.error)}</p>`;

  const diffStrip = document.getElementById("blindDiffStrip");
  if (b.left.ok && b.right.ok) {
    const isEn = STATE.lang === "en";
    const ttfbDiff = b.left.ttfb < b.right.ttfb
      ? (isEn ? `TTFB: A ${Math.round((1 - b.left.ttfb / b.right.ttfb) * 100)}% faster` : `首字速度：A 快 ${Math.round((1 - b.left.ttfb / b.right.ttfb) * 100)}%`)
      : (isEn ? `TTFB: B ${Math.round((1 - b.right.ttfb / b.left.ttfb) * 100)}% faster` : `首字速度：B 快 ${Math.round((1 - b.right.ttfb / b.left.ttfb) * 100)}%`);
    const tpsDiff = b.left.tps >= b.right.tps
      ? (isEn ? `TPS: A +${Math.round((b.left.tps / Math.max(b.right.tps, 0.1) - 1) * 100)}%` : `吞吐速率：A 高 ${Math.round((b.left.tps / Math.max(b.right.tps, 0.1) - 1) * 100)}%`)
      : (isEn ? `TPS: B +${Math.round((b.right.tps / Math.max(b.left.tps, 0.1) - 1) * 100)}%` : `吞吐速率：B 高 ${Math.round((b.right.tps / Math.max(b.left.tps, 0.1) - 1) * 100)}%`);
    diffStrip.innerHTML = `${tagHtml(t("blind_speed_tag"), "accent")} <span class="mono">${esc(ttfbDiff)}</span> · <span class="mono">${esc(tpsDiff)}</span>`;
    diffStrip.classList.remove("hidden");
  } else {
    diffStrip.classList.add("hidden");
  }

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
  for (const h of STATE.blindHistory) {
    if (h.winner && h.winner !== "平局" && h.winner !== "Tie") wins[h.winner] = (wins[h.winner] || 0) + 1;
  }
  const topWins = Object.entries(wins).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}W`).join(" · ");
  summary.textContent = topWins || "-";

  tbody.innerHTML = STATE.blindHistory.map((h) => `
    <tr>
      <td class="mono muted nowrap">${fmtTime(h.created_at)}</td>
      <td>${esc(h.prompt_title)}</td>
      <td class="mono">${esc(h.left_name)} <span class="muted">vs</span> ${esc(h.right_name)}</td>
      <td>${h.winner ? tagHtml(h.winner, (h.winner === "平局" || h.winner === "Tie") ? "mute" : "accent") : tagHtml(t("blind_unvoted"), "mute")}</td>
    </tr>
  `).join("");
  updateHeaderContext();
}

async function pollBlind() {
  try {
    const st = await callApi("get_blind_status");
    document.getElementById("blindElapsedLabel").textContent = st.running ? `${fmtNum(st.elapsed, 0)}s` : "";
    if (!st.running) {
      clearInterval(STATE.blindPollTimer);
      STATE.blindPollTimer = null;
      document.getElementById("runBlindBtn").disabled = false;
      document.getElementById("stopBlindBtn").classList.add("hidden");
      if (st.cancelled) return;
      if (st.error) { showToast(st.error, true); return; }
      STATE.activeBlind = st.result;
      STATE.revealedBlind = false;
      renderBlindResult();
      const boot = await callApi("get_bootstrap");
      STATE.blindHistory = boot.blind_history || [];
      renderBlindHistory();
    }
  } catch (err) {
    clearInterval(STATE.blindPollTimer);
    STATE.blindPollTimer = null;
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
      <div class="kpi-cell"><div class="kpi-label">${esc(t("kpi_top_score"))}</div><div class="kpi-value">-</div><div class="kpi-sub">${esc(t("kpi_wait_first"))}</div></div>
      <div class="kpi-cell"><div class="kpi-label">${esc(t("kpi_min_bill"))}</div><div class="kpi-value">-</div><div class="kpi-sub">${esc(STATE.displayCurrency)}</div></div>
      <div class="kpi-cell"><div class="kpi-label">${esc(t("kpi_peak_speed"))}</div><div class="kpi-value">-</div><div class="kpi-sub">-</div></div>
      <div class="kpi-cell"><div class="kpi-label">${esc(t("kpi_anomaly"))}</div><div class="kpi-value">0</div><div class="kpi-sub">SQLite</div></div>`;
    return;
  }

  const bestScoreRun = [...STATE.runs].sort((a, b) => ((b.summary?.overall_score || 0) - (a.summary?.overall_score || 0)))[0];
  const pricedRuns = STATE.runs.filter((r) => r.summary?.cost_estimate?.has_price);
  const cheapestRun = pricedRuns.length
    ? [...pricedRuns].sort((a, b) => costInDisplayCurrency(a.summary.cost_estimate) - costInDisplayCurrency(b.summary.cost_estimate))[0]
    : null;
  const fastestRun = [...STATE.runs].sort((a, b) => ((b.summary?.tps || 0) - (a.summary?.tps || 0)))[0];
  const flakyRuns = STATE.runs.filter((r) => {
    const st = r.summary?.cache_status || "";
    return st === "FLAKY" || st === "NO_CACHE";
  });

  const cheapVal = cheapestRun
    ? fmtDisplayCost(cheapestRun.summary.cost_estimate.effective_100m, cheapestRun.summary.cost_estimate.currency)
    : "-";
  const coverN = new Set(STATE.runs.map((r) => r.profile_name)).size;
  const anomalyVal = flakyRuns.length ? t("kpi_anomaly_cnt", { n: flakyRuns.length }) : t("kpi_all_green", { n: STATE.runs.length });
  const anomalySub = flakyRuns.length ? `${flakyRuns[0].profile_name} · ${t("kpi_cover", { n: coverN })}` : t("kpi_cover", { n: coverN });

  strip.innerHTML = `
    <div class="kpi-cell">
      <div class="kpi-label">${esc(t("kpi_top_score"))}</div>
      <div class="kpi-value">${bestScoreRun.summary?.overall_score ?? 0} <span style="font-size:14px;opacity:0.65">/ 100</span></div>
      <div class="kpi-sub">${esc(bestScoreRun.profile_name)} · ${esc(bestScoreRun.model)}</div>
    </div>
    <div class="kpi-cell">
      <div class="kpi-label">${esc(t("kpi_min_bill"))} (${esc(STATE.displayCurrency)})</div>
      <div class="kpi-value">${cheapVal}</div>
      <div class="kpi-sub">${cheapestRun ? esc(cheapestRun.profile_name) : esc(t("price_unset"))}</div>
    </div>
    <div class="kpi-cell">
      <div class="kpi-label">${esc(t("kpi_peak_speed"))}</div>
      <div class="kpi-value">${fmtNum(fastestRun.summary?.tps, 1)} <span style="font-size:14px;opacity:0.65">t/s</span></div>
      <div class="kpi-sub">${esc(fastestRun.profile_name)} · TTFB ${fmtNum(fastestRun.summary?.ttfb, 2)}s</div>
    </div>
    <div class="kpi-cell">
      <div class="kpi-label">${esc(t("kpi_anomaly"))}</div>
      <div class="kpi-value ${flakyRuns.length ? "alert-val" : ""}">${esc(anomalyVal)}</div>
      <div class="kpi-sub">${esc(anomalySub)}</div>
    </div>`;
}

function updateSortIndicators() {
  document.querySelectorAll("#view-history th .sort-btn").forEach((btn) => {
    const th = btn.closest("th");
    const ind = btn.querySelector(".sort-ind");
    if (btn.dataset.sort === STATE.historySort.key) {
      th.setAttribute("aria-sort", STATE.historySort.asc ? "ascending" : "descending");
      ind.textContent = STATE.historySort.asc ? "↑" : "↓";
    } else {
      th.setAttribute("aria-sort", "none");
      ind.textContent = "⇅";
    }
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
  document.getElementById("historyDiagPanel").innerHTML = renderRunInspectorHTML(r, "history");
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
    showRunDetail(null);
    updateHistoryExportButton();
    updateHeaderContext();
    return;
  }

  const sorted = sortRunsList(STATE.runs);
  if (!STATE.runs.some((x) => x.id === STATE.inspectingRunId)) STATE.inspectingRunId = sorted[0].id;

  tbody.innerHTML = sorted.map((r) => {
    const s = r.summary || {};
    const c = s.cost_estimate || {};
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
        <td><div class="action-cell"><button type="button" class="btn-danger-link" data-action="delete" data-id="${r.id}">${esc(t("btn_delete"))}</button></div></td>
      </tr>`;
  }).join("");

  showRunDetail(STATE.inspectingRunId);
  updateHistoryExportButton();
  updateHeaderContext();
}

// ---------------- View 05: Multi-Theme Gallery & Personalization ----------------

function renderThemeGallery() {
  const grid = document.getElementById("themeGalleryGrid");
  if (!grid) return;
  grid.innerHTML = Object.values(window.RB_THEMES).map((th) => {
    const active = th.id === STATE.themePreset ? "active" : "";
    const sw = th.swatches.map((hex) => `<span class="theme-swatch" style="background:${hex}"></span>`).join("");
    return `
      <button type="button" class="theme-card ${active}" data-theme-id="${th.id}">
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
  const sum = ["wSpeed", "wCache", "wTool", "wConc", "wAudit", "wNeedle"]
    .reduce((acc, id) => acc + Math.max(0, Number(document.getElementById(id).value || 0)), 0);
  document.getElementById("weightSumLabel").textContent = `Sum: ${sum} (auto-normalized → 100)`;
}

async function handleExportResult(res, mime = "text/plain;charset=utf-8") {
  if (!res.ok) { showToast(res.error || "Export failed", true); return; }
  if (res.path) {
    showToast(t("toast_exported", { name: res.path }), false, res.path);
  } else if (res.content != null) {
    triggerBrowserDownload(res.filename || "relaybench_export.txt", res.content, mime);
    showToast(t("toast_exported", { name: res.filename || "download" }));
  }
}

// ---------------- Event Bindings ----------------

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((b) => {
    b.addEventListener("click", () => switchView(b.dataset.view));
  });

  document.querySelectorAll(".itab").forEach((b) => {
    b.addEventListener("click", () => setInspectorTab(b.dataset.scope, b.dataset.tab));
  });

  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey) {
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
    }
  });

  document.getElementById("toastCloseBtn").addEventListener("click", () => document.getElementById("toastBar").classList.add("hidden"));
  document.getElementById("toastOpenDirBtn").addEventListener("click", async () => { if (STATE.lastExportPath) await callApi("open_path", STATE.lastExportPath); });

  // Topbar: Proxy, Quick Theme, Mode, Language
  document.getElementById("proxyModeSelect").addEventListener("change", async (e) => {
    const mode = e.target.value;
    const isCustom = mode === "custom";
    document.getElementById("customProxyInput").classList.toggle("hidden", !isCustom);
    document.getElementById("saveProxyBtn").classList.toggle("hidden", !isCustom);
    if (!isCustom) {
      const res = await callApi("save_settings", { proxy_mode: mode });
      if (res.ok) { STATE.settings = res.settings; updateHeaderContext(); }
    }
  });

  document.getElementById("saveProxyBtn").addEventListener("click", async () => {
    const custom = document.getElementById("customProxyInput").value.trim();
    if (!/^(https?|socks5h?):\/\/\S+$/i.test(custom)) { showToast("Invalid proxy URL (http:// / https:// / socks5://)", true); return; }
    const res = await callApi("save_settings", { proxy_mode: "custom", custom_proxy: custom });
    if (res.ok) { STATE.settings = res.settings; showToast(`Proxy: ${custom}`); updateHeaderContext(); }
  });

  document.getElementById("themePresetQuickSelect").addEventListener("change", async (e) => {
    STATE.themePreset = e.target.value;
    delete STATE.customTheme.accent;
    await persistThemeState();
  });

  document.getElementById("themeModeSelect").addEventListener("change", async (e) => {
    STATE.themeMode = e.target.value;
    await persistThemeState();
  });

  document.getElementById("langToggleBtn").addEventListener("click", () => {
    switchLanguage(STATE.lang === "zh-CN" ? "en" : "zh-CN");
  });

  // View 01: Filters, Tags, Import/Export, Drawer
  document.querySelectorAll("#profileFilterPills .pill-btn").forEach((b) => {
    b.addEventListener("click", () => {
      STATE.profileFilter = b.dataset.filter;
      document.querySelectorAll("#profileFilterPills .pill-btn").forEach((x) => {
        const act = x.dataset.filter === STATE.profileFilter;
        x.classList.toggle("active", act);
        x.setAttribute("aria-pressed", String(act));
      });
      renderProfiles();
    });
  });

  document.getElementById("profileTagFilterBar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tag]");
    if (!btn) return;
    STATE.profileTagFilter = btn.dataset.tag;
    renderProfiles();
  });

  document.getElementById("exportProfilesBtn").addEventListener("click", async () => {
    const res = await callApi("export_profiles_json");
    await handleExportResult(res, "application/json;charset=utf-8");
  });

  document.getElementById("importProfilesBtn").addEventListener("click", () => {
    document.getElementById("importProfilesFileInput").click();
  });

  document.getElementById("importProfilesFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    e.target.value = "";
    const res = await callApi("import_profiles_json", text);
    if (res.ok) {
      STATE.profiles = res.profiles;
      renderProfiles();
      showToast(t("toast_imported_profiles", { n: res.imported }));
    } else {
      showToast(res.error, true);
    }
  });

  document.getElementById("newProfileBtn").addEventListener("click", () => { resetProfileForm(); openEditorDrawer("new"); });
  document.getElementById("closeEditorBtn").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("cancelEditBtn").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("editorBackdrop").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("pfProviderPreset").addEventListener("change", (e) => applyProviderPreset(e.target.value));
  document.getElementById("pfAllowEmptyKey").addEventListener("change", toggleAllowEmptyKeyUI);

  document.getElementById("toggleKeyVisBtn").addEventListener("click", (e) => {
    const inp = document.getElementById("pfApiKey");
    const showing = inp.type === "text";
    inp.type = showing ? "password" : "text";
    e.target.textContent = showing ? t("btn_show") : t("btn_hide");
  });

  document.getElementById("profilesTableBody").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === "edit") loadProfileIntoForm(id, false);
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
    hint.textContent = "Fetching /v1/models ...";
    const res = await callApi("fetch_profile_models", {
      id: document.getElementById("pfId").value || STATE.cloneFromId || null,
      protocol: document.getElementById("pfProtocol").value,
      base_url: document.getElementById("pfBaseUrl").value,
      api_key: document.getElementById("pfApiKey").value,
      allow_empty_key: document.getElementById("pfAllowEmptyKey").checked,
      custom_headers: document.getElementById("pfCustomHeaders").value.trim() || "{}",
    });
    if (res.ok) {
      document.getElementById("fetchedModelsList").innerHTML = res.models.map((m) => `<option value="${esc(m)}"></option>`).join("");
      hint.textContent = `${res.models.length} models fetched`;
    } else {
      hint.textContent = res.error;
      showToast(res.error, true);
    }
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
    if (res.ok) {
      STATE.profiles = res.profiles;
      forceCloseEditorDrawer();
      renderProfiles();
      showToast(t("toast_saved_profile"));
    } else {
      showToast(res.error, true);
    }
  });

  // View 02: Presets, Tag Select, Run & Export
  document.querySelectorAll(".preset-btn").forEach((b) => b.addEventListener("click", () => applyPreset(b.dataset.preset)));
  document.getElementById("toggleConfigBtn").addEventListener("click", () => toggleConfigTray());
  document.getElementById("toggleMethodHelpBtn").addEventListener("click", () => document.getElementById("methodHelpBox").classList.toggle("hidden"));
  document.getElementById("toggleModulesBtn").addEventListener("click", (e) => {
    const panel = document.getElementById("moduleChecksPanel");
    const compact = document.getElementById("modulesCompactSummary");
    const hidden = panel.classList.toggle("hidden");
    compact.classList.toggle("hidden", !hidden);
    e.target.textContent = hidden ? t("btn_expand_mod") : t("btn_collapse_mod");
  });
  document.getElementById("moduleChecksPanel").addEventListener("change", () => { setPresetActive("custom"); updateBenchCostPreview(); });
  document.getElementById("benchProfileList").addEventListener("change", updateBenchCostPreview);

  document.getElementById("benchTagSelectBar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bench-tag]");
    if (!btn) return;
    const tag = btn.dataset.benchTag;
    document.querySelectorAll(".bench-prof-chk").forEach((c) => {
      const tags = (c.dataset.tags || "").split(",").map((x) => x.trim());
      if (tags.includes(tag) && c.dataset.placeholder === "0") c.checked = true;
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
    const tr = e.target.closest("tr[data-run-id]");
    if (tr) selectBenchRun(Number(tr.dataset.runId), true);
  });

  document.getElementById("startBenchBtn").addEventListener("click", async () => {
    const btn = document.getElementById("startBenchBtn");
    const ids = [...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value));
    if (!ids.length) return;
    if (btn.dataset.needConfirm === "1" && btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.classList.add("confirming");
      const ph = Number(btn.dataset.phCount || 0);
      btn.textContent = ph > 0 ? t("confirm_ph_run", { ph }) : t("confirm_high_cost", { cost: btn.dataset.estDisp });
      btn._armTimer = setTimeout(resetBenchConfirmState, 4000);
      return;
    }
    resetBenchConfirmState();
    const res = await callApi("start_benchmark", ids, readBenchOptions());
    if (!res.ok) { showToast(res.error, true); return; }
    STATE.renderedLogCount = 0;
    STATE.renderedResultCount = 0;
    STATE.benchResults = [];
    STATE.benchInspectingId = null;
    document.getElementById("benchLogBox").textContent = "";
    btn.disabled = true;
    document.getElementById("stopBenchBtn").classList.remove("hidden");
    toggleConfigTray(true);
    setInspectorTab("bench", "logs");
    document.getElementById("benchResultsBody").innerHTML = `<tr><td colspan="5" class="empty-cell">${esc(t("bench_running_hint"))}</td></tr>`;
    STATE.benchPollTimer = setInterval(pollBenchmark, 450);
  });

  document.getElementById("stopBenchBtn").addEventListener("click", async () => { await callApi("stop_benchmark"); });

  document.getElementById("exportCurrentBtn").addEventListener("click", async () => {
    if (!STATE.currentBatchRunIds.length) return;
    const fmt = document.getElementById("benchExportFmt").value;
    const res = await callApi("export_runs", STATE.currentBatchRunIds, fmt, STATE.lang);
    await handleExportResult(res);
  });

  // View 03: Blind Arena & Custom Prompt CRUD
  document.getElementById("blindPresetSelect").addEventListener("change", syncBlindPromptSelection);

  document.getElementById("saveCustomPromptBtn").addEventListener("click", async () => {
    const titleInp = document.getElementById("customPromptTitleInput");
    const promptText = document.getElementById("blindPromptInput").value.trim();
    if (!promptText) { showToast("Prompt text is empty", true); return; }
    if (titleInp.classList.contains("hidden")) {
      titleInp.classList.remove("hidden");
      titleInp.value = "";
      titleInp.focus();
      return;
    }
    const title = titleInp.value.trim() || promptText.slice(0, 28);
    const res = await callApi("save_custom_prompt", { title, prompt: promptText });
    if (res.ok) {
      STATE.customPrompts = res.custom_prompts || [];
      titleInp.classList.add("hidden");
      renderBlindPrompts();
      document.getElementById("blindPresetSelect").value = `c:${res.prompt.id}`;
      syncBlindPromptSelection();
      showToast(t("toast_prompt_saved"));
    } else {
      showToast(res.error, true);
    }
  });

  document.getElementById("delCustomPromptBtn").addEventListener("click", async () => {
    const val = document.getElementById("blindPresetSelect").value;
    if (!val.startsWith("c:")) return;
    const id = Number(val.slice(2));
    const res = await callApi("delete_custom_prompt", id);
    if (res.ok) {
      STATE.customPrompts = res.custom_prompts || [];
      renderBlindPrompts();
      showToast(t("toast_prompt_deleted"));
    }
  });

  document.getElementById("runBlindBtn").addEventListener("click", async () => {
    const leftId = Number(document.getElementById("blindLeftSelect").value || 0);
    const rightId = Number(document.getElementById("blindRightSelect").value || 0);
    if (leftId === rightId) { showToast("Station A and Station B must be different", true); return; }
    const sel = document.getElementById("blindPresetSelect");
    const promptTitle = sel.options[sel.selectedIndex]?.textContent || "Custom";
    const promptText = document.getElementById("blindPromptInput").value.trim();
    const res = await callApi("start_blind_test", {
      left_id: leftId, right_id: rightId, prompt_title: promptTitle, prompt_text: promptText,
      blind_mode: document.getElementById("blindMaskCheck").checked,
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
      STATE.activeBlind.winner = winnerName;
      STATE.revealedBlind = true;
      renderBlindResult();
      const res = await callApi("vote_blind_winner", STATE.activeBlind.id, winnerName);
      if (res.ok) { STATE.blindHistory = res.blind_history || []; renderBlindHistory(); }
    });
  });

  // View 04: History Filter, Sort, Master-Detail & Multi-Format Export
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

  document.getElementById("historyCheckAll").addEventListener("change", (e) => {
    document.querySelectorAll(".hist-chk").forEach((c) => { c.checked = e.target.checked; });
    updateHistoryExportButton();
  });
  document.getElementById("historyTableBody").addEventListener("change", (e) => { if (e.target.classList.contains("hist-chk")) updateHistoryExportButton(); });

  document.getElementById("historyTableBody").addEventListener("click", (e) => {
    if (e.target.closest("input[type='checkbox']")) return;
    const btn = e.target.closest("button[data-action]");
    if (btn) {
      if (btn.dataset.action === "clear-filter") { document.getElementById("historyFilterInput").value = ""; runHistoryFilter(); return; }
      const id = Number(btn.dataset.id);
      if (btn.dataset.action === "delete") {
        armDeleteButton(btn, async () => {
          const res = await callApi("delete_run", id);
          if (res.ok) { STATE.runs = await callApi("list_runs", STATE.historyFilter); renderHistory(); }
        });
      }
      return;
    }
    const tr = e.target.closest("tr[data-run-id]");
    if (tr) showRunDetail(Number(tr.dataset.runId));
  });

  document.getElementById("exportSelectedHistoryBtn").addEventListener("click", async () => {
    const ids = [...document.querySelectorAll(".hist-chk:checked")].map((c) => Number(c.value));
    if (!ids.length) return;
    const fmt = document.getElementById("historyExportFmt").value;
    const res = await callApi("export_runs", ids, fmt, STATE.lang);
    await handleExportResult(res);
  });

  // View 05: Theme Gallery, Custom Theme Engine, Workload & FX
  document.getElementById("themeGalleryGrid").addEventListener("click", async (e) => {
    const card = e.target.closest("button[data-theme-id]");
    if (!card) return;
    STATE.themePreset = card.dataset.themeId;
    delete STATE.customTheme.accent;
    await persistThemeState();
    showToast(t("toast_theme_saved"));
  });

  document.getElementById("setAccentColor").addEventListener("input", (e) => {
    STATE.customTheme.accent = e.target.value;
    applyCurrentTheme();
  });
  document.getElementById("setAccentColor").addEventListener("change", () => persistThemeState());

  document.getElementById("resetAccentBtn").addEventListener("click", async () => {
    delete STATE.customTheme.accent;
    delete STATE.customTheme.bg_light;
    delete STATE.customTheme.bg_dark;
    await persistThemeState();
    showToast(t("toast_theme_saved"));
  });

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
      const l = document.getElementById("setBgLightHex").value.trim();
      const d = document.getElementById("setBgDarkHex").value.trim();
      if (l) STATE.customTheme.bg_light = l; else delete STATE.customTheme.bg_light;
      if (d) STATE.customTheme.bg_dark = d; else delete STATE.customTheme.bg_dark;
      await persistThemeState();
    });
  });

  document.getElementById("exportThemeBtn").addEventListener("click", () => {
    const payload = {
      schema: "relaybench.theme.v1",
      theme_preset: STATE.themePreset,
      theme_mode: STATE.themeMode,
      custom_theme: STATE.customTheme,
    };
    triggerBrowserDownload(`relaybench_theme_${STATE.themePreset}.json`, JSON.stringify(payload, null, 2), "application/json");
    showToast(t("toast_exported", { name: `relaybench_theme_${STATE.themePreset}.json` }));
  });

  document.getElementById("importThemeBtn").addEventListener("click", () => document.getElementById("importThemeFileInput").click());
  document.getElementById("importThemeFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      e.target.value = "";
      if (obj.theme_preset && window.RB_THEMES[obj.theme_preset]) STATE.themePreset = obj.theme_preset;
      if (["auto", "light", "dark"].includes(obj.theme_mode)) STATE.themeMode = obj.theme_mode;
      if (obj.custom_theme && typeof obj.custom_theme === "object") STATE.customTheme = obj.custom_theme;
      await persistThemeState();
      showToast(t("toast_theme_saved"));
    } catch (err) {
      showToast(`Invalid Theme JSON: ${err}`, true);
    }
  });

  document.getElementById("setWorkloadSelect").addEventListener("change", (e) => {
    const wl = e.target.value;
    STATE.workloadPreset = wl;
    const preset = window.RB_WORKLOAD_PRESETS[wl];
    if (preset) {
      STATE.scoringWeights = Object.assign({}, preset.weights);
      STATE.trafficMix = Object.assign({}, preset.traffic_mix);
      syncPersonalizationInputs();
    }
  });

  document.querySelectorAll(".weight-inp, .mix-inp").forEach((el) => {
    el.addEventListener("input", () => {
      STATE.workloadPreset = "custom";
      document.getElementById("setWorkloadSelect").value = "custom";
      updateWeightSumReadout();
    });
  });

  document.getElementById("savePersonalBtn").addEventListener("click", async () => {
    STATE.displayCurrency = document.getElementById("setDisplayCurrency").value;
    STATE.fxRates = {
      USD: 1.0,
      RMB: Math.max(0.01, Number(document.getElementById("fxRmb").value || 7.2)),
      EUR: Math.max(0.01, Number(document.getElementById("fxEur").value || 0.92)),
      JPY: Math.max(0.1, Number(document.getElementById("fxJpy").value || 155)),
    };
    STATE.scoringWeights = {
      speed: Math.max(0, Number(document.getElementById("wSpeed").value || 0)),
      cache: Math.max(0, Number(document.getElementById("wCache").value || 0)),
      tool: Math.max(0, Number(document.getElementById("wTool").value || 0)),
      concurrency: Math.max(0, Number(document.getElementById("wConc").value || 0)),
      audit: Math.max(0, Number(document.getElementById("wAudit").value || 0)),
      needle: Math.max(0, Number(document.getElementById("wNeedle").value || 0)),
    };
    STATE.trafficMix = {
      fresh_in: Math.max(0, Number(document.getElementById("mixIn").value || 0)),
      output: Math.max(0, Number(document.getElementById("mixOut").value || 0)),
      cache_write: Math.max(0, Number(document.getElementById("mixCW").value || 0)),
      cache_reusable: Math.max(0, Number(document.getElementById("mixCR").value || 0)),
    };
    const timeoutSec = Math.max(15, Math.min(600, Number(document.getElementById("setGlobalTimeout").value || 90)));
    const res = await callApi("save_settings", {
      display_currency: STATE.displayCurrency,
      fx_rates_json: JSON.stringify(STATE.fxRates),
      workload_preset: STATE.workloadPreset,
      scoring_weights_json: JSON.stringify(STATE.scoringWeights),
      traffic_mix_json: JSON.stringify(STATE.trafficMix),
      timeout_sec: String(timeoutSec),
    });
    if (res.ok) {
      STATE.settings = res.settings;
      renderMethodHelpBox();
      updateBenchCostPreview();
      renderBenchResults(STATE.benchResults);
      renderHistory();
      updateHeaderContext();
      showToast(t("toast_personal_saved"));
    }
  });

  document.getElementById("resetPersonalBtn").addEventListener("click", () => {
    STATE.workloadPreset = "coding_agent";
    STATE.displayCurrency = "RMB";
    STATE.fxRates = { USD: 1.0, RMB: 7.2, EUR: 0.92, JPY: 155.0 };
    STATE.scoringWeights = Object.assign({}, window.RB_WORKLOAD_PRESETS.coding_agent.weights);
    STATE.trafficMix = Object.assign({}, window.RB_WORKLOAD_PRESETS.coding_agent.traffic_mix);
    document.getElementById("setWorkloadSelect").value = "coding_agent";
    document.getElementById("setDisplayCurrency").value = "RMB";
    document.getElementById("setGlobalTimeout").value = 90;
    syncPersonalizationInputs();
    document.getElementById("savePersonalBtn").click();
  });
}

let _eventsBound = false;
let _booted = false;
async function initApp() {
  if (_booted) return;
  if (!_eventsBound) {
    _eventsBound = true;
    bindEvents();
  }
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
  const initLang = detectInitialLang(STATE.settings.language);
  applyLanguageUI(initLang);
  applyPreset("quick");
}

window.addEventListener("pywebviewready", () => {
  initApp().catch((err) => showToast(`Bootstrap failed: ${err}`, true));
});
window.addEventListener("DOMContentLoaded", () => {
  const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
  if (isHttp || (window.pywebview && window.pywebview.api)) {
    initApp().catch((err) => showToast(`Bootstrap failed: ${err}`, true));
  }
});
