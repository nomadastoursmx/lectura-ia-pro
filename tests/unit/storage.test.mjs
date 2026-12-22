import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  STORES,
  clearStore,
  put,
  get,
  all,
  del,
  hash,
  blob64,
  dataURLToBlob,
  createBackup,
  parseBackup,
  planImport,
  applyImport,
  restore,
  clearCachePrefix,
  migrateDocRecord,
  migrateStudyRecord,
} from "../../storage.js";

const encoder = new TextEncoder();
const fakePdf = encoder.encode("%PDF-1.4\n% archivo de prueba sintetico\n%%EOF\n");
const docId = await hash(fakePdf);

function makeDoc(overrides = {}) {
  return migrateDocRecord({
    id: docId,
    name: "Documento de respaldo",
    blob: new Blob([fakePdf], { type: "application/pdf" }),
    pages: ["Texto de prueba"],
    page: 2,
    pageCount: 3,
    updated: 200,
    created: 100,
    ...overrides,
  });
}

function v2(data, preferences = {}) {
  return {
    app: "lectura-ai-pro",
    format: "lectura-ai-pro-backup",
    version: 2,
    exportedAt: "2026-12-21T12:00:00.000Z",
    preferences,
    data,
  };
}

beforeEach(async () => {
  for (const name of STORES) await clearStore(name);
});

test("CRUD, SHA-256 y conversión de Blob/base64", async () => {
  const id = await hash(fakePdf);
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.equal(await hash(new Blob([fakePdf])), id);
  const doc = makeDoc({ id });
  await put("docs", doc);
  assert.equal((await get("docs", id)).name, "Documento de respaldo");
  assert.equal((await all("docs")).length, 1);
  const encoded = await blob64(doc.blob);
  assert.match(encoded, /^data:application\/pdf;base64,/);
  const decoded = dataURLToBlob(encoded);
  assert.deepEqual(new Uint8Array(await decoded.arrayBuffer()), fakePdf);
  await del("docs", id);
  assert.equal(await get("docs", id), undefined);
  assert.throws(() => dataURLToBlob("javascript:alert(1)"), /base64/);
});

test("respaldo v2 excluye secretos/permisos, conserva blobs y restaura varios almacenes", async () => {
  await put("docs", makeDoc());
  await put("study", {
    id: docId,
    docId,
    title: "Estudio",
    items: [{ id: "q1", type: "open", prompt: "Pregunta", answer: "Respuesta", page: 1 }],
    srs: {},
    stats: { attempts: 0, correct: 0, streak: 0, bestStreak: 0 },
    sessions: [],
    created: 100,
    updated: 200,
    config: {},
  });
  await put("chats", { id: "chat-1", title: "Historial", docIds: [docId], messages: [{ role: "user", text: "Hola" }], created: 1, updated: 2 });
  await put("activity", { id: "act-1", kind: "import", text: "Importaste un PDF", ts: 123 });
  await put("usage", { id: "usage-1", date: "2026-12-21", provider: "gemini", model: "gemini-3.8-flash", kind: "text", status: "ok", ts: 123, network: true, cached: false });
  await put("cache", { id: "text:abc", text: "caché de texto" });
  await put("cache", { id: "tts:abc", blob: new Blob([new Uint8Array([82, 73, 70, 70])], { type: "audio/wav" }) });

  const blob = await createBackup({
    includeCache: false,
    preferences: {
      ui: { theme: "dark" },
      ai: { provider: "gemini", dailyLimit: 22, geminiKey: "NO-EXPORTAR", proxyToken: "NO-EXPORTAR", allowPaid: true, freeProject: true },
    },
  });
  const text = await blob.text();
  assert.equal(text.includes("NO-EXPORTAR"), false);
  assert.equal(text.includes('"allowPaid"'), false);
  assert.equal(text.includes('"freeProject"'), false);
  const raw = JSON.parse(text);
  assert.equal(raw.version, 2);
  assert.equal(raw.data.cache, undefined, "la caché es opcional");
  assert.equal(raw.preferences.ai.dailyLimit, 22);
  assert.equal(raw.preferences.ai.geminiKey, undefined);
  assert.match(raw.data.docs[0].blob, /^data:application\/pdf;base64,/);

  const withCache = await parseBackup(await createBackup({ includeCache: true, preferences: {} }));
  assert.equal(withCache.data.cache.length, 2);
  assert.equal(withCache.data.cache.some((row) => row.blob instanceof Blob && row.blob.type === "audio/wav"), true);
  const prepared = await parseBackup(text);
  const plan = await planImport(prepared);
  assert.equal(plan.identical, 5);
  assert.equal(plan.conflicts, 0);
  for (const name of ["docs", "study", "chats", "activity", "usage", "cache"]) await clearStore(name);
  const summary = await applyImport(prepared, { mode: "skip" });
  assert.equal(summary.added, 5);
  const restoredDoc = await get("docs", docId);
  assert.equal(restoredDoc.name, "Documento de respaldo");
  assert.deepEqual(new Uint8Array(await restoredDoc.blob.arrayBuffer()), fakePdf);
  assert.equal((await get("study", docId)).items[0].prompt, "Pregunta");
  assert.equal((await all("chats")).length, 1);
  assert.equal((await all("activity")).length, 1);
  assert.equal((await usageCount()), 1);
  assert.equal((await all("cache")).length, 0);
  assert.equal(prepared.preferences.ai.dailyLimit, 22);

});

async function usageCount() {
  return (await all("usage")).length;
}

test("detecta conflictos y respeta los modos skip, overwrite y newest", async () => {
  await put("docs", makeDoc({ name: "Documento de respaldo", updated: 200 }));
  const backup = await parseBackup(await createBackup({ preferences: {} }));
  // El respaldo contiene el documento original (updated 200); creamos uno actual distinto más antiguo.
  await put("docs", makeDoc({ name: "Versión actual", updated: 50 }));
  const plan = await planImport(backup);
  assert.equal(plan.conflicts, 1);
  assert.equal(plan.new, 0);
  let summary = await applyImport(backup, { mode: "skip" });
  assert.equal(summary.kept, 1);
  assert.equal((await get("docs", docId)).name, "Versión actual");
  summary = await applyImport(backup, { mode: "overwrite" });
  assert.equal(summary.updated, 1);
  assert.equal((await get("docs", docId)).name, "Documento de respaldo");

  await put("docs", makeDoc({ name: "Versión actual", updated: 50 }));
  summary = await applyImport(backup, { mode: "newest" });
  assert.equal(summary.updated, 1, "el respaldo tiene updated 200 > 50");
  assert.equal((await get("docs", docId)).name, "Documento de respaldo");

  await put("docs", makeDoc({ name: "Más reciente local", updated: 500 }));
  summary = await applyImport(backup, { mode: "newest" });
  assert.equal(summary.kept, 1);
  assert.equal((await get("docs", docId)).name, "Más reciente local");
  await assert.rejects(applyImport(backup, { mode: "inventado" }), /Modo de conflicto inválido/);
});

test("validación estricta antes de escribir: un respaldo inválido no modifica los datos", async () => {
  await put("docs", makeDoc({ name: "Dato seguro" }));
  const badId = v2({ docs: [{ id: "no-es-sha256", name: "malo", blob: "data:application/pdf;base64,AAAA", pages: ["x"] }] });
  await assert.rejects(restore(JSON.stringify(badId)), /Identificador de archivo inválido/);
  assert.equal((await get("docs", docId)).name, "Dato seguro");
  const badBlob = v2({ docs: [{ id: docId, name: "malo", blob: "data:text/plain,no-base64", pages: ["x"] }] });
  await assert.rejects(restore(JSON.stringify(badBlob)), /base64|inválido/);
  assert.equal((await all("docs")).length, 1);
  assert.equal((await get("docs", docId)).name, "Dato seguro");
  await assert.rejects(parseBackup('{"version":99}'), /no compatible/);
  await assert.rejects(parseBackup('{"version":1,"docs":[]}'), /incompleto/);
  await assert.rejects(parseBackup("{no es json"), SyntaxError);
  await assert.rejects(parseBackup(JSON.stringify({ version: 2, data: { docs: "no-array" } })), /no compatible|inválido/);
  assert.equal((await all("docs")).length, 1);
});

test("respaldo v1 se migra a documentos y estudios v2 durante la importación", async () => {
  const id = await hash("documento legado");
  const legacyDoc = {
    id,
    name: "Antiguo",
    blob: "data:application/pdf;base64," + Buffer.from(fakePdf).toString("base64"),
    pages: ["texto antiguo"],
    page: 1,
    updated: 50,
  };
  const legacyStudy = {
    id,
    type: "quiz",
    items: [{ question: "¿Dos más dos?", options: ["3", "4", "5", "6"], answer: 1, explanation: "Aritmética", page: 1 }],
    answers: { 0: 1 },
    model: "antiguo",
  };
  const v1 = { version: 1, docs: [legacyDoc], audio: [], cache: [], study: [legacyStudy] };
  const prepared = await parseBackup(JSON.stringify(v1));
  assert.equal(prepared.version, 1);
  assert.equal(prepared.legacy, true);
  const plan = await planImport(prepared);
  assert.equal(plan.new, 2);
  const summary = await applyImport(prepared, { mode: "skip" });
  assert.equal(summary.added, 2);
  const doc = await get("docs", id);
  assert.deepEqual(doc.rawPages, ["texto antiguo"]);
  assert.deepEqual(doc.ocr, {});
  assert.equal(doc.cleaned, true);
  assert.deepEqual(doc.bookmarks, []);
  const study = await get("study", id);
  assert.equal(study.docId, id);
  assert.equal(study.items[0].type, "mcq");
  assert.equal(study.items[0].prompt, "¿Dos más dos?");
  assert.equal(study.items[0].answer, 1);
  assert.equal(study.items[0].page, 1);
  assert.deepEqual(study.legacyAnswers, { 0: 1 });
  assert.equal(migrateStudyRecord(legacyStudy).items[0].type, "mcq");
  assert.equal(migrateDocRecord({ id, pages: ["x"] }).rawPages[0], "x");
});

test("clearCachePrefix elimina sólo el tipo de caché solicitado", async () => {
  await put("cache", { id: "text:1", text: "uno" });
  await put("cache", { id: "text:2", text: "dos" });
  await put("cache", { id: "tts:1", blob: new Blob(["RIFF"]) });
  assert.equal(await clearCachePrefix("text:"), 2);
  assert.deepEqual((await all("cache")).map((row) => row.id), ["tts:1"]);
  assert.equal(await clearCachePrefix("inexistente:"), 0);
});
