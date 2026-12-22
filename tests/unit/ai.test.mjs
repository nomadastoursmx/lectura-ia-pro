import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => memory.has(key) ? memory.get(key) : null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
};
const { STORES, clearStore } = await import("../../storage.js");
const {
  defaults,
  settings,
  secrets,
  configure,
  generate,
  tts,
  joinWav,
  wavDuration,
  parseGeminiTtsResponse,
  listModels,
  usage,
  usageHistory,
  normalizeUsage,
  AIError,
  buildTtsPayload,
} = await import("../../ai.js");

let fetchMock = async () => {
  throw new Error("fetch inesperado en la prueba");
};
let calls = [];
let fetchImpl = fetchMock;
globalThis.fetch = (...args) => {
  calls.push(args);
  return fetchImpl(...args);
};

async function reset(overrides = {}) {
  for (const name of STORES) await clearStore(name);
  for (const key of Object.keys(secrets)) secrets[key] = "";
  calls = [];
  fetchImpl = async () => {
    throw new Error("fetch inesperado en la prueba");
  };
  configure({
    ...defaults,
    taskOverrides: structuredClone(defaults.taskOverrides),
    provider: "gemini",
    secondaryProvider: "",
    fallback: true,
    geminiModel: "gemini-3.8-flash",
    geminiFallback: "",
    ttsFallback: "",
    maxRetries: 0,
    retryBaseMs: 1,
    dailyLimit: 100,
    freeProject: false,
    allowPaid: false,
    deepseekReasoning: false,
    ...overrides,
  });
}

beforeEach(async () => {
  await reset();
});

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function geminiSuccess(text, usageValue = { total_input_tokens: 7, total_output_tokens: 2, total_cached_tokens: 0 }) {
  return json({
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text }] }],
    usage: usageValue,
  });
}

function openAiSuccess(text, usageValue = { prompt_tokens: 10, completion_tokens: 3 }) {
  return json({ choices: [{ message: { role: "assistant", content: text } }], usage: usageValue });
}

function wavBytes(payloadSize = 8) {
  const bytes = new Uint8Array(44 + payloadSize);
  const view = new DataView(bytes.buffer);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + payloadSize, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint32(28, 48000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, payloadSize, true);
  for (let i = 44; i < bytes.length; i++) bytes[i] = (i * 7) % 255;
  return bytes;
}

const wavBlob = (size = 8) => new Blob([wavBytes(size)], { type: "audio/wav" });
const wavBase64 = (size = 8) => Buffer.from(wavBytes(size)).toString("base64");

function ttsResponse(base64 = wavBase64(), mime = "audio/wav") {
  return json({
    steps: [{ type: "model_output", content: [{ type: "audio", mime_type: mime, data: base64 }] }],
    usage: { total_input_tokens: 10, total_output_tokens: 250, total_cached_tokens: 0 },
  });
}

test("bloquea solicitudes sin autorización de pago y no toca la red", async () => {
  secrets.geminiKey = "clave-de-prueba";
  await assert.rejects(generate("hola"), (error) => error.code === "payment_blocked");
  assert.equal(calls.length, 0);
  secrets.deepseekKey = "clave-de-prueba";
  configure({ provider: "deepseek", fallback: false });
  await assert.rejects(generate("hola"), (error) => error.code === "payment_blocked");
  assert.equal(calls.length, 0);
  assert.match((await usage()).date, /^\d{4}-\d{2}-\d{2}$/);
});

test("fallback gratuito, caché, consumo y costo cero con proyecto sin facturación", async () => {
  configure({
    provider: "gemini",
    secondaryProvider: "",
    fallback: true,
    geminiModel: "gemini-3.1-flash-lite",
    geminiFallback: "gemini-3.8-flash",
    freeProject: true,
    allowPaid: false,
    maxRetries: 0,
  });
  secrets.geminiKey = "clave-de-prueba";
  fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(url, "https://generativelanguage.googleapis.com/v1/interactions");
    assert.equal(init.headers["x-goog-api-key"], "clave-de-prueba");
    assert.equal(body.input, "test");
    assert.equal(body.store, false);
    if (body.model === "gemini-3.1-flash-lite") {
      return json({ error: { message: "cuota agotada" } }, 429);
    }
    assert.equal(body.model, "gemini-3.8-flash");
    return geminiSuccess("correcto");
  };
  const first = await generate("test");
  assert.equal(first.text, "correcto");
  assert.equal(first.model, "gemini-3.8-flash");
  assert.equal(first.cached, false);
  assert.equal(calls.length, 2);
  const second = await generate("test");
  assert.equal(second.cached, true);
  assert.equal(calls.length, 3, "el modelo primario fallido se vuelve a intentar; el alternativo sale de caché");
  const summary = await usage();
  assert.equal(summary.calls, 3);
  assert.equal(summary.cacheHits, 1);
  assert.equal(summary.failed, 2);
  assert.equal(summary.input, 7);
  assert.equal(summary.output, 2);
  assert.equal(summary.costUSD, 0);
  assert.equal(summary.costKnown, true);
  const history = await usageHistory(20);
  assert.equal(history.length, 4);
  assert.equal(history.some((row) => row.cached), true);
  assert.equal(history.some((row) => row.status === "error" && row.errorCode === "rate_limit"), true);
});

test("401 no se reintenta y nunca pasa a un proveedor de pago sin autorización", async () => {
  configure({
    provider: "gemini",
    secondaryProvider: "deepseek",
    fallback: true,
    geminiModel: "gemini-3.8-flash",
    geminiFallback: "",
    freeProject: true,
    allowPaid: false,
    maxRetries: 2,
  });
  secrets.geminiKey = "clave-de-prueba";
  secrets.deepseekKey = "clave-de-prueba";
  fetchImpl = async (url) => {
    assert.match(url, /generativelanguage/);
    return json({ error: { message: "API key not valid" } }, 401);
  };
  await assert.rejects(generate("x"), (error) => {
    assert.match(error.message, /401/);
    assert.match(error.message, /Credenciales rechazadas/);
    return true;
  });
  assert.equal(calls.length, 1, "sólo Gemini; DeepSeek fue bloqueado antes de cualquier red");
  assert.equal(calls.some(([url]) => String(url).includes("api.deepseek.com")), false);
});

test("403 no se reintenta; un fallback de pago autorizado sí puede usarse", async () => {
  configure({
    provider: "deepseek",
    secondaryProvider: "gemini",
    fallback: true,
    geminiModel: "gemini-3.8-flash",
    geminiFallback: "",
    deepseekModel: "deepseek-flash",
    allowPaid: true,
    freeProject: false,
    maxRetries: 3,
  });
  secrets.deepseekKey = "clave-de-prueba";
  secrets.geminiKey = "clave-de-prueba";
  fetchImpl = async (url) => {
    if (String(url).includes("api.deepseek.com")) return json({ error: { message: "forbidden" } }, 403);
    return geminiSuccess("desde gemini");
  };
  const result = await generate("x");
  assert.equal(result.provider, "gemini");
  assert.equal(result.text, "desde gemini");
  assert.equal(calls.length, 2, "un 403 no se reintenta");
  const summary = await usage();
  assert.equal(summary.calls, 2);
  assert.equal(summary.failed, 1);
});

test("429 se reintenta de forma limitada y el fallo queda contabilizado", async () => {
  configure({
    provider: "deepseek",
    secondaryProvider: "",
    fallback: false,
    allowPaid: true,
    maxRetries: 2,
    retryBaseMs: 1,
  });
  secrets.deepseekKey = "clave-de-prueba";
  fetchImpl = async () => json({ error: { message: "too many requests" } }, 429, { "Retry-After": "0" });
  const start = Date.now();
  await assert.rejects(generate("x"), (error) => error.code === "rate_limit");
  assert.equal(calls.length, 3);
  assert.ok(Date.now() - start < 1500);
  const summary = await usage();
  assert.equal(summary.failed, 3);
  assert.equal(summary.calls, 3);
});

test("500 se recupera con un reintento; 503 agotado devuelve error de servidor", async () => {
  configure({ provider: "deepseek", fallback: false, allowPaid: true, maxRetries: 2, retryBaseMs: 1 });
  secrets.deepseekKey = "clave-de-prueba";
  let attempt = 0;
  fetchImpl = async () => {
    attempt++;
    return attempt === 1 ? json({ error: { message: "temporal" } }, 500) : openAiSuccess("recuperado");
  };
  const result = await generate("x");
  assert.equal(result.text, "recuperado");
  assert.equal(calls.length, 2);
  assert.equal((await usage()).failed, 1);

  await reset({ provider: "deepseek", fallback: false, allowPaid: true, maxRetries: 1, retryBaseMs: 1 });
  secrets.deepseekKey = "clave-de-prueba";
  fetchImpl = async () => json({ error: { message: "no disponible" } }, 503);
  await assert.rejects(generate("x"), (error) => error.code === "server");
  assert.equal(calls.length, 2);
});

test("errores de red, respuestas inválidas y tiempo agotado tienen tratamiento acotado", async () => {
  configure({ provider: "deepseek", fallback: false, allowPaid: true, maxRetries: 1, retryBaseMs: 1 });
  secrets.deepseekKey = "clave-de-prueba";
  let attempt = 0;
  fetchImpl = async () => {
    attempt++;
    if (attempt === 1) throw new TypeError("fetch failed");
    return openAiSuccess("conectado");
  };
  assert.equal((await generate("red")).text, "conectado");
  assert.equal(calls.length, 2);

  await reset({ provider: "gemini", geminiModel: "gemini-3.8-flash", freeProject: true, maxRetries: 2 });
  secrets.geminiKey = "clave-de-prueba";
  fetchImpl = async () => json({ steps: [] });
  await assert.rejects(generate("vacío"), (error) => error.code === "invalid_response");
  assert.equal(calls.length, 1, "una respuesta inválida no se reintenta");

  await reset({
    provider: "custom",
    fallback: false,
    allowPaid: true,
    customUrl: "https://api.ejemplo.test/v1",
    customModel: "modelo-x",
    customTimeoutSec: 5,
    maxRetries: 0,
  });
  secrets.customKey = "clave-de-prueba";
  fetchImpl = async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
  const started = Date.now();
  await assert.rejects(generate("espera"), (error) => error.code === "timeout");
  assert.ok(Date.now() - started >= 4500);
  assert.equal(calls.length, 1);
});

test("proveedor personalizado: payload OpenAI, streaming SSE real y caché", async () => {
  configure({
    provider: "custom",
    secondaryProvider: "",
    fallback: false,
    allowPaid: true,
    freeProject: false,
    customUrl: "https://api.ejemplo.test/v1",
    customModel: "modelo-x",
    customMaxTokens: 1234,
    customTemperature: 0.2,
    compatibleStreaming: true,
    maxRetries: 0,
  });
  secrets.customKey = "clave-de-prueba";
  fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.ejemplo.test/v1/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer clave-de-prueba");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "modelo-x");
    assert.equal(body.max_tokens, 1234);
    assert.equal(body.temperature, 0.2);
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.deepEqual(body.messages, [{ role: "user", content: "hola" }]);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hola "}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"mundo"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":2}}\n\n'));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  let live = "";
  const events = [];
  const result = await generate("hola", {
    onDelta: (text, info) => {
      if (info.reset) live = text || "";
      else live += text || "";
      events.push({ text, reset: Boolean(info.reset) });
    },
  });
  assert.equal(result.text, "Hola mundo");
  assert.equal(live, "Hola mundo");
  assert.equal(calls.length, 1);
  const cached = await generate("hola");
  assert.equal(cached.cached, true);
  assert.equal(calls.length, 1);
  const summary = await usage();
  assert.equal(summary.input, 11);
  assert.equal(summary.output, 2);
  assert.equal(summary.cacheHits, 1);
  assert.equal(summary.costKnown, false, "proveedor personalizado sin precio configurado");
  assert.equal(summary.costUSD, 0);
});

test("DeepSeek: razonamiento configurable, cache hit/miss y costo estimado", async () => {
  configure({
    provider: "deepseek",
    secondaryProvider: "",
    fallback: false,
    allowPaid: true,
    deepseekReasoning: true,
    deepseekReasoningEffort: "high",
    deepseekMaxTokens: 2048,
    maxRetries: 0,
  });
  secrets.deepseekKey = "clave-de-prueba";
  fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "deepseek-flash");
    assert.equal(body.max_tokens, 2048);
    assert.deepEqual(body.thinking, { type: "enabled" });
    assert.equal(body.reasoning_effort, "high");
    assert.equal(body.stream, false);
    return openAiSuccess("razonado", {
      prompt_tokens: 10,
      completion_tokens: 3,
      prompt_cache_hit_tokens: 4,
      prompt_cache_miss_tokens: 6,
    });
  };
  const result = await generate("piensa");
  assert.equal(result.text, "razonado");
  const [row] = await usageHistory(10);
  assert.equal(row.status, "ok");
  assert.equal(row.input, 10);
  assert.equal(row.output, 3);
  assert.equal(row.cacheHit, 4);
  assert.equal(row.cacheMiss, 6);
  assert.equal(typeof row.costUSD, "number");
  assert.ok(row.costUSD > 0 && row.costUSD < 0.001);
  assert.equal(normalizeUsage("gemini", { usage: { total_cached_tokens: 5, total_input_tokens: 20, total_output_tokens: 8 } }).cacheHit, 5);
});

test("límite diario local bloquea red nueva, pero permite respuestas en caché", async () => {
  configure({
    provider: "gemini",
    secondaryProvider: "",
    fallback: false,
    geminiModel: "gemini-3.8-flash",
    geminiFallback: "",
    freeProject: true,
    maxRetries: 0,
    dailyLimit: 2,
  });
  secrets.geminiKey = "clave-de-prueba";
  fetchImpl = async () => geminiSuccess("respuesta");
  await generate("uno");
  await generate("dos");
  await assert.rejects(generate("tres"), (error) => error.code === "daily_limit");
  assert.equal(calls.length, 2);
  const cached = await generate("uno");
  assert.equal(cached.cached, true);
  const summary = await usage();
  assert.equal(summary.calls, 2);
  assert.equal(summary.cacheHits, 1);
  assert.ok(summary.calls <= settings.dailyLimit);
});

test("cancelación previa y durante la petición no genera reintentos ni caché", async () => {
  configure({ provider: "deepseek", fallback: false, allowPaid: true, maxRetries: 2 });
  secrets.deepseekKey = "clave-de-prueba";
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(generate("x", { signal: controller.signal }), (error) => error.code === "cancelled");
  assert.equal(calls.length, 0);

  const live = new AbortController();
  fetchImpl = async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
  const pending = generate("x", { signal: live.signal });
  setTimeout(() => live.abort(), 20);
  await assert.rejects(pending, (error) => error.code === "cancelled");
  assert.equal(calls.length, 1);
  assert.equal((await usage()).cacheHits, 0);
});

test("TTS Interactions usa WAV, caché por segmento y voces múltiples", async () => {
  configure({
    provider: "gemini",
    freeProject: true,
    allowPaid: false,
    ttsModel: "gemini-3.8-flash-tts",
    ttsFallback: "",
    maxRetries: 0,
  });
  secrets.geminiKey = "clave-de-prueba";
  fetchImpl = async (url, init) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/interactions");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "gemini-3.8-flash-tts");
    assert.deepEqual(body.response_format, { type: "audio" });
    const speechConfig = body.generation_config.speech_config;
    assert.ok(Array.isArray(speechConfig) || (speechConfig && Array.isArray(speechConfig.speakers)));
    return ttsResponse();
  };
  const blob = await tts("Hola mundo", "Kore", { style: "Natural", language: "español" });
  assert.equal(blob.type, "audio/wav");
  assert.equal(blob.size, 52);
  assert.equal(await wavDuration(blob), 8 / 48000);
  const body = JSON.parse(calls[0][1].body);
  assert.equal(body.input[0].type, "user_input");
  assert.equal(body.input[0].content[0].text, "Hola mundo");
  assert.equal(body.input[0].content[0].annotations[0].type, "speech_metadata");
  assert.equal(body.input[0].content[0].annotations[0].style, "Natural");
  assert.deepEqual(body.generation_config.speech_config, [{ voice: "Kore" }]);

  const again = await tts("Hola mundo", "Kore", { style: "Natural", language: "español" });
  assert.equal(again.size, 52);
  assert.equal(calls.length, 1);
  const multi = await tts("", "Kore", {
    turns: [{ speaker: "Ana", text: "Hola" }, { speaker: "Luis", text: "¿Qué tal?" }],
    voiceMap: { Ana: "Kore", Luis: "Puck" },
  });
  assert.equal(multi.type, "audio/wav");
  assert.equal(calls.length, 2);
  const multiBody = JSON.parse(calls[1][1].body);
  assert.equal(multiBody.generation_config.speech_config.speakers.length, 2);
  assert.deepEqual(multiBody.generation_config.speech_config.speakers[1], { speaker: "Luis", voice: "Puck" });
  assert.equal(multiBody.input[0].content[1].annotations[0].speaker, "Luis");
  const summary = await usage();
  assert.equal(summary.cacheHits, 1);
  assert.equal(summary.costUSD, 0);
  assert.equal(summary.input, 20, "dos segmentos TTS de red; el tercero salió de caché");
  assert.equal(summary.output, 500);
});

test("TTS tolera el nombre de esquema de la referencia oficial tras un 400", async () => {
  configure({
    provider: "gemini",
    freeProject: true,
    ttsModel: "gemini-3.8-flash-tts",
    ttsFallback: "",
    maxRetries: 0,
  });
  secrets.geminiKey = "clave-de-prueba";
  let first = true;
  fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (first) {
      assert.ok("speech_config" in body.generation_config);
      first = false;
      return json({ error: { message: "Unknown name speech_config" } }, 400);
    }
    assert.ok("structured_speech_config" in body.generation_config);
    assert.equal("speech_config" in body.generation_config, false);
    return ttsResponse();
  };
  const blob = await tts("Texto para compatibilidad", "Kore");
  assert.equal(blob.type, "audio/wav");
  assert.equal(calls.length, 2);
  const before = calls.length;
  await tts("Texto para compatibilidad", "Kore");
  assert.equal(calls.length, before, "ambas variantes comparten la caché");
});

test("joinWav concatena muestras y PCM L16 se envuelve como WAV real", async () => {
  const joined = await joinWav([wavBlob(8), wavBlob(8)]);
  assert.equal(joined.type, "audio/wav");
  assert.equal(joined.size, 44 + 16);
  const bytes = new Uint8Array(await joined.arrayBuffer());
  assert.equal(new DataView(bytes.buffer).getUint32(40, true), 16);
  const pcm = Buffer.from([0, 0, 10, 0, 20, 0, 30, 0]).toString("base64");
  const wrapped = parseGeminiTtsResponse({
    steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/l16;rate=16000", data: pcm }] }],
  });
  assert.equal(wrapped.type, "audio/wav");
  assert.equal(wrapped.size, 52);
  assert.equal(await wavDuration(wrapped), 8 / 32000);
  assert.throws(() => parseGeminiTtsResponse({ steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/mpeg", data: Buffer.from("ID3fake").toString("base64") }] }] }), /no soportado/);
  assert.equal(buildTtsPayload("m", "hola", "Kore").generation_config.speech_config[0].voice, "Kore");
});

test("listModels pagina la API oficial y cuenta las solicitudes", async () => {
  configure({ provider: "gemini", fallback: false, freeProject: false, allowPaid: false, maxRetries: 0 });
  secrets.geminiKey = "clave-de-prueba";
  fetchImpl = async (url, init) => {
    assert.equal(init.method, "GET");
    assert.equal(init.headers["x-goog-api-key"], "clave-de-prueba");
    if (!url.includes("pageToken=")) {
      return json({ models: [{ name: "models/gemini-3.8-flash" }, { name: "models/gemini-3.8-flash-tts" }], nextPageToken: "next" });
    }
    assert.match(url, /pageToken=next/);
    return json({ models: [{ name: "models/gemini-3.1-flash-lite" }] });
  };
  const models = await listModels();
  assert.deepEqual(models, ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.8-flash-tts"]);
  assert.equal(calls.length, 2);
  const summary = await usage();
  assert.equal(summary.calls, 2);
  assert.equal(summary.costUSD, 0);
  assert.equal(summary.failed, 0);
});
