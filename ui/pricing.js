/**
 * RelayBench Official Reference Pricing Catalog & Relay Multiplier Calculator
 * Prices are per 1M tokens in USD (official reference), convertible via relay multiplier & currency mode.
 */
(function () {
  const OFFICIAL_PRICING = [
    { id: "claude-opus-4-6", label: "Claude Opus 4.6", match: ["claude-opus-4", "opus-4"], in: 15.0, out: 75.0, cr: 1.5, cw: 18.75 },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6 / 4", match: ["claude-sonnet-4", "sonnet-4", "claude-3-7-sonnet", "claude-3-5-sonnet"], in: 3.0, out: 15.0, cr: 0.3, cw: 3.75 },
    { id: "claude-haiku-4-5", label: "Claude Haiku 4.5 / 3.5", match: ["claude-haiku", "haiku-4", "haiku-3"], in: 0.8, out: 4.0, cr: 0.08, cw: 1.0 },
    { id: "gpt-5.4", label: "GPT-5.4 / GPT-5", match: ["gpt-5"], in: 2.5, out: 15.0, cr: 0.25, cw: 2.5 },
    { id: "gpt-4.1", label: "GPT-4.1", match: ["gpt-4.1"], in: 2.0, out: 8.0, cr: 0.5, cw: 2.0 },
    { id: "gpt-4o", label: "GPT-4o", match: ["gpt-4o"], in: 2.5, out: 10.0, cr: 1.25, cw: 2.5 },
    { id: "o3", label: "OpenAI o3 / o4-mini", match: ["o3", "o4-mini"], in: 2.0, out: 8.0, cr: 0.5, cw: 2.0 },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", match: ["gemini-2.5-pro", "gemini-pro"], in: 1.25, out: 10.0, cr: 0.31, cw: 1.25 },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", match: ["gemini-2.5-flash", "gemini-flash"], in: 0.15, out: 0.6, cr: 0.0375, cw: 0.15 },
    { id: "deepseek-chat", label: "DeepSeek V3 / Chat", match: ["deepseek-chat", "deepseek-v3"], in: 0.27, out: 1.1, cr: 0.07, cw: 0.27 },
    { id: "deepseek-reasoner", label: "DeepSeek R1 / Reasoner", match: ["deepseek-reasoner", "deepseek-r1"], in: 0.55, out: 2.19, cr: 0.14, cw: 0.55 },
    { id: "qwen3-coder", label: "Qwen3 Coder / Max", match: ["qwen3", "qwen-max", "qwen-coder"], in: 0.4, out: 1.6, cr: 0.1, cw: 0.4 },
  ];

  function matchOfficialPricing(modelName) {
    const q = String(modelName || "").trim().toLowerCase();
    if (!q) return null;
    for (const item of OFFICIAL_PRICING) {
      if (item.id === q || item.match.some((m) => q.includes(m))) {
        return item;
      }
    }
    return null;
  }

  /**
   * Compute prices given official USD reference, relay multiplier, and target currency.
   * mode:
   * - "usd": output in USD * multiplier
   * - "rmb_fx": output in RMB = USD * fxUsdToRmb * multiplier
   * - "rmb_1to1": common Chinese relay quote "1 RMB = $1" * multiplier
   */
  function calcRelayPrices(refItem, multiplier = 1.0, currencyMode = "usd", fxUsdToRmb = 7.2) {
    if (!refItem) return null;
    const mult = Math.max(0.01, Number(multiplier) || 1.0);
    const factor = currencyMode === "rmb_fx" ? mult * (Number(fxUsdToRmb) || 7.2) : mult;
    const currency = currencyMode === "usd" ? "USD" : "RMB";
    const r = (v) => Number((v * factor).toFixed(4));
    return {
      price_in: r(refItem.in),
      price_out: r(refItem.out),
      price_cache_read: r(refItem.cr),
      price_cache_write: r(refItem.cw),
      currency,
    };
  }

  window.RB_PRICING = {
    catalog: OFFICIAL_PRICING,
    match: matchOfficialPricing,
    calc: calcRelayPrices,
  };
})();
