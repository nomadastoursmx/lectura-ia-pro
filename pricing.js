/**
 * Tarifas oficiales consultadas el 2026-12-21. Los importes son USD por
 * millón de tokens y son sólo una estimación local, no una factura.
 * Fuentes: https://aistudio.google.com/docs/pricing
 *          https://api-docs.deepseek.com/quick_start/pricing/
 */
export const PRICING_AS_OF = "2026-12-21";
export const PRICING_SOURCES = [
  "https://aistudio.google.com/docs/pricing",
  "https://aistudio.google.com/docs/models",
  "https://api-docs.deepseek.com/quick_start/pricing/",
  "https://api-docs.deepseek.com/guides/kv_cache/",
  "https://api-docs.deepseek.com/guides/thinking_mode/",
];

export const KNOWN_FREE_MODELS = new Set([
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
]);

export const MODEL_CATALOG = {
  gemini: {
    text: ["gemini-3.1-flash-lite", "gemini-3.8-flash"],
    tts: ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"],
  },
  deepseek: { text: ["deepseek-flash", "deepseek-v4-pro"] },
  custom: { text: [] },
};

const GEMINI_RATES = {
  "gemini-3.1-flash-lite": {
    text: [
      { from: "2026-01-01", input: 0.25, output: 1.5 },
    ],
  },
  "gemini-3.8-flash": {
    text: [
      { from: "2026-01-01", until: "2027-01-01", input: 0.75, output: 3.75 },
      { from: "2027-01-01", input: 1.5, output: 7.5 },
    ],
  },
  "gemini-3.8-flash-tts": {
    tts: [
      { from: "2026-01-01", until: "2027-01-01", input: 0.5, output: 9.0 },
      { from: "2027-01-01", input: 1.0, output: 18.0 },
    ],
  },
  "gemini-3.8-flash-lite-tts": {
    tts: [
      { from: "2026-01-01", until: "2027-01-01", input: 0.5, output: 6.0 },
      { from: "2027-01-01", input: 1.0, output: 12.0 },
    ],
  },
};

const DEEPSEEK_RATES = {
  "deepseek-flash": {
    peak: { hit: 0.006, miss: 0.3, output: 1.2 },
    offPeak: { hit: 0.003, miss: 0.15, output: 0.6 },
  },
  "deepseek-v4-pro": {
    peak: { hit: 0.044, miss: 1.32, output: 3.96 },
    offPeak: { hit: 0.022, miss: 0.66, output: 1.98 },
  },
};

function utcDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function activeRate(entries, date) {
  const day = isoDay(date);
  return entries.find((rate) => (!rate.from || day >= rate.from) && (!rate.until || day < rate.until)) || null;
}

export function getTextRate(provider, model, at = new Date()) {
  const date = utcDate(at);
  if (!date) return null;
  if (provider === "gemini") {
    const rate = activeRate(GEMINI_RATES[model]?.text || [], date);
    return rate ? { input: rate.input, output: rate.output, cacheHit: null } : null;
  }
  if (provider === "deepseek") {
    const entry = DEEPSEEK_RATES[model];
    if (!entry) return null;
    const peak = isDeepSeekPeak(date);
    const rate = peak ? entry.peak : entry.offPeak;
    return {
      input: rate.miss,
      output: rate.output,
      cacheHit: rate.hit,
      cacheMiss: rate.miss,
      period: peak ? "peak" : "off-peak",
    };
  }
  return null;
}

/**
 * Horas peak publicadas: 01:00–04:00 y 06:00–10:00 UTC de lunes a viernes.
 * La documentación excluye festivos públicos de China; no se incorpora un
 * calendario de festivos, por lo que la estimación puede sobrestimar esos días.
 */
export function isDeepSeekPeak(at = new Date()) {
  const date = utcDate(at);
  if (!date) return false;
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const hour = date.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

export function isKnownFree(provider, model, kind = /-tts$/i.test(model) ? "tts" : "text") {
  if (provider !== "gemini" || !KNOWN_FREE_MODELS.has(model)) return false;
  if (kind === "models") return true;
  return kind === "tts" ? /-tts$/.test(model) : !/-tts$/.test(model);
}

/**
 * usage canónico: {input, output, cacheHit, cacheMiss}. En TTS, `output`
 * representa tokens de audio, según la unidad que factura el proveedor.
 */
export function calculateCost({
  provider,
  model,
  kind = "text",
  usage = {},
  at = new Date(),
  free = false,
  customInputPrice = 0,
  customOutputPrice = 0,
} = {}) {
  if (kind === "models") return 0;
  if (free && provider === "gemini" && isKnownFree(provider, model, kind)) return 0;
  const input = Math.max(0, Number(usage.input) || 0);
  const output = Math.max(0, Number(usage.output) || 0);
  if (provider === "gemini") {
    const date = utcDate(at);
    if (!date) return null;
    const rate = activeRate(GEMINI_RATES[model]?.[kind === "tts" ? "tts" : "text"] || [], date);
    if (!rate) return null;
    return (input * rate.input + output * rate.output) / 1_000_000;
  }
  if (provider === "deepseek") {
    if (kind !== "text") return null;
    const schedule = DEEPSEEK_RATES[model];
    if (!schedule) return null;
    const date = utcDate(at);
    if (!date) return null;
    const rate = isDeepSeekPeak(date) ? schedule.peak : schedule.offPeak;
    const cacheHit = Math.max(0, Number(usage.cacheHit) || 0);
    const cacheMiss = Math.max(0, Number(usage.cacheMiss) || 0);
    const miss = cacheMiss || Math.max(0, input - cacheHit);
    return (cacheHit * rate.hit + miss * rate.miss + output * rate.output) / 1_000_000;
  }
  if (provider === "custom") {
    const i = Math.max(0, Number(customInputPrice) || 0);
    const o = Math.max(0, Number(customOutputPrice) || 0);
    if (!i && !o) return null;
    return (input * i + output * o) / 1_000_000;
  }
  return null;
}

export function formatUSD(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const amount = Number(value);
  if (amount === 0) return "US$ 0.00";
  if (amount < 0.01) return "US$ " + amount.toFixed(6);
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(amount);
}

export function pricingSummary(at = new Date()) {
  return Object.entries(MODEL_CATALOG.gemini).flatMap(([kind, models]) =>
    models.map((model) => {
      const rate = providerRate("gemini", model, kind, at);
      return { provider: "gemini", model, kind, rate, free: isKnownFree("gemini", model, kind) };
    }),
  );
}

export function providerRate(provider, model, kind = "text", at = new Date()) {
  const date = utcDate(at);
  if (!date) return null;
  if (provider === "gemini") {
    const rate = activeRate(GEMINI_RATES[model]?.[kind === "tts" ? "tts" : "text"] || [], date);
    return rate ? { input: rate.input, output: rate.output } : null;
  }
  const rate = getTextRate(provider, model, date);
  return rate ? { input: rate.input, output: rate.output, cacheHit: rate.cacheHit } : null;
}
