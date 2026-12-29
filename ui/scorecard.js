/**
 * RelayBench 2x HiDPI Editorial Scorecard PNG Renderer (Pure Canvas, Zero Dependencies)
 * Automatically inherits the active theme CSS variables and redacts all secrets/URLs.
 */
(function () {
  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }

  function truncate(ctx, text, maxW) {
    let s = String(text || "");
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 1 && ctx.measureText(s + "…").width > maxW) {
      s = s.slice(0, -1);
    }
    return s + "…";
  }

  function renderScorecardDataUrl(runs, opts = {}) {
    const items = (runs || []).slice(0, 8);
    if (!items.length) return null;

    const lang = opts.lang || "zh-CN";
    const isEn = lang === "en";
    const fmtCost = opts.fmtCost || (() => "—");
    const themeName = opts.themeName || "RelayBench";

    const W = 1200;
    const rowH = 68;
    const headerH = 112;
    const colHeadH = 38;
    const footerH = 52;
    const padX = 40;
    const H = headerH + colHeadH + items.length * rowH + footerH + 34;

    const dpr = 2;
    const canvas = document.createElement("canvas");
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    // Pull active editorial theme tokens
    const bg = cssVar("--bg", "#F5F3EE");
    const surface = cssVar("--surface", "#FCFBF8");
    const bandBg = cssVar("--band-bg", "#141413");
    const bandInk = cssVar("--band-ink", "#F5F3EE");
    const bandMuted = cssVar("--band-muted", "#B7B2A8");
    const ink = cssVar("--ink", "#141413");
    const inkMuted = cssVar("--ink-muted", "#5C5850");
    const accent = cssVar("--accent", "#C94A22");
    const line = cssVar("--line", "#DDD8CC");
    const pass = cssVar("--pass", "#166534");
    const warn = cssVar("--warn", "#9A4D10");
    const fail = cssVar("--fail", "#B42318");

    const fontSans = '"Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif';
    const fontMono = '"Cascadia Mono", "Consolas", ui-monospace, monospace';

    // Page backdrop
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Top Solid-Invert Editorial Header Band
    ctx.fillStyle = bandBg;
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, W, 5);

    // Geometric RB Logo mark
    const lx = padX, ly = 28;
    ctx.fillStyle = "#1E1D1B";
    ctx.fillRect(lx, ly, 48, 48);
    ctx.fillStyle = accent;
    ctx.fillRect(lx + 7, ly + 8, 34, 3);
    ctx.fillStyle = bandInk;
    ctx.fillRect(lx + 7, ly + 38, 34, 2);
    ctx.fillStyle = "#7D786E";
    ctx.fillRect(lx + 9, ly + 26, 8, 10);
    ctx.fillStyle = bandInk;
    ctx.fillRect(lx + 20, ly + 15, 8, 21);
    ctx.fillStyle = accent;
    ctx.fillRect(lx + 31, ly + 20, 8, 16);

    ctx.fillStyle = bandInk;
    ctx.font = `700 24px ${fontSans}`;
    ctx.fillText("RelayBench", lx + 64, 52);

    ctx.fillStyle = bandMuted;
    ctx.font = `500 13px ${fontSans}`;
    ctx.fillText(
      isEn
        ? "LLM API Relay Benchmark Scorecard · Sticky Prompt-Cache & 100M Real Cost"
        : "大模型 API 中转站体检战报 · 粘滞缓存衰减 & 每亿 Token 实测成本",
      lx + 64,
      76
    );

    // Right metadata badge
    const nowStr = new Date().toISOString().slice(0, 16).replace("T", " ");
    ctx.textAlign = "right";
    ctx.fillStyle = accent;
    ctx.font = `700 11px ${fontMono}`;
    ctx.fillText(isEn ? "KEYS & ENDPOINTS REDACTED" : "已脱敏 · 无密钥无域名", W - padX, 46);
    ctx.fillStyle = bandMuted;
    ctx.font = `500 12px ${fontMono}`;
    ctx.fillText(`${nowStr}  ·  ${items.length} ${isEn ? "STATIONS" : "站点"}`, W - padX, 72);
    ctx.textAlign = "left";

    // Card container
    const cardX = padX;
    const cardY = headerH + 18;
    const cardW = W - padX * 2;
    const cardH = colHeadH + items.length * rowH;

    ctx.fillStyle = surface;
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.strokeRect(cardX, cardY, cardW, cardH);

    // Columns
    const colX = {
      rank: cardX + 18,
      station: cardX + 64,
      score: cardX + 370,
      speed: cardX + 550,
      cache: cardX + 730,
      cost: cardX + 960,
    };

    // Column Headers
    ctx.fillStyle = inkMuted;
    ctx.font = `700 11px ${fontMono}`;
    const hy = cardY + 24;
    ctx.fillText("#", colX.rank, hy);
    ctx.fillText(isEn ? "STATION / MODEL" : "站点 / 模型", colX.station, hy);
    ctx.fillText(isEn ? "SCORE" : "综合评分", colX.score, hy);
    ctx.fillText(isEn ? "TTFB / TPS" : "首字 / 吞吐", colX.speed, hy);
    ctx.fillText(isEn ? "STICKY CACHE CURVE" : "粘滞缓存示波", colX.cache, hy);
    ctx.fillText(isEn ? "100M REAL COST" : "每亿实测成本", colX.cost, hy);

    ctx.beginPath();
    ctx.moveTo(cardX, cardY + colHeadH);
    ctx.lineTo(cardX + cardW, cardY + colHeadH);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Rows
    const sorted = [...items].sort((a, b) => (b.summary?.overall_score || 0) - (a.summary?.overall_score || 0));
    sorted.forEach((r, idx) => {
      const s = r.summary || {};
      const ry = cardY + colHeadH + idx * rowH;

      // Subtle winner accent strip
      if (idx === 0) {
        ctx.fillStyle = accent;
        ctx.fillRect(cardX, ry, 4, rowH);
      }

      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(cardX, ry);
        ctx.lineTo(cardX + cardW, ry);
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Rank
      ctx.fillStyle = idx === 0 ? accent : inkMuted;
      ctx.font = `700 16px ${fontMono}`;
      ctx.fillText(String(idx + 1).padStart(2, "0"), colX.rank, ry + 39);

      // Station & Model
      ctx.fillStyle = ink;
      ctx.font = `700 15px ${fontSans}`;
      ctx.fillText(truncate(ctx, r.profile_name, 285), colX.station, ry + 30);
      ctx.fillStyle = inkMuted;
      ctx.font = `500 12px ${fontMono}`;
      ctx.fillText(truncate(ctx, r.model, 285), colX.station, ry + 50);

      // Score + bar
      const score = Number(s.overall_score || 0);
      ctx.fillStyle = idx === 0 ? accent : ink;
      ctx.font = `700 18px ${fontMono}`;
      ctx.fillText(String(score), colX.score, ry + 33);
      ctx.fillStyle = line;
      ctx.fillRect(colX.score, ry + 43, 136, 5);
      ctx.fillStyle = score >= 80 ? pass : (score >= 55 ? accent : fail);
      ctx.fillRect(colX.score, ry + 43, Math.max(4, Math.round((136 * Math.min(100, score)) / 100)), 5);

      // Speed
      ctx.fillStyle = ink;
      ctx.font = `600 14px ${fontMono}`;
      const ttfbStr = s.ttfb != null ? `${Number(s.ttfb).toFixed(2)}s` : "—";
      const tpsStr = s.tps != null ? `${Number(s.tps).toFixed(1)} t/s` : "—";
      ctx.fillText(ttfbStr, colX.speed, ry + 31);
      ctx.fillStyle = inkMuted;
      ctx.font = `500 12px ${fontMono}`;
      ctx.fillText(tpsStr, colX.speed, ry + 50);

      // Sticky Cache mini oscilloscope bars
      const rounds = Array.isArray(s.cache_rounds) ? s.cache_rounds.slice(0, 7) : [];
      const barBaseY = ry + 49;
      const barMaxH = 28;
      if (rounds.length) {
        rounds.forEach((pct, bi) => {
          const val = Math.max(0, Math.min(100, Number(pct) || 0));
          const bh = Math.max(3, Math.round((barMaxH * val) / 100));
          const bx = colX.cache + bi * 14;
          ctx.fillStyle = bi === 0 ? inkMuted : (val >= 80 ? pass : (val >= 35 ? warn : fail));
          ctx.fillRect(bx, barBaseY - bh, 10, bh);
        });
        const avgStr = s.cache_avg_hit != null ? `${Number(s.cache_avg_hit).toFixed(0)}%` : "—";
        ctx.fillStyle = s.cache_status === "PASS" ? pass : (s.cache_status === "FLAKY" ? warn : fail);
        ctx.font = `700 13px ${fontMono}`;
        ctx.fillText(`${s.cache_status || ""} ${avgStr}`, colX.cache + rounds.length * 14 + 8, ry + 42);
      } else {
        ctx.fillStyle = inkMuted;
        ctx.font = `500 12px ${fontMono}`;
        ctx.fillText("SKIP", colX.cache, ry + 40);
      }

      // 100M Real Cost
      const costObj = s.cost_estimate || {};
      ctx.fillStyle = costObj.has_price ? ink : inkMuted;
      ctx.font = `700 15px ${fontMono}`;
      const costText = costObj.has_price ? fmtCost(costObj.effective_100m, costObj.currency) : "—";
      ctx.fillText(costText, colX.cost, ry + 39);
    });

    // Footer
    const fy = H - 20;
    ctx.fillStyle = inkMuted;
    ctx.font = `500 12px ${fontMono}`;
    ctx.fillText(`github.com/wlkaqw/RelayBench  ·  Theme: ${themeName}`, padX, fy);
    ctx.textAlign = "right";
    ctx.fillText(isEn ? "100% Local · DPAPI Encrypted · Open Source MIT" : "100% 本机运行 · DPAPI 加密 · MIT 开源", W - padX, fy);

    return canvas.toDataURL("image/png");
  }

  window.RB_SCORECARD = {
    renderDataUrl: renderScorecardDataUrl,
  };
})();
