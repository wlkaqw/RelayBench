const STATE = {
  currentView: "profiles",
  settings: {},
  profiles: [],
  profileFilter: "all",
  runs: [],
  historyFilter: "",
  inspectingRunId: null,
  benchResults: [],
  benchInspectingId: null,
  benchInspectorTab: "diag",
  historyInspectorTab: "diag",
  blindPrompts: [],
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

const VIEW_TITLES = {
  profiles: "站点与模型库",
  bench: "全面体检台",
  blind: "左右分屏盲测",
  history: "历史与报表",
};

const PROTO_LABELS = {
  openai_chat: "OpenAI Chat",
  openai_responses: "OpenAI Resp",
  anthropic: "Anthropic",
  gemini: "Gemini",
};

const PROXY_LABELS = {
  system: "系统代理",
  direct: "直连",
  custom: "自定义代理",
};

function api() {
  return window.pywebview && window.pywebview.api;
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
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

function costToRmb(costObj) {
  if (!costObj || !costObj.has_price) return 999999;
  const mult = costObj.currency === "USD" ? 7.2 : 1.0;
  return Number(costObj.effective_100m || 0) * mult;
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
  openBtn.classList.toggle("hidden", !openPath);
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
  return html || `<p class="muted">（空输出）</p>`;
}

// ---------------- Shared Oscilloscope Diagnostics Renderer ----------------

function renderRunInspectorHTML(r) {
  if (!r) {
    return `
      <div class="inspector-empty">
        <div class="mono inspector-kicker">OSCILLOSCOPE INSPECTOR</div>
        <div class="inspector-empty-title">点选左侧任一实测样本</div>
        <p>此处将展示多轮粘滞缓存阶梯图、标价与实付账单溢价拆解，以及防偷换协议逐项核验。</p>
      </div>`;
  }

  const s = r.summary || {};
  const d = r.details || {};
  const c = s.cost_estimate || {};
  const sym = c.currency === "USD" ? "$" : "¥";
  const score = Number(s.overall_score || 0);
  const scoreColor = score >= 85 ? "var(--pass)" : (score < 60 ? "var(--fail)" : "var(--accent)");
  const rounds = Array.isArray(s.cache_rounds) ? s.cache_rounds : [];

  const premPct = c.has_price && c.ideal_100m > 0
    ? Math.round((c.effective_100m - c.ideal_100m) / c.ideal_100m * 100)
    : 0;

  // 单一陶土朱橙实底反白告警峰值：仅在掉缓存或协议异常时触发
  let alertHtml = "";
  if (s.cache_status === "FLAKY" || s.cache_status === "NO_CACHE") {
    const dropIdx = rounds.findIndex((pct, idx) => idx > 0 && pct < 35);
    const dropDesc = dropIdx > 0
      ? `第 ${dropIdx + 1} 轮前缀缓存骤降至 ${Math.round(rounds[dropIdx])}%，疑似上游号池轮换切号`
      : `多轮前缀缓存均值仅 ${s.cache_avg_hit ?? 0}%，无法稳定复用上下文`;
    const premMsg = premPct > 5 ? ` · 每亿 Token 实付溢价 +${premPct}%` : "";
    alertHtml = `
      <div class="diag-alert-strip">
        <strong>CACHE ANOMALY · ${esc(s.cache_status)}</strong>
        ${esc(dropDesc)}${esc(premMsg)}
      </div>`;
  } else if (s.spoof_status && !s.spoof_status.startsWith("PASS") && s.spoof_status !== "SKIP") {
    alertHtml = `
      <div class="diag-alert-strip">
        <strong>PROTOCOL / SPOOF WARNING</strong>
        ${esc((d.spoof?.warnings || []).join("；") || "返回协议或模型标识存在异常")}
      </div>`;
  }

  // 瑞士刻度示波缓存阶梯柱
  let oscHtml = "";
  if (rounds.length) {
    const cols = rounds.map((pct, i) => {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      const barH = Math.max(6, Math.round((p / 100) * 60));
      const cls = i === 0 ? "" : (p >= 80 ? "hi" : (p >= 35 ? "mid" : "lo"));
      const txtCls = i > 0 && p < 35 ? "style=\"color:var(--accent)\"" : "";
      return `
        <div class="osc-col">
          <span class="osc-pct mono" ${txtCls}>${p}%</span>
          <span class="osc-bar ${cls}" style="height:${barH}px"></span>
        </div>`;
    }).join("");
    const labels = rounds.map((pct, i) => {
      if (i === 0) return `<span>T1 WRITE</span>`;
      return `<span>T${i + 1} ${pct >= 80 ? "HIT" : (pct < 35 ? "DROP" : "PART")}</span>`;
    }).join("");
    oscHtml = `
      <div class="osc-section">
        <div class="osc-head mono">
          <span class="muted">STICKY CACHE CURVE · 均值 ${s.cache_avg_hit != null ? fmtNum(s.cache_avg_hit, 1) + "%" : "-"}</span>
          ${statusTag(s.cache_status)}
        </div>
        <div class="osc-bars">${cols}</div>
        <div class="osc-labels mono">${labels}</div>
      </div>`;
  }

  // 标价理论 vs 实测账单
  const billHtml = c.has_price
    ? `
      <div class="bill-strip">
        <div>
          <div class="mono sub-inline">REAL BILL / 100M TOKENS</div>
          <div class="bill-main mono">${sym}${fmtNum(c.effective_100m, 2)}</div>
        </div>
        <div class="mono" style="text-align:right;font-size:var(--fs-xs);">
          <div class="muted">理论标价 ${sym}${fmtNum(c.ideal_100m, 2)}</div>
          <div class="${premPct > 15 ? "bill-prem" : "muted"}">${premPct > 0 ? `+${premPct}% 掉缓存溢价` : "零缓存损耗"}</div>
        </div>
      </div>`
    : `
      <div class="bill-strip">
        <span class="mono sub-inline">REAL BILL / 100M TOKENS</span>
        <span class="muted" style="font-size:var(--fs-xs);">未配置单价，可在 01 站点库补充</span>
      </div>`;

  const spoofNote = (d.spoof?.warnings || []).length
    ? d.spoof.warnings.join("；")
    : (d.audit?.spoof_note || "协议与返回 ID 校验一致");
  const needleDesc = Array.isArray(d.needle) && d.needle.length
    ? d.needle.map((n) => `${n.tier_k}K ${n.matched ? "PASS" : "FAIL"} (${n.elapsed}s)`).join(" / ")
    : (s.needle_status || "未运行");
  const returnedModel = s.returned_model || d.speed?.model_returned || r.model || "-";
  const respId = s.response_id || d.speed?.response_id || "-";

  return `
    <div class="diag-top">
      <div>
        <div class="mono inspector-kicker">${esc(PROTO_LABELS[r.protocol] || r.protocol)} · ${esc(PROXY_LABELS[r.proxy_mode] || r.proxy_mode || "-")}</div>
        <div class="diag-station">${esc(r.profile_name)}</div>
        <div class="sub-meta">${esc(r.model)}</div>
      </div>
      <div class="diag-score-box">
        <div class="diag-score-num mono" style="color:${scoreColor}">${score}</div>
        <div class="sub-meta">/ 100 分</div>
      </div>
    </div>
    ${alertHtml}
    ${oscHtml}
    ${billHtml}
    <ul class="kv-list">
      <li><span class="kv-key">首字 / 流式吞吐</span><span class="kv-val mono">${fmtNum(s.ttfb, 2)}s · ${fmtNum(s.tps, 1)} t/s</span></li>
      <li><span class="kv-key">Tool / 并发稳定性</span><span class="kv-val mono">${esc(s.tool_status || "-")} · ${esc(s.concurrency_status || "-")}</span></li>
      <li><span class="kv-key">协议与防伪校验</span><span class="kv-val">${esc(spoofNote)}</span></li>
      <li><span class="kv-key">推理链 / 逻辑陷阱</span><span class="kv-val mono">${esc(s.reasoning_status || d.audit?.reasoning_status || "-")} · ${esc(s.logic_status || "-")}</span></li>
      <li><span class="kv-key">长文捞针 / Agentic</span><span class="kv-val mono">${esc(needleDesc)} · ${esc(s.agentic_status || "-")}</span></li>
      <li><span class="kv-key">实返模型 / Resp ID</span><span class="kv-val mono">${esc(returnedModel)} · ${esc(String(respId).slice(0, 22))}</span></li>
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

// ---------------- Navigation & Dynamic Header ----------------

function updateHeaderContext() {
  const v = STATE.currentView;
  document.getElementById("pageHeadline").textContent = VIEW_TITLES[v] || "";
  const pill = document.getElementById("pageContextPill");
  const readyCnt = STATE.profiles.filter((p) => !p.is_placeholder).length;
  const todoCnt = STATE.profiles.length - readyCnt;

  if (v === "profiles") {
    pill.textContent = `${STATE.profiles.length} 配置 · ${readyCnt} 就绪 / ${todoCnt} 待填 Key`;
  } else if (v === "bench") {
    const checked = document.querySelectorAll(".bench-prof-chk:checked").length;
    pill.textContent = `已选 ${checked} 站 · ${PROXY_LABELS[STATE.settings.proxy_mode || "system"]}`;
  } else if (v === "blind") {
    pill.textContent = `累计盲测 ${STATE.blindHistory.length} 场`;
  } else if (v === "history") {
    pill.textContent = STATE.historyFilter
      ? `筛选「${STATE.historyFilter}」命中 ${STATE.runs.length} 条`
      : `本地存档 ${STATE.runs.length} 条样本`;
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

function applyTheme(mode) {
  const safe = ["auto", "light", "dark"].includes(mode) ? mode : "auto";
  document.documentElement.setAttribute("data-theme", safe);
  document.getElementById("themeModeSelect").value = safe;
}

function renderSettings() {
  const s = STATE.settings || {};
  const mode = s.proxy_mode || "system";
  document.getElementById("proxyModeSelect").value = mode;
  const customInput = document.getElementById("customProxyInput");
  customInput.value = s.custom_proxy || "http://127.0.0.1:7897";
  customInput.classList.toggle("hidden", mode !== "custom");
  document.getElementById("saveProxyBtn").classList.toggle("hidden", mode !== "custom");

  const fullPath = s.db_path || "data/relaybench.db";
  const shortPath = fullPath.split(/[\\/]/).slice(-2).join("\\");
  const railBadge = document.getElementById("dbPathLabel");
  if (railBadge) railBadge.title = `Windows DPAPI 本机密钥加密 · ${fullPath}`;
  const dpapiNote = document.getElementById("dpapiStatusNote");
  if (dpapiNote) {
    dpapiNote.textContent = `DPAPI 加密 · ${shortPath}`;
    dpapiNote.title = fullPath;
  }
  applyTheme(s.theme_mode || "auto");
}

// ---------------- View 01: Profiles, Modal Focus Trap & Dirty Guard ----------------

function getFormSnapshot() {
  return JSON.stringify([
    document.getElementById("pfName").value,
    document.getElementById("pfProtocol").value,
    document.getElementById("pfCurrency").value,
    document.getElementById("pfBaseUrl").value,
    document.getElementById("pfApiKey").value,
    document.getElementById("pfModel").value,
    document.getElementById("pfPriceIn").value,
    document.getElementById("pfPriceOut").value,
    document.getElementById("pfPriceCR").value,
    document.getElementById("pfPriceCW").value,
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
  const subBtn = document.getElementById("saveProfileSubmitBtn");
  subBtn.textContent = mode === "edit" ? "更新站点 (Ctrl+Enter)" : "加密保存 (Ctrl+Enter)";
  const cancelBtn = document.getElementById("cancelEditBtn");
  cancelBtn.textContent = "取消编辑";
  cancelBtn.dataset.armed = "0";
  cancelBtn.classList.remove("confirming");
  document.getElementById("pfApiKey").type = "password";
  document.getElementById("toggleKeyVisBtn").textContent = "显示";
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
  if (!dirty) {
    forceCloseEditorDrawer();
    return;
  }
  const btn = document.getElementById("cancelEditBtn");
  if (btn.dataset.armed === "1") {
    clearTimeout(btn._armTimer);
    forceCloseEditorDrawer();
    return;
  }
  btn.dataset.armed = "1";
  btn.textContent = "确认放弃修改?";
  btn.classList.add("confirming");
  btn.focus();
  showToast("当前表单有未保存修改，再点一次「确认放弃修改?」或按 Esc 放弃", true);
  btn._armTimer = setTimeout(() => {
    btn.dataset.armed = "0";
    btn.textContent = "取消编辑";
    btn.classList.remove("confirming");
  }, 3500);
}

function resetProfileForm() {
  STATE.editingProfileId = null;
  STATE.cloneFromId = null;
  document.getElementById("pfId").value = "";
  document.getElementById("editorTitle").textContent = "新建中转站配置";
  document.getElementById("pfName").value = "";
  document.getElementById("pfProtocol").value = "openai_chat";
  document.getElementById("pfCurrency").value = "RMB";
  document.getElementById("pfBaseUrl").value = "";
  document.getElementById("pfApiKey").value = "";
  document.getElementById("pfApiKey").placeholder = "sk-...";
  document.getElementById("pfModel").value = "";
  document.getElementById("pfPriceIn").value = "";
  document.getElementById("pfPriceOut").value = "";
  document.getElementById("pfPriceCR").value = "";
  document.getElementById("pfPriceCW").value = "";
  document.getElementById("pfNotes").value = "";
  document.getElementById("fetchModelsHint").textContent = "拉取成功后可在输入框下拉选择";
}

function loadProfileIntoForm(id, asClone = false) {
  const p = STATE.profiles.find((x) => x.id === id);
  if (!p) return;
  if (asClone) {
    STATE.editingProfileId = null;
    STATE.cloneFromId = p.id;
    document.getElementById("pfId").value = "";
    document.getElementById("editorTitle").textContent = `克隆新建（基于 ${p.name}）`;
    document.getElementById("pfName").value = `${p.name}-副本`;
    document.getElementById("pfApiKey").placeholder = p.is_placeholder
      ? "请输入真实 API Key"
      : `留空将沿用原站加密 Key (${p.api_key_masked})`;
  } else {
    STATE.editingProfileId = id;
    STATE.cloneFromId = null;
    document.getElementById("pfId").value = p.id;
    document.getElementById("editorTitle").textContent = `编辑站点：${p.name}`;
    document.getElementById("pfName").value = p.name;
    document.getElementById("pfApiKey").placeholder = p.is_placeholder
      ? "尚未设置真实 Key，请在此填入 sk-..."
      : `已保存 ${p.api_key_masked}（留空保留原 Key）`;
  }
  document.getElementById("pfProtocol").value = p.protocol;
  document.getElementById("pfCurrency").value = p.currency || "RMB";
  document.getElementById("pfBaseUrl").value = p.base_url;
  document.getElementById("pfApiKey").value = "";
  document.getElementById("pfModel").value = p.model;
  document.getElementById("pfPriceIn").value = p.price_in || "";
  document.getElementById("pfPriceOut").value = p.price_out || "";
  document.getElementById("pfPriceCR").value = p.price_cache_read || "";
  document.getElementById("pfPriceCW").value = p.price_cache_write || "";
  document.getElementById("pfNotes").value = p.notes || "";
  renderProfiles();
  openEditorDrawer(asClone ? "new" : "edit");
}

function getOrderedProfiles() {
  const ready = STATE.profiles.filter((p) => !p.is_placeholder);
  const todo = STATE.profiles.filter((p) => p.is_placeholder);
  return [...ready, ...todo];
}

function renderProfiles() {
  const ordered = getOrderedProfiles();
  const filtered = ordered.filter((p) => {
    if (STATE.profileFilter === "ready") return !p.is_placeholder;
    if (STATE.profileFilter === "placeholder") return p.is_placeholder;
    return true;
  });
  document.getElementById("profileCount").textContent = filtered.length;

  const tbody = document.getElementById("profilesTableBody");
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">当前筛选下无站点配置</td></tr>`;
  } else {
    tbody.innerHTML = filtered.map((p) => {
      const sym = p.currency === "USD" ? "$" : "¥";
      const priceTxt = (p.price_in || p.price_out)
        ? `${sym}${p.price_in} / ${sym}${p.price_out} / ${sym}${p.price_cache_read}`
        : `<span class="muted">未填单价</span>`;
      const stateBadge = p.is_placeholder ? tagHtml("待填 Key", "warn") : tagHtml("就绪", "pass");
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
          <td class="mono muted nowrap">${p.is_placeholder ? "未设置" : esc(p.api_key_masked)}</td>
          <td class="num nowrap">${priceTxt}</td>
          <td>
            <div class="action-cell">
              <button type="button" class="btn-link" data-action="edit" data-id="${p.id}">编辑</button>
              <button type="button" class="btn-link" data-action="clone" data-id="${p.id}">克隆</button>
              <button type="button" class="btn-danger-link" data-action="delete" data-id="${p.id}">删除</button>
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  // 同步视图 02 选站清单
  const prevChecked = new Set([...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value)));
  const chkWrap = document.getElementById("benchProfileList");
  if (!ordered.length) {
    chkWrap.innerHTML = `<div class="muted">请先到「01 站点与模型库」添加站点</div>`;
  } else {
    chkWrap.innerHTML = ordered.map((p) => {
      const checkedAttr = prevChecked.has(p.id) ? "checked" : "";
      const phCls = p.is_placeholder ? "placeholder" : "";
      const badge = p.is_placeholder ? ` ${tagHtml("待填 Key", "warn")}` : "";
      return `
        <label class="profile-chk-item ${phCls}">
          <input type="checkbox" class="bench-prof-chk" value="${p.id}" data-placeholder="${p.is_placeholder ? 1 : 0}" ${checkedAttr} />
          <div style="min-width:0;">
            <strong>${esc(p.name)}${badge}</strong>
            <small>${esc(PROTO_LABELS[p.protocol] || p.protocol)} · ${esc(p.model)}</small>
          </div>
        </label>`;
    }).join("");
  }

  // 同步视图 03 盲测下拉框
  const readyProfiles = ordered.filter((p) => !p.is_placeholder);
  const opts = ordered.map(
    (p) => `<option value="${p.id}">${p.is_placeholder ? "[待填 Key] " : ""}${esc(p.name)} (${esc(p.model)})</option>`
  ).join("");
  const leftSel = document.getElementById("blindLeftSelect");
  const rightSel = document.getElementById("blindRightSelect");
  leftSel.innerHTML = opts || `<option value="">请先添加站点</option>`;
  rightSel.innerHTML = opts || `<option value="">请先添加站点</option>`;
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
  if (btn.dataset.armed === "1") {
    clearTimeout(btn._armTimer);
    onConfirm();
    return;
  }
  btn.dataset.armed = "1";
  const orig = btn.textContent;
  btn.textContent = "确认删除?";
  btn.classList.add("confirming");
  btn._armTimer = setTimeout(() => {
    btn.dataset.armed = "0";
    btn.textContent = orig;
    btn.classList.remove("confirming");
  }, 3000);
}

// ---------------- View 02: Benchmark Workbench & Master-Detail Inspector ----------------

function toggleConfigTray(forceCollapsed) {
  const tray = document.getElementById("benchConfigTray");
  const btn = document.getElementById("toggleConfigBtn");
  const collapsed = typeof forceCollapsed === "boolean"
    ? tray.classList.toggle("collapsed", forceCollapsed)
    : tray.classList.toggle("collapsed");
  btn.setAttribute("aria-expanded", String(!collapsed));
  btn.textContent = collapsed ? "展开选站与模块 ▾" : "收起选站与模块 ▴";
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
  let inTok = 0;
  let outTok = 0;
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
  btn.textContent = "开始批量体检";
}

function updateBenchCostPreview() {
  const opt = readBenchOptions();
  const checkedIds = [...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value));
  const readyChks = [...document.querySelectorAll('.bench-prof-chk[data-placeholder="0"]')];
  const allReadyChecked = readyChks.length > 0 && readyChks.every((c) => c.checked);

  document.getElementById("benchProfileHeading").textContent =
    `1. 待测站点（${checkedIds.length}/${readyChks.length} 就绪）`;
  document.getElementById("selectAllProfilesBtn").textContent = allReadyChecked ? "取消全选" : "全选就绪";

  const preview = document.getElementById("benchCostPreview");
  const summaryEl = document.getElementById("benchPresetSummary");
  const compactMod = document.getElementById("modulesCompactSummary");

  const parts = [];
  if (opt.core_speed) parts.push("速度");
  if (opt.core_cache) parts.push(`${opt.cache_rounds}轮缓存`);
  if (opt.core_tool) parts.push("Tool");
  if (opt.core_concurrency) parts.push(`${opt.concurrency}并发`);
  if (opt.audit_pack) parts.push("防伪审计");
  if (opt.agentic_loop) parts.push("Agentic闭环");
  if (opt.needle_tiers.length) parts.push(`捞针 ${opt.needle_tiers.join("/")}K`);
  const desc = parts.length ? parts.join(" · ") : "未勾选任何模块";
  summaryEl.textContent = desc;
  compactMod.textContent = desc;

  const startBtn = document.getElementById("startBenchBtn");
  resetBenchConfirmState();
  const running = Boolean(STATE.benchPollTimer);

  if (!checkedIds.length || !parts.length) {
    preview.textContent = !checkedIds.length ? "请勾选待测站点" : "请至少勾选一个模块";
    preview.classList.remove("warn");
    if (!running) startBtn.disabled = true;
    startBtn.dataset.needConfirm = "0";
    updateHeaderContext();
    return;
  }

  if (!running) startBtn.disabled = false;
  const { inTok, outTok } = estimateTokensPerStation(opt);
  let totalRmb = 0;
  let placeholderWarn = 0;
  for (const id of checkedIds) {
    const p = STATE.profiles.find((x) => x.id === id);
    if (!p) continue;
    if (p.is_placeholder) placeholderWarn++;
    const mult = p.currency === "USD" ? 7.2 : 1.0;
    totalRmb += ((inTok / 1e6) * (p.price_in || 0) + (outTok / 1e6) * (p.price_out || 0)) * mult;
  }
  const tokK = Math.round((inTok + outTok) * checkedIds.length / 1000);
  startBtn.dataset.needConfirm = (placeholderWarn > 0 || totalRmb >= 1.0) ? "1" : "0";
  startBtn.dataset.estRmb = totalRmb.toFixed(2);
  startBtn.dataset.phCount = String(placeholderWarn);

  if (placeholderWarn > 0) {
    preview.textContent = `含 ${placeholderWarn} 个待填 Key 站 · ~${tokK}K tok · 预估 ¥${totalRmb.toFixed(3)}`;
    preview.classList.add("warn");
  } else {
    preview.textContent = `已选 ${checkedIds.length} 站 · ~${tokK}K tok · 预估 ¥${totalRmb.toFixed(3)}`;
    preview.classList.toggle("warn", totalRmb >= 1.0);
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
    toggleBtn.textContent = "展开微调";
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
    toggleBtn.textContent = "展开微调";
  } else {
    panel.classList.remove("hidden");
    compact.classList.add("hidden");
    toggleBtn.textContent = "收起微调";
  }
  updateBenchCostPreview();
}

function renderScoreBar(score) {
  const val = Number(score || 0);
  const cls = val >= 85 ? "good" : (val < 60 ? "bad" : "");
  return `
    <span class="score-cell">
      <span class="score-bar" aria-hidden="true"><span class="score-bar-fill ${cls}" style="width:${Math.min(100, val)}%"></span></span>
      <strong>${val}</strong>
    </span>`;
}

function renderCacheMicroBars(rounds, status) {
  if (!rounds || !rounds.length) return statusTag(status);
  const bars = rounds.map((pct, i) => {
    const h = Math.max(15, Math.min(100, Math.round(pct)));
    const cls = i === 0 ? "" : (pct >= 80 ? "hi" : (pct >= 35 ? "mid" : "lo"));
    return `<span class="cache-bar-col ${cls}" style="height:${h}%" title="R${i + 1}: ${pct}%"></span>`;
  }).join("");
  return `
    <div>
      <span class="cache-inline"><span class="cache-bars" aria-hidden="true">${bars}</span>${statusTag(status)}</span>
      <div class="sub-meta">${rounds.map((x) => `${Math.round(x)}%`).join("→")}</div>
    </div>`;
}

function renderAuditStack(spoof, logic) {
  return `<div class="badge-stack">${statusTag(spoof, "防伪")}${statusTag(logic, "逻辑")}</div>`;
}

function selectBenchRun(id, switchToDiag = true) {
  STATE.benchInspectingId = id;
  const r = STATE.benchResults.find((x) => x.id === id) || null;
  document.getElementById("benchDiagPanel").innerHTML = renderRunInspectorHTML(r);
  document.getElementById("benchJsonBox").textContent = r
    ? JSON.stringify({ summary: r.summary, details: r.details }, null, 2)
    : "尚无选中记录的 JSON 详情";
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
    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">勾选上方就绪站点并点击「开始批量体检」，点击任一结果行即可在右侧展开完整示波诊断、并发与防伪逐项核验</td></tr>`;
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
    const sym = c.currency === "USD" ? "$" : "¥";
    let costHtml = `<span class="muted">未填</span>`;
    if (c.has_price) {
      const prem = c.ideal_100m > 0 ? Math.round((c.effective_100m - c.ideal_100m) / c.ideal_100m * 100) : 0;
      const premTxt = prem > 5 ? ` · +${prem}%` : "";
      costHtml = `<strong>${sym}${fmtNum(c.effective_100m, 2)}</strong><div class="sub-meta">理论 ${sym}${fmtNum(c.ideal_100m, 2)}${premTxt}</div>`;
    }
    const isBest = STATE.benchResults.length > 1 && (s.overall_score || 0) === bestScore;
    const isSel = r.id === STATE.benchInspectingId;
    return `
      <tr class="clickable-row ${isBest ? "best-row" : ""} ${isSel ? "selected-row" : ""}" data-run-id="${r.id}">
        <td class="col-station"><strong>${esc(r.profile_name)}</strong>${isBest ? " " + tagHtml("榜首", "accent") : ""}<div class="sub-meta">${esc(r.model)}</div></td>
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
    const st = await api().get_benchmark_status();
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
      ? `运行中 ${fmtNum(st.elapsed, 0)}s · ${st.current_name || "..."} (${st.progress}/${st.total})`
      : (st.cancelled ? "已中止" : "已完成");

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
      STATE.runs = await api().list_runs(STATE.historyFilter);
      renderHistory();
      if (results.length) {
        selectBenchRun(STATE.benchInspectingId || results[0].id, true);
      }
      if (st.error) showToast(`体检异常：${st.error}`, true);
      else if (st.cancelled) showToast("已安全中止批量体检，已完成站点已保留");
      else showToast("批量体检完成，结果已保存到本地历史档案");
    }
  } catch (err) {
    clearInterval(STATE.benchPollTimer);
    STATE.benchPollTimer = null;
    document.getElementById("stopBenchBtn").classList.add("hidden");
    updateBenchCostPreview();
    showToast(`轮询通信异常：${err}`, true);
  }
}

// ---------------- View 03: Blind Arena & Win-Rate History ----------------

function renderBlindPrompts() {
  const sel = document.getElementById("blindPresetSelect");
  sel.innerHTML = STATE.blindPrompts.map(
    (p, idx) => `<option value="${idx}">${esc(p.title)}</option>`
  ).join("") + `<option value="custom">自定义题目</option>`;
  if (STATE.blindPrompts.length) {
    document.getElementById("blindPromptInput").value = STATE.blindPrompts[0].prompt;
  }
}

function renderBlindResult() {
  const b = STATE.activeBlind;
  if (!b) return;
  const masked = b.blind_mode && !STATE.revealedBlind;
  document.getElementById("blindALabel").textContent = masked ? "候选 A（盲测中）" : b.left_name;
  document.getElementById("blindAModel").textContent = masked ? "" : ` · ${b.left_model}`;
  document.getElementById("blindBLabel").textContent = masked ? "候选 B（盲测中）" : b.right_name;
  document.getElementById("blindBModel").textContent = masked ? "" : ` · ${b.right_model}`;

  const fmtM = (r) => r.ok
    ? `TTFB ${fmtNum(r.ttfb, 2)}s | 总 ${fmtNum(r.total, 2)}s | ${fmtNum(r.tps, 1)} t/s | ${r.output_tokens} tok`
    : `FAIL: ${r.error}`;
  document.getElementById("blindAMetrics").textContent = fmtM(b.left);
  document.getElementById("blindBMetrics").textContent = fmtM(b.right);
  document.getElementById("blindAOutput").innerHTML = b.left.ok ? renderSafeMarkdown(b.left.text) : `<p class="tag tag-fail">${esc(b.left.error)}</p>`;
  document.getElementById("blindBOutput").innerHTML = b.right.ok ? renderSafeMarkdown(b.right.text) : `<p class="tag tag-fail">${esc(b.right.error)}</p>`;

  const diffStrip = document.getElementById("blindDiffStrip");
  if (b.left.ok && b.right.ok) {
    const ttfbDiff = b.left.ttfb < b.right.ttfb
      ? `首字速度：A 快 ${Math.round((1 - b.left.ttfb / b.right.ttfb) * 100)}%`
      : `首字速度：B 快 ${Math.round((1 - b.right.ttfb / b.left.ttfb) * 100)}%`;
    const tpsDiff = b.left.tps >= b.right.tps
      ? `吞吐速率：A 高 ${Math.round((b.left.tps / Math.max(b.right.tps, 0.1) - 1) * 100)}%`
      : `吞吐速率：B 高 ${Math.round((b.right.tps / Math.max(b.left.tps, 0.1) - 1) * 100)}%`;
    diffStrip.innerHTML = `${tagHtml("量化速差", "accent")} <span class="mono">${ttfbDiff}</span> · <span class="mono">${tpsDiff}</span>`;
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
    summary.textContent = "尚无投票记录";
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">完成双站对比并点击下方投票按钮，此处将自动累计各站盲测胜率</td></tr>`;
    return;
  }
  const wins = {};
  for (const h of STATE.blindHistory) {
    if (h.winner && h.winner !== "平局") wins[h.winner] = (wins[h.winner] || 0) + 1;
  }
  const topWins = Object.entries(wins).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}胜`).join(" · ");
  summary.textContent = topWins ? `胜场排行：${topWins}` : "暂无单边胜出";

  tbody.innerHTML = STATE.blindHistory.map((h) => `
    <tr>
      <td class="mono muted nowrap">${fmtTime(h.created_at)}</td>
      <td>${esc(h.prompt_title)}</td>
      <td class="mono">${esc(h.left_name)} <span class="muted">vs</span> ${esc(h.right_name)}</td>
      <td>${h.winner ? tagHtml(h.winner, h.winner === "平局" ? "mute" : "accent") : tagHtml("未投票", "mute")}</td>
    </tr>
  `).join("");
  updateHeaderContext();
}

async function pollBlind() {
  try {
    const st = await api().get_blind_status();
    document.getElementById("blindElapsedLabel").textContent = st.running ? `已耗时 ${fmtNum(st.elapsed, 0)}s` : "";
    if (!st.running) {
      clearInterval(STATE.blindPollTimer);
      STATE.blindPollTimer = null;
      document.getElementById("runBlindBtn").disabled = false;
      document.getElementById("stopBlindBtn").classList.add("hidden");
      if (st.cancelled) {
        showToast("已取消前台等待（已发出的上游请求可能仍产生少量计费）");
        return;
      }
      if (st.error) {
        showToast(`盲测失败：${st.error}`, true);
        return;
      }
      STATE.activeBlind = st.result;
      STATE.revealedBlind = false;
      renderBlindResult();
      const boot = await api().get_bootstrap();
      STATE.blindHistory = boot.blind_history || [];
      renderBlindHistory();
      showToast("双站输出完成，可直接盲测对比并投票");
    }
  } catch (err) {
    clearInterval(STATE.blindPollTimer);
    STATE.blindPollTimer = null;
    document.getElementById("runBlindBtn").disabled = false;
    document.getElementById("stopBlindBtn").classList.add("hidden");
    showToast(`盲测轮询异常：${err}`, true);
  }
}

// ---------------- View 04: Charcoal KPI Band & Master-Detail Audit Ledger ----------------

function renderHistoryKpis() {
  const strip = document.getElementById("historyKpiStrip");
  if (!STATE.runs.length) {
    const sub = STATE.historyFilter ? `筛选「${STATE.historyFilter}」无匹配` : "等待首次体检";
    strip.innerHTML = `
      <div class="kpi-cell"><div class="kpi-label">TOP SCORE · 最高综合分</div><div class="kpi-value">-</div><div class="kpi-sub">${esc(sub)}</div></div>
      <div class="kpi-cell"><div class="kpi-label">MIN REAL BILL · 最低每亿</div><div class="kpi-value">-</div><div class="kpi-sub">统一人民币折算</div></div>
      <div class="kpi-cell"><div class="kpi-label">PEAK SPEED · 峰值吞吐</div><div class="kpi-value">-</div><div class="kpi-sub">-</div></div>
      <div class="kpi-cell"><div class="kpi-label">CACHE ANOMALY · 掉缓存预警</div><div class="kpi-value">0 条</div><div class="kpi-sub">SQLite 便携档案</div></div>`;
    return;
  }

  const bestScoreRun = [...STATE.runs].sort((a, b) => ((b.summary?.overall_score || 0) - (a.summary?.overall_score || 0)))[0];
  const pricedRuns = STATE.runs.filter((r) => r.summary?.cost_estimate?.has_price);
  const cheapestRun = pricedRuns.length
    ? [...pricedRuns].sort((a, b) => costToRmb(a.summary.cost_estimate) - costToRmb(b.summary.cost_estimate))[0]
    : null;
  const fastestRun = [...STATE.runs].sort((a, b) => ((b.summary?.tps || 0) - (a.summary?.tps || 0)))[0];
  const flakyRuns = STATE.runs.filter((r) => {
    const st = r.summary?.cache_status || "";
    return st === "FLAKY" || st === "NO_CACHE";
  });

  const cheapVal = cheapestRun
    ? `${cheapestRun.summary.cost_estimate.currency === "USD" ? "$" : "¥"}${fmtNum(cheapestRun.summary.cost_estimate.effective_100m, 2)}`
    : "-";
  const anomalyVal = flakyRuns.length ? `${flakyRuns.length} 条异常` : `${STATE.runs.length} 条全绿`;
  const anomalySub = flakyRuns.length
    ? `${flakyRuns[0].profile_name} · 覆盖 ${new Set(STATE.runs.map((r) => r.profile_name)).size} 站`
    : `覆盖 ${new Set(STATE.runs.map((r) => r.profile_name)).size} 个中转配置`;

  strip.innerHTML = `
    <div class="kpi-cell">
      <div class="kpi-label">TOP SCORE · 最高综合分</div>
      <div class="kpi-value">${bestScoreRun.summary?.overall_score ?? 0} <span style="font-size:14px;opacity:0.65">/ 100</span></div>
      <div class="kpi-sub">${esc(bestScoreRun.profile_name)} · ${esc(bestScoreRun.model)}</div>
    </div>
    <div class="kpi-cell">
      <div class="kpi-label">MIN REAL BILL · 最低每亿实付</div>
      <div class="kpi-value">${cheapVal}</div>
      <div class="kpi-sub">${cheapestRun ? esc(cheapestRun.profile_name) : "请补充站点单价"}</div>
    </div>
    <div class="kpi-cell">
      <div class="kpi-label">PEAK SPEED · 实测峰值吞吐</div>
      <div class="kpi-value">${fmtNum(fastestRun.summary?.tps, 1)} <span style="font-size:14px;opacity:0.65">t/s</span></div>
      <div class="kpi-sub">${esc(fastestRun.profile_name)} · TTFB ${fmtNum(fastestRun.summary?.ttfb, 2)}s</div>
    </div>
    <div class="kpi-cell">
      <div class="kpi-label">CACHE ANOMALY · 掉缓存预警</div>
      <div class="kpi-value ${flakyRuns.length ? "alert-val" : ""}">${anomalyVal}</div>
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
  btn.textContent = `导出勾选 (${cnt})`;
  btn.disabled = cnt === 0;
}

function sortRunsList(list) {
  const { key, asc } = STATE.historySort;
  const getVal = (r) => {
    if (key === "created_at") return r.created_at || 0;
    if (key === "overall_score") return r.summary?.overall_score ?? -1;
    if (key === "tps") return r.summary?.tps ?? -1;
    if (key === "cache_avg_hit") return r.summary?.cache_avg_hit ?? -1;
    if (key === "effective_100m") return costToRmb(r.summary?.cost_estimate);
    return 0;
  };
  return [...list].sort((a, b) => asc ? getVal(a) - getVal(b) : getVal(b) - getVal(a));
}

function showRunDetail(id) {
  const r = STATE.runs.find((x) => x.id === id) || null;
  STATE.inspectingRunId = r ? r.id : null;
  document.getElementById("historyDiagPanel").innerHTML = renderRunInspectorHTML(r);
  document.getElementById("historyJsonBox").textContent = r
    ? JSON.stringify({ summary: r.summary, details: r.details }, null, 2)
    : "尚无选中记录";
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
      ? `<tr><td colspan="8" class="empty-cell">未找到包含「${esc(STATE.historyFilter)}」的站点或模型记录 <button type="button" class="btn-link" data-action="clear-filter">清空筛选</button></td></tr>`
      : `<tr><td colspan="8" class="empty-cell">暂无历史体检记录</td></tr>`;
    showRunDetail(null);
    updateHistoryExportButton();
    updateHeaderContext();
    return;
  }

  const sorted = sortRunsList(STATE.runs);
  if (!STATE.runs.some((x) => x.id === STATE.inspectingRunId)) {
    STATE.inspectingRunId = sorted[0].id;
  }

  tbody.innerHTML = sorted.map((r) => {
    const s = r.summary || {};
    const c = s.cost_estimate || {};
    const sym = c.currency === "USD" ? "$" : "¥";
    const costTxt = c.has_price ? `${sym}${fmtNum(c.effective_100m, 2)}` : "-";
    const rowCls = STATE.inspectingRunId === r.id ? "selected-row" : "";
    return `
      <tr class="clickable-row ${rowCls}" data-run-id="${r.id}">
        <td><input type="checkbox" class="hist-chk" value="${r.id}" aria-label="勾选记录 ${esc(r.profile_name)}" /></td>
        <td class="mono muted nowrap">${fmtTime(r.created_at).replace(" ", "<br/>")}</td>
        <td class="col-station"><strong>${esc(r.profile_name)}</strong><div class="sub-meta">${esc(r.model)}</div></td>
        <td class="num">${renderScoreBar(s.overall_score)}</td>
        <td class="num nowrap">${s.ttfb != null ? fmtNum(s.ttfb, 2) + "s" : "-"} / ${s.tps != null ? fmtNum(s.tps, 1) : "-"}</td>
        <td>${renderCacheMicroBars(s.cache_rounds, s.cache_status)}</td>
        <td class="num nowrap"><strong>${costTxt}</strong></td>
        <td>
          <div class="action-cell">
            <button type="button" class="btn-danger-link" data-action="delete" data-id="${r.id}">删除</button>
          </div>
        </td>
      </tr>`;
  }).join("");

  showRunDetail(STATE.inspectingRunId);
  updateHistoryExportButton();
  updateHeaderContext();
}

// ---------------- Event Bindings ----------------

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((b) => {
    b.addEventListener("click", () => switchView(b.dataset.view));
  });

  // 示波诊断切页（视图 02 & 04 共用）
  document.querySelectorAll(".itab").forEach((b) => {
    b.addEventListener("click", () => setInspectorTab(b.dataset.scope, b.dataset.tab));
  });

  // 全局键盘快捷键
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey) {
      if (e.key === "Enter") {
        if (isDrawerOpen()) {
          e.preventDefault();
          document.getElementById("profileForm").requestSubmit();
        } else if (STATE.currentView === "blind" && !document.getElementById("runBlindBtn").disabled) {
          e.preventDefault();
          document.getElementById("runBlindBtn").click();
        }
        return;
      }
      if (isDrawerOpen()) return;
      if (e.key === "1") { e.preventDefault(); switchView("profiles"); }
      else if (e.key === "2") { e.preventDefault(); switchView("bench"); }
      else if (e.key === "3") { e.preventDefault(); switchView("blind"); }
      else if (e.key === "4") { e.preventDefault(); switchView("history"); }
    } else if (e.key === "Escape") {
      if (isDrawerOpen()) requestCloseEditorDrawer();
    }
  });

  document.getElementById("toastCloseBtn").addEventListener("click", () => {
    document.getElementById("toastBar").classList.add("hidden");
  });

  document.getElementById("toastOpenDirBtn").addEventListener("click", async () => {
    if (STATE.lastExportPath) await api().open_path(STATE.lastExportPath);
  });

  document.getElementById("themeModeSelect").addEventListener("change", async (e) => {
    const mode = e.target.value;
    applyTheme(mode);
    const res = await api().save_settings({ theme_mode: mode });
    if (res.ok) STATE.settings = res.settings;
  });

  document.getElementById("proxyModeSelect").addEventListener("change", async (e) => {
    const mode = e.target.value;
    const isCustom = mode === "custom";
    document.getElementById("customProxyInput").classList.toggle("hidden", !isCustom);
    document.getElementById("saveProxyBtn").classList.toggle("hidden", !isCustom);
    if (!isCustom) {
      const res = await api().save_settings({ proxy_mode: mode });
      if (res.ok) {
        STATE.settings = res.settings;
        showToast(`网络模式已切换为：${PROXY_LABELS[mode]}`);
        updateHeaderContext();
      }
    }
  });

  document.getElementById("saveProxyBtn").addEventListener("click", async () => {
    const custom = document.getElementById("customProxyInput").value.trim();
    if (!/^(https?|socks5h?):\/\/\S+$/i.test(custom)) {
      showToast("自定义代理格式无效，请以 http://、https:// 或 socks5:// 开头（例：http://127.0.0.1:7897）", true);
      return;
    }
    const res = await api().save_settings({ proxy_mode: "custom", custom_proxy: custom });
    if (res.ok) {
      STATE.settings = res.settings;
      showToast(`已应用自定义代理：${custom}`);
      updateHeaderContext();
    }
  });

  // 视图 01：筛选 + 抽屉 + 表格委托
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

  document.getElementById("newProfileBtn").addEventListener("click", () => {
    resetProfileForm();
    openEditorDrawer("new");
  });
  document.getElementById("closeEditorBtn").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("cancelEditBtn").addEventListener("click", requestCloseEditorDrawer);
  document.getElementById("editorBackdrop").addEventListener("click", requestCloseEditorDrawer);

  document.getElementById("toggleKeyVisBtn").addEventListener("click", (e) => {
    const inp = document.getElementById("pfApiKey");
    const showing = inp.type === "text";
    inp.type = showing ? "password" : "text";
    e.target.textContent = showing ? "显示" : "隐藏";
  });

  document.getElementById("profilesTableBody").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === "edit") loadProfileIntoForm(id, false);
    else if (btn.dataset.action === "clone") loadProfileIntoForm(id, true);
    else if (btn.dataset.action === "delete") {
      armDeleteButton(btn, async () => {
        const res = await api().delete_profile(id);
        if (res.ok) {
          STATE.profiles = res.profiles;
          renderProfiles();
          showToast("站点已删除");
        }
      });
    }
  });

  document.getElementById("fetchModelsBtn").addEventListener("click", async () => {
    const hint = document.getElementById("fetchModelsHint");
    hint.textContent = "正在拉取 /v1/models ...";
    const res = await api().fetch_profile_models({
      id: document.getElementById("pfId").value || STATE.cloneFromId || null,
      protocol: document.getElementById("pfProtocol").value,
      base_url: document.getElementById("pfBaseUrl").value,
      api_key: document.getElementById("pfApiKey").value,
    });
    if (res.ok) {
      const dl = document.getElementById("fetchedModelsList");
      dl.innerHTML = res.models.map((m) => `<option value="${esc(m)}"></option>`).join("");
      hint.textContent = `已拉取 ${res.models.length} 个可用模型，点输入框下拉选择`;
      showToast(`成功拉取 ${res.models.length} 个模型`);
    } else {
      hint.textContent = `拉取失败：${res.error}`;
      showToast(res.error, true);
    }
  });

  document.getElementById("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api().save_profile({
      id: document.getElementById("pfId").value ? Number(document.getElementById("pfId").value) : null,
      clone_from_id: STATE.cloneFromId,
      name: document.getElementById("pfName").value,
      protocol: document.getElementById("pfProtocol").value,
      currency: document.getElementById("pfCurrency").value,
      base_url: document.getElementById("pfBaseUrl").value,
      api_key: document.getElementById("pfApiKey").value,
      model: document.getElementById("pfModel").value,
      price_in: document.getElementById("pfPriceIn").value || 0,
      price_out: document.getElementById("pfPriceOut").value || 0,
      price_cache_read: document.getElementById("pfPriceCR").value || 0,
      price_cache_write: document.getElementById("pfPriceCW").value || 0,
      notes: document.getElementById("pfNotes").value,
    });
    if (res.ok) {
      STATE.profiles = res.profiles;
      forceCloseEditorDrawer();
      renderProfiles();
      showToast("站点已通过 DPAPI 加密保存");
    } else {
      showToast(res.error, true);
    }
  });

  // 视图 02：预设、配置托盘、主从行点击、启动与中止
  document.querySelectorAll(".preset-btn").forEach((b) => {
    b.addEventListener("click", () => applyPreset(b.dataset.preset));
  });

  document.getElementById("toggleConfigBtn").addEventListener("click", () => toggleConfigTray());

  document.getElementById("toggleMethodHelpBtn").addEventListener("click", () => {
    document.getElementById("methodHelpBox").classList.toggle("hidden");
  });

  document.getElementById("toggleModulesBtn").addEventListener("click", (e) => {
    const panel = document.getElementById("moduleChecksPanel");
    const compact = document.getElementById("modulesCompactSummary");
    const hidden = panel.classList.toggle("hidden");
    compact.classList.toggle("hidden", !hidden);
    e.target.textContent = hidden ? "展开微调" : "收起微调";
  });

  document.getElementById("moduleChecksPanel").addEventListener("change", () => {
    setPresetActive("custom");
    updateBenchCostPreview();
  });

  document.getElementById("benchProfileList").addEventListener("change", updateBenchCostPreview);

  document.getElementById("selectAllProfilesBtn").addEventListener("click", () => {
    const readyChks = [...document.querySelectorAll('.bench-prof-chk[data-placeholder="0"]')];
    const target = readyChks.length ? readyChks : [...document.querySelectorAll(".bench-prof-chk")];
    const allChecked = target.every((c) => c.checked);
    target.forEach((c) => { c.checked = !allChecked; });
    updateBenchCostPreview();
  });

  document.getElementById("benchResultsBody").addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-run-id]");
    if (!tr) return;
    selectBenchRun(Number(tr.dataset.runId), true);
  });

  document.getElementById("startBenchBtn").addEventListener("click", async () => {
    const btn = document.getElementById("startBenchBtn");
    const ids = [...document.querySelectorAll(".bench-prof-chk:checked")].map((c) => Number(c.value));
    if (!ids.length) return;

    if (btn.dataset.needConfirm === "1" && btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.classList.add("confirming");
      const ph = Number(btn.dataset.phCount || 0);
      btn.textContent = ph > 0 ? `仍要含 ${ph} 个占位站运行?` : `确认实耗约 ¥${btn.dataset.estRmb}?`;
      btn._armTimer = setTimeout(resetBenchConfirmState, 4000);
      return;
    }
    resetBenchConfirmState();

    const res = await api().start_benchmark(ids, readBenchOptions());
    if (!res.ok) {
      showToast(res.error, true);
      return;
    }
    STATE.renderedLogCount = 0;
    STATE.renderedResultCount = 0;
    STATE.benchResults = [];
    STATE.benchInspectingId = null;
    document.getElementById("benchLogBox").textContent = "";
    btn.disabled = true;
    document.getElementById("stopBenchBtn").classList.remove("hidden");
    toggleConfigTray(true);
    setInspectorTab("bench", "logs");
    document.getElementById("benchResultsBody").innerHTML = `<tr><td colspan="5" class="empty-cell">体检运行中，完成首个站点即实时渲染胜负矩阵...</td></tr>`;
    STATE.benchPollTimer = setInterval(pollBenchmark, 450);
  });

  document.getElementById("stopBenchBtn").addEventListener("click", async () => {
    await api().stop_benchmark();
    showToast("已发送中止信号，当前请求完成后立即停止");
  });

  document.getElementById("exportCurrentBtn").addEventListener("click", async () => {
    if (!STATE.currentBatchRunIds.length) return;
    const res = await api().export_markdown(STATE.currentBatchRunIds);
    if (res.ok) showToast(`已导出 Markdown 报告：${res.path}`, false, res.path);
    else showToast(res.error, true);
  });

  // 视图 03：盲测竞技场
  document.getElementById("blindPresetSelect").addEventListener("change", (e) => {
    if (e.target.value === "custom") {
      document.getElementById("blindPromptInput").value = "";
      return;
    }
    const p = STATE.blindPrompts[Number(e.target.value)];
    if (p) document.getElementById("blindPromptInput").value = p.prompt;
  });

  document.getElementById("runBlindBtn").addEventListener("click", async () => {
    const leftId = Number(document.getElementById("blindLeftSelect").value || 0);
    const rightId = Number(document.getElementById("blindRightSelect").value || 0);
    if (leftId === rightId) {
      showToast("左右候选站点不能相同，请选择两个不同站点对比", true);
      return;
    }
    const sel = document.getElementById("blindPresetSelect");
    const promptTitle = sel.options[sel.selectedIndex]?.textContent || "自定义题目";
    const promptText = document.getElementById("blindPromptInput").value.trim();
    const blindMode = document.getElementById("blindMaskCheck").checked;
    const res = await api().start_blind_test({
      left_id: leftId,
      right_id: rightId,
      prompt_title: promptTitle,
      prompt_text: promptText,
      blind_mode: blindMode,
    });
    if (!res.ok) {
      showToast(res.error, true);
      return;
    }
    document.getElementById("runBlindBtn").disabled = true;
    document.getElementById("stopBlindBtn").classList.remove("hidden");
    document.getElementById("blindDiffStrip").classList.add("hidden");
    document.querySelectorAll(".blind-col").forEach((c) => c.classList.remove("winner-col"));
    document.getElementById("blindAOutput").innerHTML = `<p class="muted">正在并行请求候选 A...</p>`;
    document.getElementById("blindBOutput").innerHTML = `<p class="muted">正在并行请求候选 B...</p>`;
    STATE.blindPollTimer = setInterval(pollBlind, 500);
  });

  document.getElementById("stopBlindBtn").addEventListener("click", async () => {
    await api().stop_blind_test();
  });

  document.getElementById("revealBlindBtn").addEventListener("click", () => {
    STATE.revealedBlind = true;
    renderBlindResult();
  });

  document.querySelectorAll(".vote-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!STATE.activeBlind || STATE.activeBlind.winner) return;
      const side = btn.dataset.side;
      const winnerName = side === "tie"
        ? "平局"
        : (side === "left" ? STATE.activeBlind.left_name : STATE.activeBlind.right_name);
      STATE.activeBlind.winner = winnerName;
      STATE.revealedBlind = true;
      renderBlindResult();
      const res = await api().vote_blind_winner(STATE.activeBlind.id, winnerName);
      if (res.ok) {
        STATE.blindHistory = res.blind_history || [];
        renderBlindHistory();
      }
      showToast(winnerName === "平局" ? "已揭晓并记录为平局" : `已揭晓并记录胜出方：${winnerName}`);
    });
  });

  // 视图 04：筛选、排序、主从行点击、删除与导出
  async function runHistoryFilter() {
    const q = document.getElementById("historyFilterInput").value.trim();
    STATE.historyFilter = q;
    document.getElementById("clearHistoryFilterBtn").classList.toggle("hidden", !q);
    STATE.runs = await api().list_runs(q);
    renderHistory();
  }

  document.getElementById("refreshHistoryBtn").addEventListener("click", runHistoryFilter);
  document.getElementById("historyFilterInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") runHistoryFilter();
  });
  document.getElementById("clearHistoryFilterBtn").addEventListener("click", () => {
    document.getElementById("historyFilterInput").value = "";
    runHistoryFilter();
  });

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

  document.getElementById("historyTableBody").addEventListener("change", (e) => {
    if (e.target.classList.contains("hist-chk")) updateHistoryExportButton();
  });

  document.getElementById("historyTableBody").addEventListener("click", (e) => {
    if (e.target.closest("input[type='checkbox']")) return;
    const btn = e.target.closest("button[data-action]");
    if (btn) {
      if (btn.dataset.action === "clear-filter") {
        document.getElementById("historyFilterInput").value = "";
        runHistoryFilter();
        return;
      }
      const id = Number(btn.dataset.id);
      if (btn.dataset.action === "delete") {
        armDeleteButton(btn, async () => {
          const res = await api().delete_run(id);
          if (res.ok) {
            STATE.runs = await api().list_runs(STATE.historyFilter);
            renderHistory();
            showToast("历史记录已删除");
          }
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
    const res = await api().export_markdown(ids);
    if (res.ok) showToast(`已导出 Markdown 报告：${res.path}`, false, res.path);
    else showToast(res.error, true);
  });
}

async function initApp() {
  bindEvents();
  const data = await api().get_bootstrap();
  STATE.settings = data.settings || {};
  STATE.profiles = data.profiles || [];
  STATE.runs = data.runs || [];
  STATE.blindPrompts = data.blind_prompts || [];
  STATE.blindHistory = data.blind_history || [];
  renderSettings();
  renderProfiles();
  renderBlindPrompts();
  renderBlindHistory();
  renderHistory();
  applyPreset("quick");
}

window.addEventListener("pywebviewready", initApp);
