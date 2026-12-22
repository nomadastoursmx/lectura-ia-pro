/**
 * Proxy opcional de Lectura AI Pro para Cloudflare Workers.
 *
 * - Las claves de proveedor viven EXCLUSIVAMENTE como secretos del Worker.
 * - Autenticación bearer con comparación en tiempo constante (SHA-256).
 * - CORS por origen exacto (lista separada por comas en ALLOWED_ORIGIN).
 * - Validación y reconstrucción de payloads; nunca se reenvía un cuerpo arbitrario.
 * - Límite diario y por minuto por token (KV si está enlazado; si no, memoria
 *   del aislante, de mejor esfuerzo). No es una facturación atómica ni sustituye
 *   los presupuestos y cuotas del proveedor.
 */

const FREE_MODELS = new Set([
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
]);
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const VOICE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SPEAKER_RE = /^[\p{L}\p{N}_ -]{1,40}$/u;
const MAX_BODY_BYTES = 500_000;
const MAX_PROMPT_CHARS = 350_000;
const GEMINI_BASE = "https://generativelanguage.googleapis.com";
const memoryCounters = new Map();

class HttpError extends Error {
  constructor(status, message, options = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = options.code || "http_error";
    this.retryAfter = options.retryAfter || 0;
    this.headers = options.headers || {};
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assert(condition, message, code = "invalid_request") {
  if (!condition) throw new HttpError(400, message, { code });
}

function onlyKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) throw new HttpError(400, label + " contiene un campo no permitido.", { code: "invalid_request" });
  }
}

function clampInt(value, minimum, maximum, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.trunc(number)));
}

function configuredOrigins(env) {
  return String(env.ALLOWED_ORIGIN || "https://nomadastoursmx.github.io")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter((origin) => /^https?:\/\/[^/\s]+$/i.test(origin));
}

function baseHeaders(origin, extra = {}) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Expose-Headers": "Retry-After, X-RateLimit-Limit-Day, X-RateLimit-Remaining-Day, X-RateLimit-Limit-Minute, X-RateLimit-Remaining-Minute",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...extra,
  };
}

function jsonReply(body, status, origin, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: baseHeaders(origin, { "Content-Type": "application/json; charset=utf-8", ...extra }),
  });
}

function originDeniedReply() {
  // Sin Access-Control-Allow-Origin: un origen no autorizado no puede leer la respuesta.
  return new Response(JSON.stringify({ error: { message: "Origen no permitido.", code: "cors_denied" } }), {
    status: 403,
    headers: {
      Vary: "Origin",
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function errorReply(error, origin) {
  const headers = { ...(error.headers || {}) };
  if (error.retryAfter) headers["Retry-After"] = String(Math.ceil(error.retryAfter));
  return jsonReply(
    { error: { message: error.message, code: error.code || "error" } },
    error.status || 500,
    origin,
    headers,
  );
}

function plainError(status, message, code, retryAfter = 0) {
  return new HttpError(status, message, { code, retryAfter });
}

async function secureEqual(left, right) {
  const encoder = new TextEncoder();
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(left))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(right))),
  ]);
  const a = new Uint8Array(leftDigest);
  const b = new Uint8Array(rightDigest);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

async function identityFor(token) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function counterGet(env, key) {
  if (env.RATE_LIMIT && typeof env.RATE_LIMIT.get === "function") {
    const value = await env.RATE_LIMIT.get(key);
    return Number(value) || 0;
  }
  const entry = memoryCounters.get(key);
  if (!entry) return 0;
  if (entry.expires <= Date.now()) {
    memoryCounters.delete(key);
    return 0;
  }
  return entry.count;
}

async function counterIncrement(env, key, ttlSeconds) {
  const next = (await counterGet(env, key)) + 1;
  if (env.RATE_LIMIT && typeof env.RATE_LIMIT.put === "function") {
    // KV es eventualmente consistente; esta cuota es de mejor esfuerzo.
    await env.RATE_LIMIT.put(key, String(next), { expirationTtl: Math.max(60, ttlSeconds) });
  } else {
    memoryCounters.set(key, { count: next, expires: Date.now() + ttlSeconds * 1000 });
    if (memoryCounters.size > 2000) {
      for (const [mapKey, entry] of memoryCounters) {
        if (entry.expires <= Date.now()) memoryCounters.delete(mapKey);
      }
    }
  }
  return next;
}

async function enforceRateLimit(env, token) {
  const identity = await identityFor(token);
  const now = new Date();
  const minuteBucket = Math.floor(now.getTime() / 60000);
  const day = now.toISOString().slice(0, 10);
  const dailyLimit = clampInt(env.DAILY_REQUEST_LIMIT, 1, 100000, 60);
  const minuteLimit = clampInt(env.RATE_LIMIT_PER_MINUTE, 1, 1000, 12);
  const dayKey = "rl:" + identity + ":day:" + day;
  const minuteKey = "rl:" + identity + ":minute:" + minuteBucket;
  const usedDay = await counterGet(env, dayKey);
  const usedMinute = await counterGet(env, minuteKey);
  if (usedDay >= dailyLimit) {
    const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000;
    throw new HttpError(429, "Límite diario del Worker alcanzado. Espera al siguiente día UTC o ajusta las cuotas y presupuestos del proveedor.", {
      code: "backend_daily_limit",
      retryAfter: Math.max(1, nextMidnight - Math.floor(now.getTime() / 1000)),
    });
  }
  if (usedMinute >= minuteLimit) {
    throw new HttpError(429, "Demasiadas solicitudes por minuto en el Worker. Intenta de nuevo en un minuto.", {
      code: "backend_minute_limit",
      retryAfter: 60 - (Math.floor(now.getTime() / 1000) % 60),
    });
  }
  const nextDay = await counterIncrement(env, dayKey, 2 * 86400);
  const nextMinute = await counterIncrement(env, minuteKey, 180);
  return {
    "X-RateLimit-Limit-Day": String(dailyLimit),
    "X-RateLimit-Remaining-Day": String(Math.max(0, dailyLimit - nextDay)),
    "X-RateLimit-Limit-Minute": String(minuteLimit),
    "X-RateLimit-Remaining-Minute": String(Math.max(0, minuteLimit - nextMinute)),
  };
}

function sanitizeGenerationConfig(raw) {
  if (raw === undefined) return undefined;
  assert(isObject(raw), "generation_config inválido.");
  onlyKeys(raw, ["max_output_tokens", "thinking_level", "temperature", "top_p"], "generation_config");
  const safe = {};
  if ("max_output_tokens" in raw) {
    assert(Number.isInteger(raw.max_output_tokens) && raw.max_output_tokens >= 1 && raw.max_output_tokens <= 65536, "max_output_tokens inválido.");
    safe.max_output_tokens = raw.max_output_tokens;
  }
  if ("thinking_level" in raw) {
    assert(["low", "medium", "high"].includes(raw.thinking_level), "thinking_level inválido.");
    safe.thinking_level = raw.thinking_level;
  }
  if ("temperature" in raw) {
    assert(typeof raw.temperature === "number" && raw.temperature >= 0 && raw.temperature <= 2, "temperature inválida.");
    safe.temperature = raw.temperature;
  }
  if ("top_p" in raw) {
    assert(typeof raw.top_p === "number" && raw.top_p >= 0 && raw.top_p <= 1, "top_p inválido.");
    safe.top_p = raw.top_p;
  }
  return Object.keys(safe).length ? safe : undefined;
}

function sanitizeGeminiText(body, model) {
  assert(isObject(body), "Se esperaba un objeto body.");
  onlyKeys(body, ["model", "input", "store", "generation_config"], "body");
  assert(body.model === model, "El modelo del cuerpo no coincide con el modelo autorizado.");
  assert(typeof body.input === "string" && body.input.trim().length > 0 && body.input.length <= MAX_PROMPT_CHARS, "El texto de entrada está vacío o supera el límite.");
  assert(body.store === undefined || body.store === false, "No se permite almacenar interacciones desde el proxy.");
  const safe = { model, input: body.input, store: false };
  const config = sanitizeGenerationConfig(body.generation_config);
  if (config) safe.generation_config = config;
  return safe;
}

function sanitizeSpeechConfig(raw) {
  assert(raw && typeof raw === "object", "speech_config inválido.");
  let safe;
  if (Array.isArray(raw)) {
    assert(raw.length >= 1 && raw.length <= 2, "speech_config admite una o dos voces.");
    safe = raw.map((entry) => {
      assert(isObject(entry), "Voz inválida.");
      onlyKeys(entry, ["voice", "language", "speaker"], "Voz");
      assert(typeof entry.voice === "string" && VOICE_RE.test(entry.voice), "Identificador de voz inválido.");
      const voice = { voice: entry.voice };
      if (entry.language !== undefined) {
        assert(typeof entry.language === "string" && entry.language.length <= 40, "Idioma de voz inválido.");
        voice.language = entry.language;
      }
      if (entry.speaker !== undefined) {
        assert(typeof entry.speaker === "string" && SPEAKER_RE.test(entry.speaker), "Hablante inválido.");
        voice.speaker = entry.speaker;
      }
      return voice;
    });
  } else {
    onlyKeys(raw, ["speakers", "text_normalization"], "speech_config");
    assert(Array.isArray(raw.speakers) && raw.speakers.length >= 1 && raw.speakers.length <= 2, "Sólo se admiten hasta dos hablantes.");
    safe = {
      speakers: raw.speakers.map((entry) => {
        assert(isObject(entry), "Hablante inválido.");
        onlyKeys(entry, ["speaker", "voice"], "Hablante");
        assert(typeof entry.speaker === "string" && SPEAKER_RE.test(entry.speaker), "Nombre de hablante inválido.");
        assert(typeof entry.voice === "string" && VOICE_RE.test(entry.voice), "Voz de hablante inválida.");
        return { speaker: entry.speaker, voice: entry.voice };
      }),
    };
    if (raw.text_normalization !== undefined) {
      assert(["auto", "enabled", "disabled"].includes(raw.text_normalization), "text_normalization inválido.");
      safe.text_normalization = raw.text_normalization;
    }
  }
  return safe;
}

function sanitizeGeminiTts(body, model) {
  assert(isObject(body), "Se esperaba un objeto body.");
  onlyKeys(body, ["model", "input", "response_format", "generation_config"], "body");
  assert(body.model === model, "El modelo del cuerpo no coincide con el modelo autorizado.");
  assert(isObject(body.response_format) && body.response_format.type === "audio", "response_format debe pedir audio.");
  assert(Array.isArray(body.input) && body.input.length >= 1 && body.input.length <= 20, "input inválido.");
  let chars = 0;
  const input = body.input.map((entry) => {
    assert(isObject(entry), "Elemento input inválido.");
    onlyKeys(entry, ["type", "content"], "input");
    assert(entry.type === "user_input" && Array.isArray(entry.content) && entry.content.length >= 1 && entry.content.length <= 200, "user_input inválido.");
    const content = entry.content.map((part) => {
      assert(isObject(part), "Bloque de texto inválido.");
      onlyKeys(part, ["type", "text", "annotations"], "Bloque de texto");
      assert(part.type === "text" && typeof part.text === "string" && part.text.length > 0 && part.text.length <= 4000, "Texto TTS inválido.");
      chars += part.text.length;
      const safePart = { type: "text", text: part.text };
      if (part.annotations !== undefined) {
        assert(Array.isArray(part.annotations) && part.annotations.length <= 2, "annotations inválidas.");
        safePart.annotations = part.annotations.map((annotation) => {
          assert(isObject(annotation), "Anotación inválida.");
          onlyKeys(annotation, ["type", "speaker", "style"], "Anotación");
          assert(annotation.type === "speech_metadata", "Tipo de anotación no permitido.");
          const safe = { type: "speech_metadata" };
          if (annotation.speaker !== undefined) {
            assert(typeof annotation.speaker === "string" && SPEAKER_RE.test(annotation.speaker), "Hablante inválido.");
            safe.speaker = annotation.speaker;
          }
          if (annotation.style !== undefined) {
            assert(typeof annotation.style === "string" && annotation.style.length <= 500, "Estilo de voz inválido.");
            safe.style = annotation.style;
          }
          return safe;
        });
      }
      return safePart;
    });
    return { type: "user_input", content };
  });
  assert(chars <= 100_000, "El texto TTS supera el máximo del proxy.");
  assert(isObject(body.generation_config) && Object.keys(body.generation_config).length === 1, "generation_config inválido.");
  const key = Object.keys(body.generation_config)[0];
  assert(key === "speech_config" || key === "structured_speech_config", "Configuración de voz no permitida.");
  const safeSpeech = sanitizeSpeechConfig(body.generation_config[key]);
  return {
    model,
    input,
    response_format: { type: "audio" },
    generation_config: { [key]: safeSpeech },
  };
}

function sanitizeOpenAiText(body, model, provider) {
  assert(isObject(body), "Se esperaba un objeto body.");
  const allowed = ["model", "messages", "max_tokens", "stream", "stream_options"];
  if (provider === "deepseek") allowed.push("thinking", "reasoning_effort");
  else allowed.push("temperature");
  onlyKeys(body, allowed, "body");
  assert(body.model === model, "El modelo del cuerpo no coincide con el modelo autorizado.");
  assert(Array.isArray(body.messages) && body.messages.length >= 1 && body.messages.length <= 8, "messages inválido.");
  let chars = 0;
  const messages = body.messages.map((message) => {
    assert(isObject(message), "Mensaje inválido.");
    onlyKeys(message, ["role", "content"], "Mensaje");
    assert(["system", "user", "assistant"].includes(message.role), "Rol de mensaje inválido.");
    assert(typeof message.content === "string" && message.content.length > 0, "Contenido de mensaje inválido.");
    chars += message.content.length;
    return { role: message.role, content: message.content };
  });
  assert(chars <= MAX_PROMPT_CHARS, "El texto supera el máximo del proxy.");
  assert(Number.isInteger(body.max_tokens) && body.max_tokens >= 1 && body.max_tokens <= 65536, "max_tokens inválido.");
  assert(body.stream === undefined || typeof body.stream === "boolean", "stream inválido.");
  const safe = { model, messages, max_tokens: body.max_tokens, stream: body.stream === true };
  if (safe.stream) {
    assert(body.stream_options === undefined || (isObject(body.stream_options) && body.stream_options.include_usage === true), "stream_options inválido.");
    safe.stream_options = { include_usage: true };
  } else {
    assert(body.stream_options === undefined, "stream_options requiere stream=true.");
  }
  if (provider === "deepseek") {
    if (body.thinking !== undefined) {
      assert(isObject(body.thinking) && ["enabled", "disabled"].includes(body.thinking.type), "thinking inválido.");
      safe.thinking = { type: body.thinking.type };
    }
    if (body.reasoning_effort !== undefined) {
      assert(["low", "high", "max"].includes(body.reasoning_effort), "reasoning_effort inválido.");
      safe.reasoning_effort = body.reasoning_effort;
    }
  } else if (body.temperature !== undefined) {
    assert(typeof body.temperature === "number" && body.temperature >= 0 && body.temperature <= 2, "temperature inválida.");
    safe.temperature = body.temperature;
  }
  return safe;
}

function sanitizePageToken(body) {
  if (body === null || body === undefined) return "";
  assert(isObject(body), "body inválido para models.");
  onlyKeys(body, ["pageToken"], "body");
  if (body.pageToken === undefined || body.pageToken === "") return "";
  assert(typeof body.pageToken === "string" && /^[A-Za-z0-9._~+=\/-]{1,500}$/.test(body.pageToken), "pageToken inválido.");
  return body.pageToken;
}

function customBaseUrl(env) {
  const raw = String(env.CUSTOM_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!raw) throw plainError(503, "Proveedor personalizado no configurado en el Worker. Define CUSTOM_BASE_URL.", "not_configured");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw plainError(503, "CUSTOM_BASE_URL no es una URL válida.", "not_configured");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw plainError(503, "CUSTOM_BASE_URL debe ser HTTPS y no incluir credenciales, parámetros ni fragmentos.", "not_configured");
  }
  return url.href.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
}

function buildUpstream(env, provider, kind, model, body, pageToken) {
  if (provider === "gemini") {
    const key = env.GEMINI_KEY;
    if (!key) throw plainError(503, "Gemini no está configurado en el Worker.", "not_configured");
    const headers = { "Content-Type": "application/json", "x-goog-api-key": key };
    if (kind === "models") {
      let url = GEMINI_BASE + "/v1beta/models?pageSize=1000";
      if (pageToken) url += "&pageToken=" + encodeURIComponent(pageToken);
      return { url, method: "GET", headers, payload: undefined };
    }
    if (kind === "tts") {
      return {
        url: GEMINI_BASE + "/v1beta/interactions",
        method: "POST",
        headers,
        payload: sanitizeGeminiTts(body, model),
      };
    }
    return {
      url: GEMINI_BASE + "/v1/interactions",
      method: "POST",
      headers,
      payload: sanitizeGeminiText(body, model),
    };
  }
  assert(kind === "text", "Este proveedor sólo admite kind=text.", "invalid_request");
  const key = provider === "deepseek" ? env.DEEPSEEK_KEY : env.CUSTOM_KEY;
  if (!key) throw plainError(503, (provider === "deepseek" ? "DeepSeek" : "El proveedor personalizado") + " no está configurado en el Worker.", "not_configured");
  const base = provider === "deepseek" ? "https://api.deepseek.com" : customBaseUrl(env);
  return {
    url: base + "/chat/completions",
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    payload: sanitizeOpenAiText(body, model, provider),
  };
}

async function fetchWithTimeout(url, init, env, clientSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutMs = clampInt(env.UPSTREAM_TIMEOUT_MS, 5000, 300000, 180000);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (clientSignal) {
    if (clientSignal.aborted) controller.abort();
    else clientSignal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw plainError(504, "El proveedor agotó el tiempo de espera.", "upstream_timeout");
    if (clientSignal?.aborted) throw plainError(499, "Solicitud cancelada por el cliente.", "client_closed");
    throw plainError(502, "No se pudo conectar con el proveedor.", "upstream_network");
  } finally {
    clearTimeout(timer);
    clientSignal?.removeEventListener("abort", onAbort);
  }
}

function sanitizeUpstreamMessage(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 500);
}

async function upstreamErrorMessage(upstream) {
  let text = "";
  try {
    text = await upstream.text();
  } catch {}
  try {
    const parsed = JSON.parse(text);
    return sanitizeUpstreamMessage(parsed?.error?.message || parsed?.error || parsed?.message || text);
  } catch {
    return sanitizeUpstreamMessage(text.replace(/<[^>]*>/g, " "));
  }
}

async function handleApi(request, env, origin) {
  const token = bearerToken(request);
  if (!env.ACCESS_TOKEN) throw plainError(503, "El Worker no tiene ACCESS_TOKEN configurado.", "not_configured");
  if (!token || !(await secureEqual(token, env.ACCESS_TOKEN))) {
    throw plainError(401, "Token del Worker incorrecto o ausente.", "unauthorized");
  }
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_BODY_BYTES) throw plainError(413, "Solicitud demasiado grande.", "payload_too_large");
  let raw;
  try {
    raw = await request.text();
  } catch {
    throw plainError(400, "No se pudo leer el cuerpo de la solicitud.", "invalid_request");
  }
  if (raw.length > MAX_BODY_BYTES) throw plainError(413, "Solicitud demasiado grande.", "payload_too_large");
  let wrapper;
  try {
    wrapper = JSON.parse(raw);
  } catch {
    throw plainError(400, "El cuerpo no es JSON válido.", "invalid_request");
  }
  assert(isObject(wrapper), "El cuerpo debe ser un objeto JSON.");
  onlyKeys(wrapper, ["provider", "kind", "model", "body", "paid", "freeProject"], "Solicitud");
  const { provider, kind, model, body } = wrapper;
  const paid = wrapper.paid;
  const freeProject = wrapper.freeProject;
  assert(["gemini", "deepseek", "custom"].includes(provider), "Proveedor no permitido.");
  assert(["text", "tts", "models"].includes(kind), "Tipo de solicitud no permitido.");
  assert(typeof model === "string" && MODEL_RE.test(model), "Identificador de modelo inválido.");
  assert(paid === undefined || typeof paid === "boolean", "paid debe ser booleano.");
  assert(freeProject === undefined || typeof freeProject === "boolean", "freeProject debe ser booleano.");
  assert(body === undefined || body === null || isObject(body), "body inválido.");
  if (kind === "models") {
    assert(provider === "gemini", "models sólo está disponible para Gemini.");
  }
  if (kind === "tts") {
    assert(provider === "gemini", "TTS sólo está disponible con Gemini.");
  }
  if (provider !== "gemini" && kind !== "text") {
    throw new HttpError(400, "Operación no permitida para este proveedor.", { code: "invalid_request" });
  }

  const freeAllowed = kind !== "models" && provider === "gemini" &&
    freeProject === true && env.GEMINI_UNBILLED === "true" && FREE_MODELS.has(model);
  const paidAllowed = paid === true && env.ALLOW_PAID === "true";
  if (kind !== "models" && !freeAllowed && !paidAllowed) {
    throw new HttpError(403, "Pago no autorizado en el Worker. Activa ALLOW_PAID sólo si autorizas gasto, o usa un modelo gratuito con GEMINI_UNBILLED=true.", { code: "payment_blocked" });
  }

  const upstreamSpec = buildUpstream(env, provider, kind, model, body, kind === "models" ? sanitizePageToken(body) : "");
  const limitHeaders = await enforceRateLimit(env, token);
  const init = {
    method: upstreamSpec.method,
    headers: {
      ...upstreamSpec.headers,
      ...(upstreamSpec.payload !== undefined ? { "Content-Type": "application/json" } : {}),
    },
  };
  if (upstreamSpec.payload !== undefined) init.body = JSON.stringify(upstreamSpec.payload);
  const upstream = await fetchWithTimeout(upstreamSpec.url, init, env, request.signal);

  if (!upstream.ok) {
    const detail = await upstreamErrorMessage(upstream);
    const status = upstream.status >= 400 && upstream.status <= 599 ? upstream.status : 502;
    const responseHeaders = { ...limitHeaders };
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter && /^\d{1,6}$/.test(retryAfter)) responseHeaders["Retry-After"] = retryAfter;
    console.warn(JSON.stringify({ event: "upstream_error", provider, kind, model, status, code: "upstream_error" }));
    return jsonReply(
      { error: { message: "El proveedor respondió " + status + (detail ? ": " + detail : "."), code: "upstream_error", provider } },
      status,
      origin,
      responseHeaders,
    );
  }
  const contentType = String(upstream.headers.get("Content-Type") || "").toLowerCase();
  const headers = baseHeaders(origin, { ...limitHeaders });
  if (contentType.includes("text/event-stream")) {
    headers["Content-Type"] = "text/event-stream; charset=utf-8";
    headers["X-Accel-Buffering"] = "no";
  } else if (contentType.includes("application/json")) {
    headers["Content-Type"] = "application/json; charset=utf-8";
  } else {
    // El frontend sólo entiende JSON o SSE; si el proveedor responde algo
    // inesperado, se entrega como texto para que el cliente muestre un error claro.
    headers["Content-Type"] = "text/plain; charset=utf-8";
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

export default {
  async fetch(request, env = {}) {
    const origins = configuredOrigins(env);
    const origin = request.headers.get("Origin") || "";
    const allowed = origins.includes(origin);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      if (!allowed) return originDeniedReply();
      return new Response(null, { status: 204, headers: baseHeaders(origin) });
    }
    if (!allowed) return originDeniedReply();
    if (url.pathname !== "/api") {
      return jsonReply({ error: { message: "Ruta no válida. Usa /api.", code: "not_found" } }, 404, origin);
    }
    if (request.method !== "POST") {
      return jsonReply({ error: { message: "Método no permitido.", code: "method_not_allowed" } }, 405, origin, { Allow: "POST, OPTIONS" });
    }
    try {
      return await handleApi(request, env, origin);
    } catch (error) {
      if (!(error instanceof HttpError)) {
        console.error(JSON.stringify({ event: "worker_error", code: "internal_error" }));
        return errorReply(plainError(500, "Error interno del Worker. Revisa la configuración sin compartir secretos.", "internal_error"), origin);
      }
      return errorReply(error, origin);
    }
  },
};
