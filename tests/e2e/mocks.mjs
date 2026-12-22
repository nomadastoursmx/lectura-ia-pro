import { wavBase64 } from "./helpers.mjs";

const HOST = "https://generativelanguage.googleapis.com";

function preflightHeaders(request) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": request.headers()["access-control-request-headers"] || "content-type, x-goog-api-key, authorization",
    "Access-Control-Max-Age": "600",
  };
}

/**
 * Simula HTTP de Gemini para la interfaz. No es una prueba de API real: el
 * documento TEST_RESULTS.md y el título de la prueba lo distinguen.
 */
export async function mockGemini(page, options = {}) {
  const calls = [];
  let answer = options.answer || "La fotosíntesis transforma la luz solar en energía química [D1, Página 1]. Una cita inventada [D1, Página 99].";
  let failuresLeft = Number(options.failuresLeft) || 0;
  let failureStatus = Number(options.failureStatus) || 429;
  let textDelayMs = Number(options.textDelayMs) || 0;
  let ttsSegments = Number(options.ttsSegments) || 1;
  let ttsDuration = Number(options.ttsDuration) || 8;
  let ttsDelayMs = Number(options.ttsDelayMs) || 0;
  let requests = 0;
  let networkHits = 0;
  const studyPayload = options.studyPayload || buildStudyPayload();
  const podcastTurns = options.podcastTurns || buildPodcastTurns();
  const regeneratedTurn = options.regeneratedTurn || { speaker: "Luis", text: "Intervención regenerada por la prueba sobre la clorofila y la luz." };

  await page.route(HOST + "/**", async (route) => {
    const request = route.request();
    const url = request.url();
    requests++;
    const respond = async (payload) => {
      try {
        await route.fulfill(payload);
      } catch (error) {
        // Una cancelación del cliente puede abortar la petición antes de que
        // el mock termine de responder; no es un fallo de la aplicación.
        if (!/closed|disposed|canceled|cancelled|aborted|interrupted/i.test(String(error))) throw error;
      }
    };
    if (request.method() === "OPTIONS") {
      await respond({ status: 204, headers: preflightHeaders(request), body: "" });
      return;
    }
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After" };
    const fulfillJson = (body, status = 200, extra = {}) =>
      respond({ status, headers: { ...cors, ...extra }, contentType: "application/json", body: JSON.stringify(body) });
    networkHits++;
    calls.push({ url, method: request.method(), body: request.postDataJSON?.() ?? null });
    if (url.includes("/v1beta/models")) {
      await fulfillJson(options.models || { models: [{ name: "models/gemini-3.8-flash" }, { name: "models/gemini-3.8-flash-tts" }, { name: "models/gemini-3.1-flash-lite" }] });
      return;
    }
    if (failuresLeft > 0) {
      failuresLeft--;
      await fulfillJson({ error: { message: options.failureMessage || "Cuota simulada para la prueba" } }, failureStatus, { "Retry-After": "0" });
      return;
    }
    if (url.includes("/v1beta/interactions")) {
      const body = request.postDataJSON();
      if (ttsDelayMs) await new Promise((resolve) => setTimeout(resolve, ttsDelayMs));
      if (ttsSegments > 1 && calls.filter((call) => call.url.includes("/v1beta/interactions")).length < ttsSegments) {
        // El primer segmento usado por el test de cancelación se controla por options.
      }
      const payload = wavBase64({ seconds: ttsDuration });
      await fulfillJson({
        steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: payload }] }],
        usage: { total_input_tokens: 20, total_output_tokens: 100 + (body.input?.[0]?.content?.length || 1) },
      });
      return;
    }
    if (url.includes("/v1/interactions")) {
      const body = request.postDataJSON();
      const input = typeof body.input === "string" ? body.input : "";
      if (textDelayMs) await new Promise((resolve) => setTimeout(resolve, textDelayMs));
      let text;
      if (input.startsWith("Eres un diseñador instruccional.")) {
        text = "```json\n" + JSON.stringify(studyPayload) + "\n```";
      } else if (input.startsWith("Eres guionista de podcasts educativos.")) {
        text = "Aquí está el guion:\n" + JSON.stringify(podcastTurns);
      } else if (input.startsWith("Eres guionista de podcasts. Reescribe únicamente")) {
        text = JSON.stringify(regeneratedTurn);
      } else if (input.includes("Responde únicamente: conexión correcta.")) {
        text = "conexión correcta";
      } else if (options.answerByInput) {
        text = options.answerByInput(input);
      } else {
        text = answer;
      }
      await fulfillJson({
        status: "completed",
        steps: [{ type: "model_output", content: [{ type: "text", text }] }],
        usage: { total_input_tokens: 123, total_output_tokens: 45, total_cached_tokens: 0 },
      });
      return;
    }
    await fulfillJson({ error: { message: "Ruta simulada no configurada" } }, 404);
  });

  return {
    calls,
    get requests() { return requests; },
    get networkHits() { return networkHits; },
    setAnswer(value) { answer = value; },
    failNext(count, status = 429) { failuresLeft = count; failureStatus = status; },
    setTextDelay(ms) { textDelayMs = ms; },
    setTtsSegments(count) { ttsSegments = count; },
    setTtsDelay(ms) { ttsDelayMs = ms; },
  };
}

export function buildStudyPayload() {
  return [
    {
      type: "mcq",
      prompt: "¿Qué absorbe principalmente la clorofila?",
      options: ["Luz roja y azul", "Solo agua", "Solo oxígeno", "El nitrógeno"],
      answer: 0,
      explanation: "La clorofila absorbe principalmente luz roja y azul.",
      page: 1,
      topic: "clorofila",
      difficulty: "fácil",
    },
    {
      type: "truefalse",
      prompt: "La fotosíntesis ocurre en los cloroplastos de las células vegetales.",
      answer: true,
      explanation: "El texto sitúa el proceso en los cloroplastos.",
      page: 1,
      topic: "cloroplastos",
      difficulty: "fácil",
    },
    {
      type: "open",
      prompt: "¿Cuáles son las dos etapas de la fotosíntesis?",
      answer: "Las reacciones dependientes de la luz y el ciclo de Calvin.",
      explanation: "La página 2 presenta ambas etapas.",
      page: 2,
      topic: "etapas",
      difficulty: "media",
    },
    {
      type: "fill",
      prompt: "El oxígeno se libera como _____.",
      answer: "subproducto",
      alternatives: ["producto secundario"],
      explanation: "El oxígeno se libera como subproducto del proceso.",
      page: 1,
      topic: "oxígeno",
      difficulty: "fácil",
    },
    {
      type: "flashcard",
      prompt: "¿Dónde ocurre la fotosíntesis?",
      answer: "En los cloroplastos de las células vegetales.",
      explanation: "La clorofila está en los cloroplastos.",
      page: 1,
      topic: "cloroplastos",
      difficulty: "fácil",
    },
    // Duplicado exacto de la primera pregunta: debe omitirse.
    {
      type: "mcq",
      prompt: "¿Qué absorbe principalmente la clorofila?",
      options: ["Luz roja y azul", "Solo agua", "Solo oxígeno", "El nitrógeno"],
      answer: 0,
      explanation: "La clorofila absorbe principalmente luz roja y azul.",
      page: 1,
      topic: "clorofila",
      difficulty: "fácil",
    },
  ];
}

export function buildPodcastTurns() {
  return [
    { speaker: "Ana", text: "Hoy hablamos de la fotosíntesis, el proceso que convierte la luz solar en energía química." },
    { speaker: "Luis", text: "Me gustaría empezar por la clorofila, que absorbe sobre todo la luz roja y azul." },
    { speaker: "Ana", text: "Después veremos las dos etapas: las reacciones dependientes de la luz y el ciclo de Calvin." },
    { speaker: "Luis", text: "Y recordemos que el oxígeno se libera como subproducto. Gracias por escucharnos." },
  ];
}
