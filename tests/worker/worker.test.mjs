import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../worker/index.js";

const ORIGIN = "https://nomadastoursmx.github.io";
let env;
let token;
let upstreamCalls;
let upstreamHandler;

function makeKV() {
  const map = new Map();
  return {
    map,
    async get(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async put(key, value) {
      map.set(key, String(value));
    },
  };
}

function makeEnv(overrides = {}) {
  env = {
    ALLOWED_ORIGIN: ORIGIN,
    ACCESS_TOKEN: token,
    GEMINI_KEY: "secret-gemini-para-pruebas",
    DEEPSEEK_KEY: "secret-deepseek-para-pruebas",
    CUSTOM_KEY: "secret-custom-para-pruebas",
    CUSTOM_BASE_URL: "https://api.custom.test/v1",
    GEMINI_UNBILLED: "true",
    ALLOW_PAID: "false",
    DAILY_REQUEST_LIMIT: "50",
    RATE_LIMIT_PER_MINUTE: "100",
    UPSTREAM_TIMEOUT_MS: "5000",
    RATE_LIMIT: makeKV(),
    ...overrides,
  };
  return env;
}

function request(wrapper, options = {}) {
  const method = options.method || "POST";
  const headers = new Headers();
  if (options.origin !== null) headers.set("Origin", options.origin ?? env.ALLOWED_ORIGIN.split(",")[0].trim());
  if (options.token !== null) headers.set("Authorization", "Bearer " + (options.token ?? env.ACCESS_TOKEN));
  if (method === "POST") headers.set("Content-Type", "application/json");
  if (options.headers) for (const [key, value] of Object.entries(options.headers)) headers.set(key, value);
  const init = { method, headers };
  if (method === "POST") {
    init.body = options.raw !== undefined ? options.raw : typeof wrapper === "string" ? wrapper : JSON.stringify(wrapper);
  }
  return new Request("https://worker.test" + (options.path || "/api"), init);
}

function geminiWrapper(overrides = {}) {
  return {
    provider: "gemini",
    kind: "text",
    model: "gemini-3.8-flash",
    body: { model: "gemini-3.8-flash", input: "hola", store: false },
    paid: false,
    freeProject: true,
    ...overrides,
  };
}

function deepseekWrapper(overrides = {}) {
  return {
    provider: "deepseek",
    kind: "text",
    model: "deepseek-flash",
    body: {
      model: "deepseek-flash",
      messages: [{ role: "user", content: "hola" }],
      max_tokens: 100,
      stream: false,
      thinking: { type: "disabled" },
    },
    paid: true,
    freeProject: false,
    ...overrides,
  };
}

function ttsWrapper(bodyOverrides = {}) {
  const body = {
    model: "gemini-3.8-flash-tts",
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text: "Hola mundo",
            annotations: [{ type: "speech_metadata", style: "Natural" }],
          },
        ],
      },
    ],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice: "Kore" }] },
    ...bodyOverrides,
  };
  return {
    provider: "gemini",
    kind: "tts",
    model: "gemini-3.8-flash-tts",
    body,
    paid: false,
    freeProject: true,
  };
}

const jsonResponse = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });

beforeEach(() => {
  token = "token-de-prueba-" + crypto.randomUUID();
  makeEnv();
  upstreamCalls = [];
  upstreamHandler = async () => jsonResponse({ ok: true });
  globalThis.fetch = async (url, init) => {
    upstreamCalls.push({ url: String(url), init });
    return upstreamHandler(String(url), init);
  };
});

test("CORS exacto, preflight, rutas y métodos", async () => {
  makeEnv({ ALLOWED_ORIGIN: ORIGIN + ", https://otra.example" });
  let response = await worker.fetch(request(null, { method: "OPTIONS", origin: "https://otra.example" }), env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://otra.example");
  assert.match(response.headers.get("Access-Control-Allow-Methods"), /POST/);
  assert.match(response.headers.get("Access-Control-Allow-Headers"), /authorization/i);
  assert.equal(response.headers.get("Vary"), "Origin");
  assert.equal(upstreamCalls.length, 0);

  response = await worker.fetch(request(null, { method: "OPTIONS", origin: "https://evil.example" }), env);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);

  response = await worker.fetch(request(geminiWrapper(), { origin: "https://evil.example" }), env);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(upstreamCalls.length, 0);

  response = await worker.fetch(request(geminiWrapper(), { origin: null }), env);
  assert.equal(response.status, 403);
  response = await worker.fetch(request(geminiWrapper(), { path: "/otra" }), env);
  assert.equal(response.status, 404);
  const getResponse = await worker.fetch(new Request("https://worker.test/api", { method: "GET", headers: { Origin: ORIGIN, Authorization: "Bearer " + env.ACCESS_TOKEN } }), env);
  assert.equal(getResponse.status, 405);
  assert.match(getResponse.headers.get("Allow"), /POST/);
  assert.equal(upstreamCalls.length, 0);
});

test("autenticación bearer obligatoria y sin filtraciones en la respuesta", async () => {
  upstreamHandler = async () => jsonResponse({ steps: [{ type: "model_output", content: [{ type: "text", text: "ok" }] }] });
  let response = await worker.fetch(request(geminiWrapper(), { token: "token-incorrecto" }), env);
  assert.equal(response.status, 401);
  assert.equal(upstreamCalls.length, 0);
  response = await worker.fetch(request(geminiWrapper(), { token: null }), env);
  assert.equal(response.status, 401);

  makeEnv({ ACCESS_TOKEN: "" });
  response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 503);
  assert.equal(JSON.parse(await response.text()).error.code, "not_configured");

  token = "token-de-prueba-" + crypto.randomUUID();
  makeEnv();
  response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  const text = await response.text();
  assert.equal(text.includes(env.ACCESS_TOKEN), false);
  assert.equal(text.includes(env.GEMINI_KEY), false);
  assert.equal(upstreamCalls.length, 1);
  const call = upstreamCalls[0];
  assert.equal(call.url, "https://generativelanguage.googleapis.com/v1/interactions");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["x-goog-api-key"], env.GEMINI_KEY);
  assert.deepEqual(JSON.parse(call.init.body), { model: "gemini-3.8-flash", input: "hola", store: false });
});

test("validación estricta del sobre, modelo y cuerpo; rechazo de campos arbitrarios", async () => {
  let response = await worker.fetch(request("{no es json", {}), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ extra: true })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ provider: "openai" })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ kind: "image" })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ model: "../otro" })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ body: { ...geminiWrapper().body, model: "gemini-de-pago" } })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ body: { ...geminiWrapper().body, tools: [{ code: "x" }] } })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ body: { ...geminiWrapper().body, model: { $ne: 1 } } })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ paid: "true" })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(geminiWrapper({ body: { model: "gemini-3.8-flash", input: "", store: false } })), env);
  assert.equal(response.status, 400);
  const huge = JSON.stringify({ ...geminiWrapper(), padding: "x".repeat(500_100) });
  response = await worker.fetch(request(huge), env);
  assert.equal(response.status, 413);
  assert.equal(upstreamCalls.length, 0);
});

test("compuerta de pago y gratuito: Gemini libre sólo si el Worker declara proyecto sin facturación", async () => {
  let response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls.length, 1);
  const body = JSON.parse(upstreamCalls[0].init.body);
  assert.deepEqual(Object.keys(body).sort(), ["input", "model", "store"]);
  assert.equal(body.store, false);

  upstreamCalls = [];
  makeEnv({ GEMINI_UNBILLED: "false" });
  response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 403);
  assert.equal(JSON.parse(await response.text()).error.code, "payment_blocked");
  assert.equal(upstreamCalls.length, 0);

  makeEnv({ ALLOW_PAID: "true", GEMINI_UNBILLED: "false" });
  response = await worker.fetch(request(geminiWrapper({ freeProject: false, paid: false })), env);
  assert.equal(response.status, 403);
  response = await worker.fetch(request(geminiWrapper({ freeProject: false, paid: true })), env);
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls.length, 1);

  // Un modelo fuera de la lista conocida no es gratuito aunque freeProject=true.
  upstreamCalls = [];
  makeEnv({ GEMINI_UNBILLED: "true", ALLOW_PAID: "false" });
  response = await worker.fetch(
    request(geminiWrapper({ model: "gemini-desconocido", body: { model: "gemini-desconocido", input: "hola", store: false } })),
    env,
  );
  assert.equal(response.status, 403);
  assert.equal(upstreamCalls.length, 0);
});

test("DeepSeek y personalizado: pago doble, destinos fijos y payload permitido", async () => {
  let response = await worker.fetch(request(deepseekWrapper()), env);
  assert.equal(response.status, 403);
  assert.equal(upstreamCalls.length, 0);

  response = await worker.fetch(request(deepseekWrapper({ paid: false })), env);
  assert.equal(response.status, 403);

  makeEnv({ ALLOW_PAID: "true" });
  response = await worker.fetch(request(deepseekWrapper()), env);
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls.length, 1);
  let call = upstreamCalls[0];
  assert.equal(call.url, "https://api.deepseek.com/chat/completions");
  assert.equal(call.init.headers.Authorization, "Bearer " + env.DEEPSEEK_KEY);
  assert.deepEqual(JSON.parse(call.init.body), {
    model: "deepseek-flash",
    messages: [{ role: "user", content: "hola" }],
    max_tokens: 100,
    stream: false,
    thinking: { type: "disabled" },
  });

  upstreamCalls = [];
  const custom = {
    provider: "custom",
    kind: "text",
    model: "modelo-x",
    body: { model: "modelo-x", messages: [{ role: "user", content: "hola" }], max_tokens: 64, temperature: 0.2, stream: false },
    paid: true,
    freeProject: false,
  };
  response = await worker.fetch(request(custom), env);
  assert.equal(response.status, 200);
  call = upstreamCalls[0];
  assert.equal(call.url, "https://api.custom.test/v1/chat/completions");
  assert.equal(call.init.headers.Authorization, "Bearer " + env.CUSTOM_KEY);
  assert.deepEqual(JSON.parse(call.init.body), custom.body);

  const bad = await worker.fetch(request({ ...custom, body: { ...custom.body, temperature: 9 } }), env);
  assert.equal(bad.status, 400);
  upstreamCalls = [];
  makeEnv({ ALLOW_PAID: "true", CUSTOM_BASE_URL: "http://inseguro.example/v1" });
  response = await worker.fetch(request(custom), env);
  assert.equal(response.status, 503);
  assert.equal(JSON.parse(await response.text()).error.code, "not_configured");
  assert.equal(upstreamCalls.length, 0);
});

test("TTS: esquema válido, máximo dos voces y error de campos no permitidos", async () => {
  let response = await worker.fetch(request(ttsWrapper()), env);
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls.length, 1);
  let call = upstreamCalls[0];
  assert.equal(call.url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  let sent = JSON.parse(call.init.body);
  assert.equal(sent.model, "gemini-3.8-flash-tts");
  assert.deepEqual(sent.response_format, { type: "audio" });
  assert.deepEqual(sent.generation_config.speech_config, [{ voice: "Kore" }]);
  assert.equal(sent.input[0].content[0].text, "Hola mundo");

  upstreamCalls = [];
  const structured = ttsWrapper({
    generation_config: {
      structured_speech_config: { speakers: [{ speaker: "Ana", voice: "Kore" }, { speaker: "Luis", voice: "Puck" }] },
    },
  });
  response = await worker.fetch(request(structured), env);
  assert.equal(response.status, 200);
  sent = JSON.parse(upstreamCalls[0].init.body);
  assert.equal(sent.generation_config.structured_speech_config.speakers.length, 2);

  upstreamCalls = [];
  response = await worker.fetch(
    request(ttsWrapper({ generation_config: { speech_config: { speakers: [{ speaker: "A", voice: "Kore" }, { speaker: "B", voice: "Puck" }, { speaker: "C", voice: "Leda" }] } } })),
    env,
  );
  assert.equal(response.status, 400);
  response = await worker.fetch(request(ttsWrapper({ generation_config: { otra: [] } })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(ttsWrapper({ input: [{ type: "user_input", content: [{ type: "text", text: "<script>", annotations: [{ type: "tool", name: "x" }] }] }] })), env);
  assert.equal(response.status, 400);
  response = await worker.fetch(request(ttsWrapper({ provider: "deepseek" })), env);
  assert.equal(response.status, 400);
  assert.equal(upstreamCalls.length, 0);
});

test("modelos: paginación permitida sin autorización de pago", async () => {
  makeEnv({ ALLOW_PAID: "false", GEMINI_UNBILLED: "false" });
  const wrapper = { provider: "gemini", kind: "models", model: "gemini-3.8-flash", body: { pageToken: "next_1" }, paid: false, freeProject: false };
  const response = await worker.fetch(request(wrapper), env);
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls.length, 1);
  assert.equal(upstreamCalls[0].init.method, "GET");
  assert.match(upstreamCalls[0].url, /\/v1beta\/models\?pageSize=1000&pageToken=next_1$/);
  assert.equal(upstreamCalls[0].init.headers["x-goog-api-key"], env.GEMINI_KEY);

  const bad = await worker.fetch(request({ ...wrapper, body: { pageToken: "bad token!" } }), env);
  assert.equal(bad.status, 400);
  const wrongProvider = await worker.fetch(request({ ...wrapper, provider: "deepseek", model: "deepseek-flash" }), env);
  assert.equal(wrongProvider.status, 400);
});

test("errores del upstream: estado, CORS, Retry-After, sin reintentos en Worker", async () => {
  upstreamHandler = async () => jsonResponse({ error: { message: "demasiadas solicitudes <b>hoy</b>" } }, 429, { "Retry-After": "7" });
  const response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.equal(response.headers.get("Retry-After"), "7");
  const body = await response.json();
  assert.equal(body.error.code, "upstream_error");
  assert.match(body.error.message, /429/);
  assert.match(body.error.message, /demasiadas solicitudes/);
  assert.equal(upstreamCalls.length, 1);

  upstreamCalls = [];
  upstreamHandler = async () => {
    throw new TypeError("network down");
  };
  const net = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(net.status, 502);
  assert.equal((await net.json()).error.code, "upstream_network");
  assert.equal(upstreamCalls.length, 1);
});

test("streaming SSE se reenvía sin alterar el cuerpo", async () => {
  makeEnv({ ALLOW_PAID: "true" });
  upstreamHandler = async () =>
    new Response('data: {"choices":[{"delta":{"content":"Hola"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    });
  const response = await worker.fetch(request(deepseekWrapper()), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type"), /text\/event-stream/);
  assert.equal(await response.text(), 'data: {"choices":[{"delta":{"content":"Hola"}}]}\n\ndata: [DONE]\n\n');
  assert.equal(upstreamCalls.length, 1);
});

test("límite diario y por minuto en backend; KV y memoria de respaldo", async () => {
  makeEnv({ DAILY_REQUEST_LIMIT: "1", RATE_LIMIT_PER_MINUTE: "10" });
  upstreamHandler = async () => jsonResponse({ ok: true });
  let response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-RateLimit-Limit-Day"), "1");
  assert.equal(response.headers.get("X-RateLimit-Remaining-Day"), "0");
  response = await worker.fetch(request(geminiWrapper({ body: { model: "gemini-3.8-flash", input: "otra", store: false } })), env);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "backend_daily_limit");
  assert.ok(Number(response.headers.get("Retry-After")) >= 1);
  assert.equal(upstreamCalls.length, 1);

  const minuteToken = "token-de-prueba-" + crypto.randomUUID();
  token = minuteToken;
  makeEnv({ ACCESS_TOKEN: minuteToken, DAILY_REQUEST_LIMIT: "20", RATE_LIMIT_PER_MINUTE: "1" });
  response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 200);
  response = await worker.fetch(request(geminiWrapper({ body: { model: "gemini-3.8-flash", input: "otra", store: false } })), env);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "backend_minute_limit");
  assert.equal(upstreamCalls.length, 2);

  const memoryToken = "token-de-prueba-" + crypto.randomUUID();
  token = memoryToken;
  makeEnv({ ACCESS_TOKEN: memoryToken, DAILY_REQUEST_LIMIT: "1", RATE_LIMIT: undefined });
  response = await worker.fetch(request(geminiWrapper()), env);
  assert.equal(response.status, 200);
  response = await worker.fetch(request(geminiWrapper({ body: { model: "gemini-3.8-flash", input: "otra", store: false } })), env);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "backend_daily_limit");
});

test("los registros del Worker no contienen tokens ni claves", async () => {
  upstreamHandler = async () => jsonResponse({ error: { message: "fallo interno simulado" } }, 500);
  const logs = [];
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = (...args) => logs.push(args.map(String).join(" "));
  console.error = (...args) => logs.push(args.map(String).join(" "));
  try {
    const response = await worker.fetch(request(geminiWrapper()), env);
    assert.equal(response.status, 500);
    const text = await response.text();
    assert.equal(text.includes(env.ACCESS_TOKEN), false);
    assert.equal(text.includes(env.GEMINI_KEY), false);
    assert.equal(logs.some((line) => line.includes(env.ACCESS_TOKEN) || line.includes(env.GEMINI_KEY)), false);
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
  }
});
