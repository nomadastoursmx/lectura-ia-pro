/**
 * Administrador central de proveedores, caché, reintentos y consumo.
 *
 * Endpoints oficiales comprobados el 2026-12-21:
 * - Gemini texto: POST https://generativelanguage.googleapis.com/v1/interactions
 * - Gemini TTS:   POST https://generativelanguage.googleapis.com/v1beta/interactions
 * - Gemini lista: GET  https://generativelanguage.googleapis.com/v1beta/models
 * - DeepSeek:     POST https://api.deepseek.com/chat/completions
 *
 * Las claves directas viven sólo en memoria. Si se configura el Worker, el
 * token y las claves de proveedor permanecen en el backend.
 */
import { get, put, all, hash } from "./storage.js";
import {
  isKnownFree,
  calculateCost,
  KNOWN_FREE_MODELS,
} from "./pricing.js";
import { splitText } from "./text.js";

export { splitText, KNOWN_FREE_MODELS };

const memoryStorage = { getItem: () => null, setItem: () => {} };
const storage =
  typeof localStorage !== "undefined" && localStorage?.getItem
    ? localStorage
    : memoryStorage;

const TASK_KEYS = ["chat", "summary", "study", "podcast"];
const TASK_OVERRIDES = () =>
  Object.fromEntries(TASK_KEYS.map((key) => [key, { provider: "", model: "" }]));

export const defaults = {
  provider: "gemini",
  secondaryProvider: "deepseek",
  fallback: true,
  geminiModel: "gemini-3.1-flash-lite",
  geminiFallback: "gemini-3.8-flash",
  ttsModel: "gemini-3.8-flash-tts",
  ttsFallback: "gemini-3.8-flash-lite-tts",
  deepseekModel: "deepseek-flash",
  deepseekReasoning: false,
  deepseekReasoningEffort: "high",
  deepseekMaxTokens: 8192,
  compatibleStreaming: true,
  customUrl: "",
  customModel: "",
  customMaxTokens: 4096,
  customTemperature: 0.3,
  customTimeoutSec: 90,
  customInputPrice: 0,
  customOutputPrice: 0,
  proxyUrl: "",
  dailyLimit: 30,
  requestTimeoutSec: 90,
  ttsTimeoutSec: 180,
  maxRetries: 2,
  retryBaseMs: 500,
  taskOverrides: TASK_OVERRIDES(),
  freeProject: false,
  allowPaid: false,
};

const URL_KEYS = new Set(["customUrl", "proxyUrl"]);
const NUMBER_KEYS = new Set([
  "dailyLimit",
  "customMaxTokens",
  "customTemperature",
  "customTimeoutSec",
  "customInputPrice",
  "customOutputPrice",
  "requestTimeoutSec",
  "ttsTimeoutSec",
  "maxRetries",
  "retryBaseMs",
  "deepseekMaxTokens",
]);
const BOOLEAN_KEYS = new Set([
  "fallback",
  "deepseekReasoning",
  "compatibleStreaming",
  "freeProject",
  "allowPaid",
]);

export class AIError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "AIError";
    this.code = options.code || "ai_error";
    this.status = options.status || 0;
    this.retryable = Boolean(options.retryable);
    this.provider = options.provider || "";
    this.model = options.model || "";
    this.retryAfterMs = Number(options.retryAfterMs) || 0;
  }
}

function defaultSettings() {
  return { ...defaults, taskOverrides: TASK_OVERRIDES() };
}

function readStoredSettings() {
  try {
    const raw = JSON.parse(storage.getItem("lectura.settings") || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function normalizeTaskOverrides(value) {
  const base = TASK_OVERRIDES();
  if (!value || typeof value !== "object") return base;
  for (const key of TASK_KEYS) {
    const entry = value[key];
    if (!entry || typeof entry !== "object") continue;
    base[key] = {
      provider: ["gemini", "deepseek", "custom"].includes(entry.provider)
        ? entry.provider
        : "",
      model: typeof entry.model === "string" ? entry.model.trim().slice(0, 200) : "",
    };
  }
  return base;
}

function validateUrl(value, { allowEmpty = true, label = "URL" } = {}) {
  const text = String(value ?? "").trim();
  if (!text) {
    if (allowEmpty) return "";
    throw new AIError(label + " es obligatoria.", { code: "config" });
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new AIError(label + " no es una URL válida.", { code: "config" });
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) {
    throw new AIError(
      label + " debe usar HTTPS y no incluir credenciales, parámetros ni fragmentos.",
      { code: "config" },
    );
  }
  return url.href.replace(/\/+$/, "");
}

function validateSettings(candidate) {
  const out = defaultSettings();
  const known = new Set(Object.keys(out));
  for (const key of Object.keys(candidate)) {
    if (!known.has(key) || key === "taskOverrides") continue;
    const value = candidate[key];
    if (BOOLEAN_KEYS.has(key)) out[key] = Boolean(value);
    else if (NUMBER_KEYS.has(key)) out[key] = Number(value);
    else if (URL_KEYS.has(key)) out[key] = validateUrl(value, {
      label: key === "proxyUrl" ? "La URL del Worker" : "La URL de API personalizada",
    });
    else out[key] = String(value ?? "").trim().slice(0, 300);
  }
  if (!["gemini", "deepseek", "custom"].includes(out.provider)) out.provider = "gemini";
  if (!["", "gemini", "deepseek", "custom"].includes(out.secondaryProvider)) {
    out.secondaryProvider = "";
  }
  if (out.secondaryProvider === out.provider) out.secondaryProvider = "";
  if (!Number.isInteger(out.dailyLimit) || out.dailyLimit < 1 || out.dailyLimit > 10000) {
    throw new AIError("El límite diario local debe ser un entero entre 1 y 10000.", { code: "config" });
  }
  if (!Number.isFinite(out.customTemperature) || out.customTemperature < 0 || out.customTemperature > 2) {
    throw new AIError("La temperatura personalizada debe estar entre 0 y 2.", { code: "config" });
  }
  if (!Number.isInteger(out.customMaxTokens) || out.customMaxTokens < 64 || out.customMaxTokens > 65536) {
    throw new AIError("El máximo de tokens personalizado debe estar entre 64 y 65536.", { code: "config" });
  }
  if (!Number.isInteger(out.deepseekMaxTokens) || out.deepseekMaxTokens < 64 || out.deepseekMaxTokens > 65536) {
    out.deepseekMaxTokens = 8192;
  }
  out.customTimeoutSec = Math.min(300, Math.max(5, out.customTimeoutSec || 90));
  out.requestTimeoutSec = Math.min(300, Math.max(5, out.requestTimeoutSec || 90));
  out.ttsTimeoutSec = Math.min(300, Math.max(20, out.ttsTimeoutSec || 180));
  out.maxRetries = Math.min(4, Math.max(0, Math.trunc(out.maxRetries || 0)));
  out.retryBaseMs = Math.min(5000, Math.max(1, out.retryBaseMs || 500));
  out.customInputPrice = Math.max(0, Number(out.customInputPrice) || 0);
  out.customOutputPrice = Math.max(0, Number(out.customOutputPrice) || 0);
  if (!["low", "high", "max"].includes(out.deepseekReasoningEffort)) {
    out.deepseekReasoningEffort = "high";
  }
  out.taskOverrides = normalizeTaskOverrides(candidate.taskOverrides);
  for (const key of [
    "geminiModel",
    "geminiFallback",
    "ttsModel",
    "ttsFallback",
    "deepseekModel",
    "customModel",
  ]) {
    out[key] = String(out[key] || "").trim().slice(0, 200);
  }
  if (!out.geminiModel) out.geminiModel = defaults.geminiModel;
  if (!out.ttsModel) out.ttsModel = defaults.ttsModel;
  if (!out.deepseekModel) out.deepseekModel = defaults.deepseekModel;
  return out;
}

function initialSettings() {
  const stored = readStoredSettings();
  const merged = defaultSettings();
  for (const key of Object.keys(defaults)) {
    if (key in stored) merged[key] = stored[key];
  }
  if (stored.provider === "auto") {
    merged.provider = "gemini";
    merged.secondaryProvider = "deepseek";
  }
  // Los permisos de gasto nunca se restauran de una sesión anterior.
  merged.allowPaid = false;
  merged.freeProject = false;
  merged.taskOverrides = normalizeTaskOverrides(stored.taskOverrides);
  return validateSettings(merged);
}

export let settings = initialSettings();
export const secrets = {
  geminiKey: "",
  deepseekKey: "",
  customKey: "",
  proxyToken: "",
};

export function configure(value = {}) {
  const candidate = { ...settings, ...value };
  candidate.taskOverrides = normalizeTaskOverrides(
    value.taskOverrides ? { ...settings.taskOverrides, ...value.taskOverrides } : settings.taskOverrides,
  );
  settings = validateSettings(candidate);
  const safe = { ...settings };
  delete safe.allowPaid;
  delete safe.freeProject;
  try {
    storage.setItem("lectura.settings", JSON.stringify(safe));
  } catch {}
  return settings;
}

export function setSecret(name, value) {
  if (!(name in secrets)) throw new AIError("Secreto desconocido.", { code: "config" });
  secrets[name] = String(value ?? "").trim();
}

/* --------------------------------- Fechas y consumo --------------------------------- */

export function localDate(at = new Date()) {
  const date = at instanceof Date ? at : new Date(at);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + d;
}

let usageQueue = Promise.resolve();
function withUsageLock(fn) {
  const next = usageQueue.then(fn, fn);
  usageQueue = next.then(() => undefined, () => undefined);
  return next;
}

function blankAggregate() {
  return { calls: 0, requests: 0, input: 0, output: 0, failed: 0, cacheHits: 0, costUSD: 0, costUnknown: false };
}

function addToAggregate(target, row) {
  if (row.network !== false && !row.cached) target.calls += 1;
  target.requests += 1;
  target.input += Number(row.input) || 0;
  target.output += Number(row.output) || 0;
  if (row.status === "error") target.failed += 1;
  if (row.cached) target.cacheHits += 1;
  if (row.costUSD === null || row.costUSD === undefined) {
    if (!row.cached && row.network !== false && ["text", "tts"].includes(row.kind)) target.costUnknown = true;
  } else {
    target.costUSD += Number(row.costUSD) || 0;
  }
}

export async function usage(at = new Date()) {
  const date = localDate(at);
  const rows = (await all("usage")).filter((row) => row.date === date);
  const summary = {
    id: "usage:" + date,
    date,
    ...blankAggregate(),
    costKnown: true,
    byProvider: {},
    byModel: {},
  };
  for (const row of rows) {
    addToAggregate(summary, row);
    const provider = row.provider || "desconocido";
    const modelKey = provider + " / " + (row.model || "desconocido");
    if (!summary.byProvider[provider]) summary.byProvider[provider] = blankAggregate();
    if (!summary.byModel[modelKey]) summary.byModel[modelKey] = { ...blankAggregate(), provider, model: row.model || "" };
    addToAggregate(summary.byProvider[provider], row);
    addToAggregate(summary.byModel[modelKey], row);
  }
  summary.costKnown = !summary.costUnknown && Object.values(summary.byProvider).every((entry) => !entry.costUnknown);
  delete summary.costUnknown;
  for (const entry of Object.values(summary.byProvider)) {
    entry.costKnown = !entry.costUnknown;
    delete entry.costUnknown;
  }
  for (const entry of Object.values(summary.byModel)) {
    entry.costKnown = !entry.costUnknown;
    delete entry.costUnknown;
  }
  return summary;
}

export async function usageHistory(limit = 120) {
  return (await all("usage"))
    .sort((a, b) => Number(b.ts) - Number(a.ts))
    .slice(0, Math.max(1, Math.min(1000, Number(limit) || 120)));
}

async function beginAttempt({ provider, model, kind, task }) {
  return withUsageLock(async () => {
    const now = Date.now();
    const date = localDate(new Date(now));
    const rows = (await all("usage")).filter((row) => row.date === date);
    const sent = rows.filter((row) => row.network !== false && !row.cached).length;
    if (sent >= Number(settings.dailyLimit)) {
      throw new AIError(
        "Límite diario local alcanzado (" + settings.dailyLimit + " solicitudes de red). Puedes cambiarlo en Ajustes; no modifica tu cuota real del proveedor.",
        { code: "daily_limit", provider, model },
      );
    }
    const record = {
      id: (globalThis.crypto?.randomUUID?.() || "u-" + now + "-" + Math.random().toString(36).slice(2)),
      ts: now,
      date,
      provider,
      model,
      kind,
      task: task || "chat",
      status: "pending",
      cached: false,
      network: true,
      attempt: 1,
      input: 0,
      output: 0,
      cacheHit: 0,
      cacheMiss: 0,
      costUSD: null,
      durationMs: 0,
    };
    await put("usage", record);
    return record;
  });
}

async function finishAttempt(record, patch) {
  return withUsageLock(async () => {
    const next = { ...record, ...patch, durationMs: Math.max(0, Date.now() - record.ts) };
    await put("usage", next);
    return next;
  });
}

async function recordCacheHit({ provider, model, kind, task }) {
  const now = Date.now();
  const record = {
    id: globalThis.crypto?.randomUUID?.() || "c-" + now + "-" + Math.random().toString(36).slice(2),
    ts: now,
    date: localDate(new Date(now)),
    provider,
    model,
    kind,
    task: task || "chat",
    status: "cache",
    cached: true,
    network: false,
    attempt: 0,
    input: 0,
    output: 0,
    costUSD: 0,
    durationMs: 0,
  };
  await withUsageLock(() => put("usage", record));
  return record;
}

function num(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && Number.isFinite(Number(value))) return Number(value);
  }
  return 0;
}

/** Normaliza los campos de usage de los tres formatos soportados. */
export function normalizeUsage(provider, json, kind = "text") {
  if (!json) return { input: 0, output: 0, cacheHit: 0, cacheMiss: 0, reported: false };
  const root = json.usage || json.usageMetadata || json;
  let input = 0;
  let output = 0;
  let cacheHit = 0;
  let cacheMiss = 0;
  if (provider === "gemini") {
    // Interactions puede devolver input_tokens/output_tokens; generateContent
    // usa promptTokenCount/candidatesTokenCount.
    input = num(
      root.input_tokens,
      root.inputTokens,
      root.total_input_tokens,
      root.promptTokenCount,
      root.prompt_tokens,
      root.input_token_count,
      root.input_tokens_details?.total_tokens,
    );
    output = num(
      root.output_tokens,
      root.outputTokens,
      root.total_output_tokens,
      root.candidatesTokenCount,
      root.completion_tokens,
      root.output_token_count,
      root.output_tokens_details?.total_tokens,
    );
    cacheHit = num(
      root.total_cached_tokens,
      root.cache_read_input_tokens,
      root.cached_content_token_count,
    );
    cacheMiss = Math.max(0, input - cacheHit);
  } else {
    input = num(root.prompt_tokens, root.input_tokens, root.promptTokenCount);
    output = num(root.completion_tokens, root.output_tokens, root.candidatesTokenCount);
    if (provider === "deepseek") {
      cacheHit = num(root.prompt_cache_hit_tokens, root.prompt_tokens_details?.cached_tokens);
      cacheMiss = num(root.prompt_cache_miss_tokens, Math.max(0, input - cacheHit));
    } else {
      cacheHit = num(root.prompt_tokens_details?.cached_tokens);
      cacheMiss = Math.max(0, input - cacheHit);
    }
  }
  const reported = Object.values(root || {}).some((value) => typeof value === "number" && value >= 0) ||
    Boolean(root?.input_tokens_details || root?.output_tokens_details);
  return { input, output, cacheHit, cacheMiss, reported: Boolean(reported && (input || output || kind === "models")) };
}

/* --------------------------------- Errores y reintentos --------------------------------- */

function parseRetryAfter(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function httpAIError(status, detail, retryAfter, meta = {}) {
  const text = String(detail || "").replace(/\s+/g, " ").slice(0, 240);
  const suffix = text ? " " + text : "";
  const base = { status, provider: meta.provider, model: meta.model, retryAfterMs: retryAfter };
  if (status === 401) {
    return new AIError("Credenciales rechazadas por el proveedor (401). Revisa la clave o el token." + suffix, {
      ...base, code: "auth", retryable: false,
    });
  }
  if (status === 403) {
    return new AIError("El proveedor denegó el acceso (403). Verifica permisos, modelo y facturación." + suffix, {
      ...base, code: "forbidden", retryable: false,
    });
  }
  if (status === 429) {
    return new AIError("Límite de solicitudes o cuota alcanzada (429). Intenta más tarde o cambia de modelo." + suffix, {
      ...base, code: "rate_limit", retryable: true,
    });
  }
  if (status === 408) {
    return new AIError("El proveedor agotó el tiempo de espera (408)." + suffix, {
      ...base, code: "timeout", retryable: true,
    });
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return new AIError("El proveedor no está disponible temporalmente (" + status + ")." + suffix, {
      ...base, code: "server", retryable: true,
    });
  }
  if (status === 404) {
    return new AIError("Modelo o recurso no encontrado (404). Verifica el identificador." + suffix, {
      ...base, code: "not_found", retryable: false,
    });
  }
  return new AIError("El proveedor rechazó la solicitud (HTTP " + status + ")." + suffix, {
    ...base, code: "http", retryable: false,
  });
}

function cancelledError(meta = {}) {
  return new AIError("Solicitud cancelada por el usuario.", { code: "cancelled", provider: meta.provider, model: meta.model });
}

function timeoutError(meta = {}) {
  return new AIError("Tiempo de espera agotado. Revisa la conexión o aumenta el tiempo límite del proveedor personalizado.", {
    code: "timeout", retryable: true, provider: meta.provider, model: meta.model,
  });
}

function invalidResponse(message, meta = {}) {
  return new AIError(message || "El proveedor devolvió una respuesta con un formato inválido.", {
    code: "invalid_response", retryable: false, provider: meta.provider, model: meta.model,
  });
}

function networkError(error, meta = {}) {
  if (error instanceof AIError) return error;
  if (error?.code === "cancelled") return cancelledError(meta);
  if (error?.name === "AbortError") {
    return new AIError("Solicitud cancelada o interrumpida.", {
      code: "timeout", retryable: true, provider: meta.provider, model: meta.model,
    });
  }
  if (error instanceof TypeError) {
    return new AIError("Sin conexión con el proveedor. Comprueba internet, CORS o la URL configurada.", {
      code: "network", retryable: true, provider: meta.provider, model: meta.model,
    });
  }
  if (error instanceof SyntaxError) return invalidResponse("El proveedor devolvió JSON inválido.", meta);
  return new AIError(error?.message || "Error desconocido del proveedor.", {
    code: "unknown", retryable: false, provider: meta.provider, model: meta.model,
  });
}

function createAbort(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => didTimeout,
    cleanup() {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onAbort);
    },
  };
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelledError());
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/* --------------------------------- Proveedores --------------------------------- */

function providerConfigured(provider) {
  if (settings.proxyUrl) return Boolean(secrets.proxyToken);
  return Boolean(secrets[provider + "Key"]);
}

function priorityProviders() {
  const order = [settings.provider];
  if (settings.fallback && settings.secondaryProvider) order.push(settings.secondaryProvider);
  if (settings.fallback) {
    for (const provider of ["gemini", "deepseek", "custom"]) order.push(provider);
  }
  return [...new Set(order)].filter((provider) => ["gemini", "deepseek", "custom"].includes(provider));
}

function defaultModel(provider) {
  if (provider === "gemini") return settings.geminiModel;
  if (provider === "deepseek") return settings.deepseekModel;
  return settings.customModel;
}

function routesForTask(task = "chat", { provider, model } = {}) {
  if (provider) {
    if (provider === "gemini" && !model) {
      return [
        { provider, model: settings.geminiModel, kind: "text" },
        ...(settings.fallback && settings.geminiFallback && settings.geminiFallback !== settings.geminiModel
          ? [{ provider, model: settings.geminiFallback, kind: "text" }]
          : []),
      ];
    }
    return [{ provider, model: model || defaultModel(provider), kind: "text" }];
  }
  const override = TASK_KEYS.includes(task) ? settings.taskOverrides?.[task] : null;
  let order = priorityProviders();
  let firstProvider = order[0];
  let firstModel = "";
  if (override?.provider || override?.model) {
    firstProvider = override.provider || order[0];
    firstModel = override.model || defaultModel(firstProvider);
    order = [firstProvider, ...(settings.fallback ? order.filter((p) => p !== firstProvider) : [])];
  }
  const routes = [];
  order.forEach((p, index) => {
    if (!p) return;
    if (p === "gemini") {
      const primaryModel = index === 0 && firstModel ? firstModel : settings.geminiModel;
      routes.push({ provider: p, model: primaryModel, kind: "text" });
      if (settings.fallback && settings.geminiFallback && settings.geminiFallback !== primaryModel) {
        routes.push({ provider: p, model: settings.geminiFallback, kind: "text" });
      }
    } else {
      routes.push({ provider: p, model: index === 0 && firstModel ? firstModel : defaultModel(p), kind: "text" });
    }
  });
  return routes.filter((route) => route.model);
}

function authorizationFor(provider, model, kind) {
  if (kind === "models") return { free: true };
  if (provider === "gemini" && settings.freeProject && isKnownFree(provider, model, kind)) {
    return { free: true };
  }
  if (settings.allowPaid) return { free: false };
  throw new AIError(
    "Solicitud bloqueada: confirma que tu proyecto Gemini no tiene facturación (solo modelos gratuitos) o autoriza gasto en Ajustes para esta sesión.",
    { code: "payment_blocked", provider, model },
  );
}

function directEndpoint(provider, kind, model) {
  const googleBase = "https://generativelanguage.googleapis.com";
  if (provider === "gemini") {
    if (kind === "tts") return { url: googleBase + "/v1beta/interactions", body: null };
    if (kind === "text") return { url: googleBase + "/v1/interactions", body: null };
    return { url: googleBase + "/v1beta/models?pageSize=1000", body: null, method: "GET" };
  }
  if (provider === "deepseek") return { url: "https://api.deepseek.com/chat/completions", body: null };
  if (!settings.customUrl) {
    throw new AIError("Falta configurar la URL HTTPS del proveedor personalizado.", { code: "config", provider, model });
  }
  const customBase = validateUrl(settings.customUrl, { allowEmpty: false, label: "La URL de API personalizada" })
    .replace(/\/chat\/completions$/i, "");
  return { url: customBase + "/chat/completions", body: null };
}

async function providerFetch(provider, kind, model, payload, signal) {
  let url;
  let method = "POST";
  let headers = { "Content-Type": "application/json" };
  let body;
  if (settings.proxyUrl) {
    const base = validateUrl(settings.proxyUrl, { allowEmpty: false, label: "La URL del Worker" })
      .replace(/\/api$/i, "");
    url = base + "/api";
    headers = { ...headers, Authorization: "Bearer " + secrets.proxyToken };
    body = JSON.stringify({
      provider,
      kind,
      model,
      body: payload,
      paid: Boolean(settings.allowPaid),
      freeProject: Boolean(settings.freeProject),
    });
  } else if (provider === "gemini") {
    const endpoint = directEndpoint(provider, kind, model);
    url = endpoint.url;
    method = endpoint.method || "POST";
    headers["x-goog-api-key"] = secrets.geminiKey;
    if (kind === "models") {
      if (payload?.pageToken) url += "&pageToken=" + encodeURIComponent(payload.pageToken);
    } else {
      body = JSON.stringify(payload);
    }
  } else if (provider === "deepseek" || provider === "custom") {
    url = directEndpoint(provider, kind, model).url;
    headers.Authorization = "Bearer " + secrets[provider + "Key"];
    body = JSON.stringify(payload);
  } else {
    throw new AIError("Proveedor desconocido.", { code: "config" });
  }
  return fetch(url, {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
    signal,
    cache: "no-store",
  });
}

function buildTextPayload(route, prompt, { streaming = false } = {}) {
  if (route.provider === "gemini") {
    return { model: route.model, input: prompt, store: false };
  }
  const payload = {
    model: route.model,
    messages: [{ role: "user", content: prompt }],
    stream: Boolean(streaming),
  };
  if (route.provider === "deepseek") {
    payload.max_tokens = settings.deepseekMaxTokens;
    payload.thinking = {
      type: settings.deepseekReasoning ? "enabled" : "disabled",
    };
    if (settings.deepseekReasoning) payload.reasoning_effort = settings.deepseekReasoningEffort;
  } else {
    payload.max_tokens = settings.customMaxTokens;
    payload.temperature = settings.customTemperature;
  }
  if (streaming) payload.stream_options = { include_usage: true };
  return payload;
}

function cacheConfigFor(route) {
  if (route.provider === "deepseek") {
    return {
      reasoning: settings.deepseekReasoning,
      effort: settings.deepseekReasoning ? settings.deepseekReasoningEffort : "",
      maxTokens: settings.deepseekMaxTokens,
    };
  }
  if (route.provider === "custom") {
    return {
      maxTokens: settings.customMaxTokens,
      temperature: settings.customTemperature,
      endpoint: settings.customUrl,
    };
  }
  return {};
}

function extractGeminiText(json) {
  const parts = [];
  for (const step of json?.steps || []) {
    if (step?.type !== "model_output") continue;
    for (const content of step.content || []) {
      if (content?.type === "text" && typeof content.text === "string") parts.push(content.text);
    }
  }
  // Compatibilidad con generateContent si el Worker antiguo aún respondiera así.
  if (!parts.length) {
    for (const part of json?.candidates?.[0]?.content?.parts || []) {
      if (part && !part.thought && typeof part.text === "string") parts.push(part.text);
    }
  }
  return parts.join("").trim();
}

function extractOpenAIContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "")).join("");
  }
  return "";
}

function extractOpenAIText(json) {
  return extractOpenAIContent(json?.choices?.[0]?.message?.content).trim();
}

function decodeBase64(value) {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new AIError("El audio base64 devuelto por el proveedor está dañado.", { code: "invalid_response" });
  }
}

export function pcmToWav(pcmBytes, { sampleRate = 24000, channels = 1, bitsPerSample = 16 } = {}) {
  const bytes = pcmBytes instanceof Uint8Array ? pcmBytes : new Uint8Array(pcmBytes);
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i++) header[offset + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + bytes.length, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * (bitsPerSample / 8), true);
  view.setUint16(32, channels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  write(36, "data");
  view.setUint32(40, bytes.length, true);
  return new Blob([header, bytes], { type: "audio/wav" });
}

/**
 * Gemini Interactions unario devuelve WAV dentro de steps[].content[].data.
 * Si algún día devolviera PCM L16, se envuelve en un WAV real; no hay MP3.
 */
export function parseGeminiTtsResponse(json) {
  const blocks = [];
  for (const step of json?.steps || []) {
    if (step?.type !== "model_output") continue;
    for (const content of step.content || []) {
      if (content?.type === "audio" && typeof content.data === "string" && content.data) {
        blocks.push(content);
      }
    }
  }
  if (!blocks.length) {
    // Compatibilidad defensiva con la forma generateContent, no usada aquí.
    for (const part of json?.candidates?.[0]?.content?.parts || []) {
      if (part?.inlineData?.data) {
        blocks.push({ data: part.inlineData.data, mime_type: part.inlineData.mimeType });
      }
    }
  }
  if (!blocks.length) throw invalidResponse("Gemini no devolvió audio en la respuesta.");
  const block = blocks[blocks.length - 1];
  const bytes = decodeBase64(block.data);
  const mime = String(block.mime_type || block.mimeType || "audio/wav").toLowerCase();
  if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return new Blob([bytes], { type: "audio/wav" });
  }
  if (mime.includes("l16") || mime.includes("pcm") || mime.includes("audio/raw")) {
    const rate = Number(/rate=(\d+)/.exec(mime)?.[1]) || 24000;
    return pcmToWav(bytes, { sampleRate: rate, channels: 1, bitsPerSample: 16 });
  }
  throw invalidResponse("Formato de audio no soportado (" + mime + "). Se esperaba WAV o PCM L16.");
}

async function readSSE(response, onData) {
  if (!response.body?.getReader) throw invalidResponse("El navegador no permite leer el streaming SSE.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const consumeLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      throw invalidResponse("Evento SSE inválido del proveedor.");
    }
    if (event?.error) {
      throw new AIError("El proveedor devolvió un error durante el streaming: " + String(event.error.message || event.error).slice(0, 200), {
        code: "server", retryable: true,
      });
    }
    onData(event);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) consumeLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeLine(buffer);
  } finally {
    try {
      await reader.cancel();
    } catch {}
    try {
      reader.releaseLock();
    } catch {}
  }
}

async function errorDetailFromResponse(response) {
  let text = "";
  try {
    text = await response.text();
  } catch {}
  try {
    const json = JSON.parse(text);
    const error = json?.error;
    return String(error?.message || error || json?.message || text).slice(0, 400);
  } catch {
    return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) || response.statusText || "";
  }
}

/**
 * Ejecuta una operación de red con reintentos progresivos acotados.
 * `prepare` devuelve el payload; `streaming` sólo aplica a texto compatible.
 */
async function runAttempts(route, { kind, task, payload, signal, timeoutMs, onDelta, streaming = false, parse }) {
  const maxAttempts = settings.maxRetries + 1;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw cancelledError(route);
    const record = await beginAttempt({ ...route, kind, task });
    record.attempt = attempt;
    const controller = createAbort(signal, timeoutMs);
    const meta = { ...route, kind };
    if (onDelta) onDelta("", { reset: true, provider: route.provider, model: route.model, attempt });
    try {
      const response = await providerFetch(route.provider, kind, route.model, payload, controller.signal);
      if (!response.ok) {
        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
        const detail = await errorDetailFromResponse(response);
        throw httpAIError(response.status, detail, retryAfterMs, meta);
      }
      let result;
      const contentType = String(response.headers.get("content-type") || "").toLowerCase();
      if (streaming && contentType.includes("text/event-stream")) {
        let text = "";
        let usageJson = null;
        await readSSE(response, (event) => {
          if (event.usage) usageJson = event.usage;
          const choices = event.choices || [];
          for (const choice of choices) {
            const delta = choice?.delta?.content;
            const piece = extractOpenAIContent(delta);
            if (piece) {
              text += piece;
              onDelta?.(piece, { reset: false, provider: route.provider, model: route.model, attempt });
            }
          }
        });
        if (!text.trim()) throw invalidResponse("El streaming terminó sin texto.", meta);
        result = { text: text.trim(), usage: normalizeUsage(route.provider, usageJson, "text"), usageJson };
      } else {
        let json;
        try {
          json = await response.json();
        } catch {
          throw invalidResponse("El proveedor devolvió JSON inválido.", meta);
        }
        result = await parse(json, { ...meta, onDelta });
      }
      if (!result || typeof result !== "object") throw invalidResponse("Respuesta vacía del proveedor.", meta);
      const usage = result.usage || normalizeUsage(route.provider, null, kind);
      const free = route.provider === "gemini" && settings.freeProject && isKnownFree(route.provider, route.model, kind);
      const costUSD =
        kind === "models"
          ? 0
          : !usage.reported
            ? null
            : calculateCost({
                provider: route.provider,
                model: route.model,
                kind,
                usage,
                at: new Date(record.ts),
                free,
                customInputPrice: settings.customInputPrice,
                customOutputPrice: settings.customOutputPrice,
              });
      await finishAttempt(record, {
        status: "ok",
        httpStatus: response.status,
        input: usage.input,
        output: usage.output,
        cacheHit: usage.cacheHit,
        cacheMiss: usage.cacheMiss,
        costUSD,
        free,
        usageReported: Boolean(usage.reported || kind === "models"),
      });
      return result;
    } catch (caught) {
      let error = caught instanceof AIError ? caught : networkError(caught, meta);
      if (controller.timedOut() && !signal?.aborted) error = timeoutError(meta);
      if (signal?.aborted) error = cancelledError(meta);
      await finishAttempt(record, {
        status: "error",
        errorCode: error.code,
        httpStatus: error.status || 0,
        input: 0,
        output: 0,
        costUSD: 0,
      });
      lastError = error;
      if (error.code === "cancelled" || !error.retryable || attempt >= maxAttempts) throw error;
      const backoff = Math.min(
        8000,
        Math.max(settings.retryBaseMs * 2 ** (attempt - 1), Math.min(error.retryAfterMs || 0, 5000)),
      ) + Math.floor(Math.random() * Math.max(1, Math.min(150, settings.retryBaseMs)));
      if (onDelta) onDelta("", { reset: true, retrying: true, provider: route.provider, model: route.model, attempt });
      try {
        await abortableSleep(backoff, signal);
      } catch {
        throw cancelledError(meta);
      }
    } finally {
      controller.cleanup();
    }
  }
  throw lastError || new AIError("No se pudo completar la solicitud.", { code: "all_failed", ...route });
}

function parseTextResponse(route, kind) {
  return (json, meta) => {
    let text = "";
    if (route.provider === "gemini") text = extractGeminiText(json);
    else text = extractOpenAIText(json);
    if (!text) throw invalidResponse("El proveedor no devolvió texto.", meta);
    return { text, usage: normalizeUsage(route.provider, json, kind) };
  };
}

/**
 * Genera texto con el orden de proveedores/modelos configurado. Nunca cambia
 * silenciosamente a un proveedor de pago: cada ruta se autoriza por separado.
 */
export async function generate(prompt, options = {}) {
  if (typeof prompt !== "string" || !prompt.trim()) throw new AIError("El texto para la IA está vacío.", { code: "input" });
  if (prompt.length > 400000) throw new AIError("El texto supera el máximo seguro de 400 000 caracteres.", { code: "input" });
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    // La caché todavía se consulta abajo; si no hay una respuesta guardada,
    // el error de red será claro.
  }
  const task = options.task || "chat";
  const routes = routesForTask(task, { provider: options.provider, model: options.model });
  if (!routes.length) throw new AIError("No hay proveedores ni modelos configurados.", { code: "not_configured" });
  const errors = [];
  let lastError = null;
  let notifiedReset = false;
  for (const route of routes) {
    const cacheId = "text:" + (await hash(JSON.stringify({
      version: 2,
      provider: route.provider,
      model: route.model,
      prompt,
      config: cacheConfigFor(route),
    })));
    if (!options.fresh) {
      const cached = await get("cache", cacheId);
      if (cached?.text) {
        await recordCacheHit({ ...route, task });
        options.onDelta?.(cached.text, { reset: true, cached: true, provider: route.provider, model: route.model });
        return { ...cached, cached: true, usage: null, task };
      }
    }
    if (!providerConfigured(route.provider)) {
      errors.push(route.provider + ": falta clave o token del Worker");
      // No ocultar el error real de una ruta ya intentada (401, 429, pago…)
      // con el aviso de una ruta alternativa que ni siquiera está configurada.
      lastError ??= new AIError("Faltan credenciales para " + route.provider + ".", {
        code: "not_configured", provider: route.provider, model: route.model,
      });
      continue;
    }
    try {
      authorizationFor(route.provider, route.model, "text");
    } catch (error) {
      errors.push(error.message);
      lastError = error;
      continue;
    }
    const streaming = Boolean(options.onDelta) && route.provider !== "gemini" && settings.compatibleStreaming;
    const payload = buildTextPayload(route, prompt, { streaming });
    if (options.onDelta && !notifiedReset) {
      options.onDelta("", { reset: true, provider: route.provider, model: route.model });
      notifiedReset = true;
    }
    try {
      const result = await runAttempts(route, {
        kind: "text",
        task,
        payload,
        signal: options.signal,
        timeoutMs:
          (route.provider === "custom" ? settings.customTimeoutSec : settings.requestTimeoutSec) * 1000,
        onDelta: streaming ? options.onDelta : undefined,
        streaming,
        parse: parseTextResponse(route, "text"),
      });
      const stored = {
        id: cacheId,
        text: result.text,
        provider: route.provider,
        model: route.model,
        task,
        usage: result.usage,
        created: Date.now(),
      };
      await put("cache", stored);
      options.onDelta?.(result.text, {
        reset: true,
        final: true,
        provider: route.provider,
        model: route.model,
      });
      return { ...stored, cached: false };
    } catch (error) {
      const aiError = error instanceof AIError ? error : networkError(error, route);
      errors.push(route.provider + " / " + route.model + ": " + aiError.message);
      lastError = aiError;
      if (aiError.code === "cancelled" || aiError.code === "daily_limit") break;
      if (options.onDelta && !notifiedReset) notifiedReset = true;
    }
  }
  if (lastError?.code === "cancelled" || lastError?.code === "daily_limit") throw lastError;
  const message = errors.join(" · ");
  throw new AIError(message || "No hay una ruta disponible. Configura un proveedor en Ajustes.", {
    code: lastError?.code || "not_configured",
    provider: lastError?.provider,
    model: lastError?.model,
  });
}

/* --------------------------------- TTS y WAV --------------------------------- */

function ttsPayload(model, text, voice, options, turns, speechKey = "speech_config") {
  const languageStyle = options.language ? " in " + options.language : "";
  const style = options.style || ("Natural, clara y pausada" + languageStyle);
  const payload = {
    model,
    response_format: { type: "audio" },
  };
  if (Array.isArray(turns) && turns.length) {
    const names = [...new Set(turns.map((turn) => turn.speaker))];
    const voiceMap = options.voiceMap || {};
    const configured = names.map((name, index) => ({
      speaker: name,
      voice: voiceMap[name] || options.voices?.[index] || (index === 0 ? voice : "Puck"),
    }));
    payload.input = [
      {
        type: "user_input",
        content: turns.map((turn) => ({
          type: "text",
          text: String(turn.text || ""),
          annotations: [{ type: "speech_metadata", speaker: turn.speaker, style }],
        })),
      },
    ];
    payload.generation_config = {
      [speechKey]: configured.length > 1 ? { speakers: configured } : [{ voice: configured[0]?.voice || voice }],
    };
  } else {
    payload.input = [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text: String(text || ""),
            annotations: [{ type: "speech_metadata", style }],
          },
        ],
      },
    ];
    payload.generation_config = { [speechKey]: [{ voice: voice || "Kore" }] };
  }
  return payload;
}

export function buildTtsPayload(model, text, voice = "Kore", options = {}, legacyTurns) {
  let turns = legacyTurns;
  let normalized = options && !Array.isArray(options) ? options : {};
  if (Array.isArray(options)) turns = options;
  return ttsPayload(model, text, voice, normalized, turns);
}

function ttsModels() {
  const list = [settings.ttsModel];
  if (settings.fallback && settings.ttsFallback && settings.ttsFallback !== settings.ttsModel) {
    list.push(settings.ttsFallback);
  }
  return list.filter(Boolean);
}

/**
 * Sintetiza con Gemini TTS y cachea cada segmento por contenido y modelo.
 * Firma nueva: tts(texto, voz, {turns, voiceMap, language, style, signal}).
 * Compatibilidad: tts("", null, turns) sigue funcionando.
 */
export async function tts(text, voice = "Kore", options = {}, legacyTurns) {
  let opts;
  let turns = legacyTurns;
  if (Array.isArray(options)) {
    turns = options;
    opts = {};
  } else {
    opts = options || {};
    if (Array.isArray(opts.turns)) turns = opts.turns;
  }
  const speakerTurns = Array.isArray(turns) ? turns.filter((t) => t && typeof t.text === "string" && t.text.trim()) : [];
  if (!speakerTurns.length && !String(text || "").trim()) {
    throw new AIError("No hay texto para sintetizar.", { code: "input" });
  }
  const errors = [];
  let lastError = null;
  for (const model of ttsModels()) {
    // La guía oficial vigente usa speech_config; el OpenAPI actual muestra
    // structured_speech_config. Mantenemos la forma de la guía y, ante un 400,
    // probamos una sola vez el nombre del esquema de la referencia.
    const variants = [
      { speechKey: "speech_config", payload: ttsPayload(model, text, voice, opts, speakerTurns.length ? speakerTurns : undefined) },
      { speechKey: "structured_speech_config", payload: ttsPayload(model, text, voice, opts, speakerTurns.length ? speakerTurns : undefined, "structured_speech_config") },
    ];
    for (const variant of variants) variant.cacheId = "tts:" + (await hash(JSON.stringify(variant.payload)));
    for (const variant of variants) {
      const cached = await get("cache", variant.cacheId);
      if (cached?.blob) {
        await recordCacheHit({ provider: "gemini", model, kind: "tts", task: opts.task || "tts" });
        return cached.blob;
      }
    }
    if (!providerConfigured("gemini")) {
      errors.push("gemini: falta clave o token del Worker");
      lastError ??= new AIError("Faltan credenciales para Gemini.", { code: "not_configured", provider: "gemini", model });
      continue;
    }
    try {
      authorizationFor("gemini", model, "tts");
    } catch (error) {
      errors.push(error.message);
      lastError = error;
      continue;
    }
    try {
      let result;
      let schemaError;
      for (let index = 0; index < variants.length; index++) {
        const variant = variants[index];
        try {
          result = await runAttempts(
            { provider: "gemini", model },
            {
              kind: "tts",
              task: opts.task || "tts",
              payload: variant.payload,
              signal: opts.signal,
              timeoutMs: settings.ttsTimeoutSec * 1000,
              parse: (json) => {
                const blob = parseGeminiTtsResponse(json);
                return { blob, usage: normalizeUsage("gemini", json, "tts") };
              },
            },
          );
          break;
        } catch (schemaAttemptError) {
          if (
            index === 0 &&
            schemaAttemptError instanceof AIError &&
            schemaAttemptError.status === 400 &&
            schemaAttemptError.code === "http" &&
            !opts.signal?.aborted
          ) {
            schemaError = schemaAttemptError;
            continue;
          }
          throw schemaAttemptError;
        }
      }
      if (!result) throw schemaError || new AIError("No se pudo generar el audio.", { code: "tts_failed" });
      for (const variant of variants) {
        await put("cache", {
          id: variant.cacheId,
          blob: result.blob,
          provider: "gemini",
          model,
          kind: "tts",
          created: Date.now(),
        });
      }
      return result.blob;
    } catch (error) {
      const aiError = error instanceof AIError ? error : networkError(error, { provider: "gemini", model });
      errors.push("gemini / " + model + ": " + aiError.message);
      lastError = aiError;
      if (aiError.code === "cancelled" || aiError.code === "daily_limit") throw aiError;
    }
  }
  if (lastError?.code === "cancelled" || lastError?.code === "daily_limit") throw lastError;
  throw new AIError(errors.join(" · ") || "No se pudo generar el audio.", {
    code: lastError?.code || "tts_failed",
    provider: "gemini",
    model: lastError?.model || settings.ttsModel,
  });
}

export async function joinWav(blobs) {
  if (!Array.isArray(blobs) || !blobs.length) throw new AIError("No hay segmentos WAV para unir.", { code: "input" });
  if (blobs.length === 1) return blobs[0];
  const chunks = [];
  let format;
  for (const blob of blobs) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 12) throw invalidResponse("WAV truncado.");
    let pos = 12;
    let fmt;
    let data;
    while (pos + 8 <= bytes.length) {
      const tag = String.fromCharCode(...bytes.slice(pos, pos + 4));
      const size = view.getUint32(pos + 4, true);
      if (pos + 8 + size > bytes.length) throw invalidResponse("WAV truncado.");
      if (tag === "fmt ") fmt = bytes.slice(pos + 8, pos + 8 + size);
      if (tag === "data") data = bytes.slice(pos + 8, pos + 8 + size);
      pos += 8 + size + (size % 2);
    }
    if (!fmt || !data) throw invalidResponse("WAV inválido: faltan bloques fmt o data.");
    if (format && (format.length !== fmt.length || format.some((value, index) => value !== fmt[index]))) {
      throw invalidResponse("Los segmentos WAV tienen formatos distintos y no se pueden unir.");
    }
    format = fmt;
    chunks.push(data);
  }
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const pad = format.length % 2;
  const header = new Uint8Array(28 + format.length + pad);
  const view = new DataView(header.buffer);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i++) header[offset + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, header.length + size - 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, format.length, true);
  header.set(format, 20);
  write(20 + format.length + pad, "data");
  view.setUint32(24 + format.length + pad, size, true);
  return new Blob([header, ...chunks], { type: "audio/wav" });
}

export function wavInfoFromBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.slice(0, 4)) !== "RIFF" || String.fromCharCode(...bytes.slice(8, 12)) !== "WAVE") return null;
  let pos = 12;
  let byteRate = 0;
  let dataSize = 0;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  while (pos + 8 <= bytes.length) {
    const tag = String.fromCharCode(...bytes.slice(pos, pos + 4));
    const size = view.getUint32(pos + 4, true);
    if (pos + 8 + size > bytes.length) break;
    if (tag === "fmt " && size >= 16) {
      channels = view.getUint16(pos + 10, true);
      sampleRate = view.getUint32(pos + 12, true);
      byteRate = view.getUint32(pos + 16, true);
      bits = view.getUint16(pos + 22, true);
    } else if (tag === "data") {
      dataSize = size;
    }
    pos += 8 + size + (size % 2);
  }
  if (!byteRate || !dataSize) return null;
  return { duration: dataSize / byteRate, byteRate, sampleRate, channels, bits, dataSize };
}

export async function wavDuration(blob) {
  const info = wavInfoFromBytes(await blob.arrayBuffer());
  return info?.duration || 0;
}

/* --------------------------------- Modelos disponibles --------------------------------- */

export async function listModels() {
  if (!providerConfigured("gemini")) {
    throw new AIError("Configura una clave de Gemini o el token del Worker antes de detectar modelos.", {
      code: "not_configured", provider: "gemini",
    });
  }
  const route = { provider: "gemini", model: settings.geminiModel || defaults.geminiModel };
  const names = [];
  let pageToken = "";
  for (let page = 0; page < 5; page++) {
    const result = await runAttempts(route, {
      kind: "models",
      task: "models",
      payload: pageToken ? { pageToken } : null,
      timeoutMs: 30000,
      parse: (json) => {
        if (!Array.isArray(json?.models)) throw invalidResponse("Gemini no devolvió una lista de modelos.");
        return { result: json };
      },
    });
    for (const model of result.result.models || []) {
      const name = String(model?.name || model || "").replace(/^models\//, "");
      if (name) names.push(name);
    }
    pageToken = String(result.result.nextPageToken || result.result.next_page_token || "");
    if (!pageToken) break;
  }
  return [...new Set(names)].sort();
}

/** Prueba una ruta concreta sin caché. Devuelve texto, proveedor y modelo usado. */
export async function testConnection({ provider, model, signal, onDelta } = {}) {
  return generate("Responde únicamente: conexión correcta. Código " + Date.now(), {
    task: "test",
    fresh: true,
    provider,
    model,
    signal,
    onDelta,
  });
}

export function routeSummary(task = "chat") {
  return routesForTask(task).map((route) => ({
    provider: route.provider,
    model: route.model,
    configured: providerConfigured(route.provider),
  }));
}
