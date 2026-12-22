/**
 * Persistencia local de Lectura AI Pro.
 * IndexedDB v2 conserva las tiendas de v1 y añade chats, consumo e historial.
 * Las migraciones son aditivas: nunca se borran documentos del usuario.
 */
export const DB_NAME = "lectura-ai-pro";
export const DB_VERSION = 2;
export const STORES = [
  "docs",
  "audio",
  "cache",
  "study",
  "chats",
  "activity",
  "usage",
  "meta",
];

let database;

function openDatabase() {
  if (database) return database;
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Este navegador no ofrece IndexedDB."));
  }
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const tx = request.transaction;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: "id" });
        }
      }
      const addIndex = (name, keyPath) => {
        const store = tx.objectStore(name);
        if (!store.indexNames.contains(keyPath)) {
          store.createIndex(keyPath, keyPath, { unique: false });
        }
      };
      if (db.objectStoreNames.contains("audio")) addIndex("audio", "docId");
      if (db.objectStoreNames.contains("activity")) addIndex("activity", "ts");
      if (db.objectStoreNames.contains("usage")) addIndex("usage", "date");

      // v1 → v2: normaliza documentos y materiales sin quitar campos útiles.
      if (event.oldVersion > 0 && event.oldVersion < 2) {
        const docs = tx.objectStore("docs");
        const docRequest = docs.openCursor();
        docRequest.onsuccess = () => {
          const cursor = docRequest.result;
          if (!cursor) return;
          cursor.update(migrateDocRecord(cursor.value));
          cursor.continue();
        };
        const studyRequest = tx.objectStore("study").openCursor();
        studyRequest.onsuccess = () => {
          const cursor = studyRequest.result;
          if (!cursor) return;
          cursor.update(migrateStudyRecord(cursor.value));
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      database = undefined;
      reject(request.error || new Error("No se pudo abrir la base local."));
    };
    request.onblocked = () => {
      // Otra pestaña mantiene abierta una versión anterior. No forzamos su cierre.
      console.warn("La actualización de la base local espera a otra pestaña.");
    };
  });
  return database;
}

function assertStore(name) {
  if (!STORES.includes(name)) throw new Error("Almacén local no válido: " + name);
}

export async function store(name, method, ...args) {
  assertStore(name);
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(
        name,
        ["put", "delete", "clear"].includes(method) ? "readwrite" : "readonly",
      );
    } catch (error) {
      reject(error);
      return;
    }
    const request = tx.objectStore(name)[method](...args);
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error || request.error);
    tx.onabort = () => reject(tx.error || new Error("Operación local cancelada."));
  });
}

/**
 * Algunos motores WebKit/Playwright fallan al estructurar Blob/File dentro de
 * IndexedDB ("Error preparing Blob/File data..."). Guardamos el binario como
 * ArrayBuffer + MIME y lo reconstruimos como Blob al leer. Es transparente
 * para la app, los respaldos y los registros v1 que ya contengan un Blob.
 */
async function encodeForStorage(record) {
  if (!record || typeof record !== "object" || !(record.blob instanceof Blob)) return record;
  const buffer = await record.blob.arrayBuffer();
  const copy = { ...record };
  delete copy.blob;
  copy._blobData = buffer;
  copy._blobType = record.blob.type || "application/octet-stream";
  return copy;
}

function decodeFromStorage(record) {
  if (!record || typeof record !== "object") return record;
  if (record.blob instanceof Blob) return record;
  if (record._blobData instanceof ArrayBuffer || ArrayBuffer.isView(record._blobData)) {
    const { _blobData, _blobType, ...rest } = record;
    return { ...rest, blob: new Blob([_blobData], { type: _blobType || "application/octet-stream" }) };
  }
  return record;
}

export const get = async (name, id) => decodeFromStorage(await store(name, "get", id));
export const all = async (name) => (await store(name, "getAll")).map(decodeFromStorage);
export const put = async (name, value) => store(name, "put", await encodeForStorage(value));
export const del = (name, id) => store(name, "delete", id);
export const clearStore = (name) => store(name, "clear");

export async function bulkPut(name, values, mode = "readwrite") {
  assertStore(name);
  if (!values.length) return;
  const encoded = await Promise.all(values.map(encodeForStorage));
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const objectStore = tx.objectStore(name);
    for (const value of encoded) objectStore.put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Escritura local cancelada."));
  });
}

export async function hash(value) {
  let bytes = value;
  if (typeof value === "string") bytes = new TextEncoder().encode(value);
  else if (value instanceof Blob) bytes = await value.arrayBuffer();
  else if (ArrayBuffer.isView(value)) {
    bytes = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

export async function blob64(blob) {
  if (typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("No se pudo leer el archivo."));
      reader.readAsDataURL(blob);
    });
  }
  // Fallback para pruebas en Node y entornos sin FileReader.
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return "data:" + (blob.type || "application/octet-stream") + ";base64," + btoa(binary);
}

export function dataURLToBlob(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > 350 * 1024 * 1024) {
    throw new Error("Archivo del respaldo inválido o demasiado grande.");
  }
  const match = /^data:([^;,]+)?(;base64)?,/.exec(dataUrl);
  if (!match || !match[2]) throw new Error("Archivo del respaldo no está en base64.");
  const binary = atob(dataUrl.slice(match[0].length));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] || "application/octet-stream" });
}

/* ----------------------------- Migraciones ----------------------------- */

export function migrateDocRecord(doc) {
  const pages = Array.isArray(doc.pages) ? doc.pages.map(String) : [];
  const rawPages =
    Array.isArray(doc.rawPages) && doc.rawPages.length === pages.length
      ? doc.rawPages.map(String)
      : Array.isArray(doc.rawPages)
        ? doc.rawPages.map(String)
        : pages.slice();
  return {
    ...doc,
    pages,
    rawPages,
    ocr: doc.ocr && typeof doc.ocr === "object" ? doc.ocr : {},
    pageCount: Number(doc.pageCount) || pages.length,
    page: Math.max(1, Number(doc.page) || 1),
    cleaned: doc.cleaned !== false,
    bookmarks: Array.isArray(doc.bookmarks) ? doc.bookmarks : [],
    favorite: Boolean(doc.favorite),
    folder: typeof doc.folder === "string" ? doc.folder : "",
    category: typeof doc.category === "string" ? doc.category : "",
    tags: Array.isArray(doc.tags) ? doc.tags.map(String) : [],
    cover: typeof doc.cover === "string" ? doc.cover : "",
    created: Number(doc.created) || Number(doc.updated) || Date.now(),
    updated: Number(doc.updated) || Date.now(),
    lastOpened: Number(doc.lastOpened) || 0,
  };
}

export function migrateStudyRecord(record) {
  if (Array.isArray(record.items) && record.srs && typeof record.stats === "object") {
    return {
      id: record.id,
      docId: record.docId || record.id,
      title: record.title || "",
      items: record.items,
      srs: record.srs && typeof record.srs === "object" ? record.srs : {},
      stats:
        record.stats && typeof record.stats === "object"
          ? record.stats
          : { attempts: 0, correct: 0, streak: 0, bestStreak: 0 },
      sessions: Array.isArray(record.sessions) ? record.sessions : [],
      created: Number(record.created) || Number(record.updated) || Date.now(),
      updated: Number(record.updated) || Date.now(),
      config: record.config || {},
    };
  }
  // Formato v1: un único examen o baraja de tarjetas por documento.
  const isQuiz = record.type === "quiz";
  const items = (Array.isArray(record.items) ? record.items : []).map((item, index) => {
    const base = {
      id: (isQuiz ? "mcq:" : "card:") + index + ":" + String(item.question || item.front || "").slice(0, 80),
      type: isQuiz ? "mcq" : "flashcard",
      prompt: String(isQuiz ? item.question : item.front),
      explanation: String(item.explanation || ""),
      page: Number.isInteger(item.page) ? item.page : undefined,
      difficulty: "media",
      topic: "",
    };
    if (isQuiz) {
      return { ...base, options: (item.options || []).map(String), answer: Number(item.answer) };
    }
    return { ...base, answer: String(item.back || "") };
  });
  return {
    id: record.id,
    docId: record.id,
    title: "Material migrado de v1.0.0",
    items,
    srs: {},
    stats: { attempts: 0, correct: 0, streak: 0, bestStreak: 0 },
    sessions: [],
    legacyAnswers: record.answers || {},
    created: Date.now(),
    updated: Number(record.updated) || Date.now(),
    config: { migratedFrom: 1 },
  };
}

/* ----------------------------- Respaldos ----------------------------- */

const BACKUP_FORMAT = "lectura-ai-pro-backup";
const BACKUP_STORES = ["docs", "audio", "study", "chats", "activity", "usage", "cache"];

function serializable(value, seen = new WeakSet()) {
  if (value instanceof Blob) return { $blob: true, size: value.size, type: value.type };
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) throw new Error("El respaldo contiene una referencia circular.");
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => serializable(item, seen));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    out[key] = serializable(item, seen);
  }
  return out;
}

function recordFingerprint(record) {
  return JSON.stringify(serializable(record));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanPreferences(value, depth = 0) {
  if (depth > 4) throw new Error("Preferencias del respaldo demasiado anidadas.");
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
    if (typeof value === "number" && !Number.isFinite(value)) return null;
    return typeof value === "string" ? value.slice(0, 5000) : value;
  }
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => cleanPreferences(v, depth + 1));
  if (!isPlainObject(value)) return null;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) continue;
    if (/key|token|secret|authorization|allowpaid|freeproject/i.test(key)) continue;
    out[key] = cleanPreferences(item, depth + 1);
  }
  return out;
}

async function serializeStore(name) {
  const records = await all(name);
  const out = [];
  for (const record of records) {
    if (name === "cache" && !record.blob && typeof record.text !== "string") continue;
    const copy = {};
    for (const [key, value] of Object.entries(record)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      copy[key] = value instanceof Blob ? await blob64(value) : value;
    }
    out.push(copy);
  }
  return out;
}

/**
 * Crea un respaldo JSON v2. No incluye secretos, permisos de pago ni ajustes
 * sensibles; el llamador sólo pasa preferencias ya filtradas.
 */
export async function createBackup({ includeCache = false, preferences = {} } = {}) {
  const data = {};
  for (const name of BACKUP_STORES) {
    if (name === "cache" && !includeCache) continue;
    data[name] = await serializeStore(name);
  }
  const envelope = {
    app: "lectura-ai-pro",
    format: BACKUP_FORMAT,
    version: 2,
    exportedAt: new Date().toISOString(),
    preferences: cleanPreferences(preferences),
    data,
  };
  return new Blob([JSON.stringify(envelope)], { type: "application/json" });
}

// Alias de compatibilidad con v1.0.0.
export const backup = createBackup;

function validateRecord(storeName, record) {
  if (!isPlainObject(record)) throw new Error("Registro inválido en " + storeName + ".");
  if (typeof record.id !== "string" || !record.id || record.id.length > 300) {
    throw new Error("Identificador inválido en " + storeName + ".");
  }
  const idPattern = storeName === "docs" || storeName === "audio" ? /^[a-f0-9]{64}$/ : null;
  if (idPattern && !idPattern.test(record.id)) {
    throw new Error("Identificador de archivo inválido en " + storeName + ".");
  }
  if (storeName === "docs") {
    if (!(record.blob instanceof Blob) || !record.blob.size) {
      throw new Error("El respaldo contiene un PDF sin archivo.");
    }
    if (record.blob.size > 150 * 1024 * 1024) throw new Error("PDF demasiado grande en el respaldo.");
    if (!Array.isArray(record.pages) || record.pages.length > 10000) {
      throw new Error("El respaldo contiene un PDF con páginas inválidas.");
    }
    if (typeof record.name !== "string" || record.name.length > 500) {
      throw new Error("Nombre de PDF inválido en el respaldo.");
    }
  }
  if (storeName === "audio") {
    if (!(record.blob instanceof Blob) || !record.blob.size || record.blob.size > 350 * 1024 * 1024) {
      throw new Error("El respaldo contiene un audio inválido o demasiado grande.");
    }
    if (typeof record.name !== "string" || record.name.length > 500) {
      throw new Error("Nombre de audio inválido en el respaldo.");
    }
  }
  if (storeName === "study" && !Array.isArray(record.items)) {
    throw new Error("Material de estudio inválido en el respaldo.");
  }
  if (storeName === "chats" && !Array.isArray(record.messages)) {
    throw new Error("Conversación inválida en el respaldo.");
  }
  if (storeName === "usage" && (typeof record.date !== "string" || typeof record.status !== "string")) {
    throw new Error("Registro de consumo inválido en el respaldo.");
  }
}

async function decodeRecord(storeName, raw) {
  if (!isPlainObject(raw)) throw new Error("Registro inválido en " + storeName + ".");
  const record = {};
  for (const [key, value] of Object.entries(raw)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) continue;
    record[key] = value;
  }
  if (typeof record.blob === "string") {
    if (!record.blob.startsWith("data:")) throw new Error("Archivo del respaldo inválido.");
    record.blob = dataURLToBlob(record.blob);
  }
  validateRecord(storeName, record);
  if (storeName === "docs") return migrateDocRecord(record);
  if (storeName === "study") return migrateStudyRecord(record);
  return record;
}

export async function parseBackup(source) {
  let raw;
  if (typeof source === "string") raw = JSON.parse(source);
  else if (source instanceof Blob) raw = JSON.parse(await source.text());
  else raw = source;
  if (!isPlainObject(raw)) throw new Error("El respaldo no es un objeto JSON válido.");

  let version;
  let legacy = false;
  let data;
  if (raw.format === BACKUP_FORMAT && raw.version === 2 && isPlainObject(raw.data)) {
    version = 2;
    data = raw.data;
  } else if (raw.version === 1) {
    version = 1;
    legacy = true;
    data = raw;
  } else {
    throw new Error("Formato o versión de respaldo no compatible.");
  }

  const prepared = {
    version,
    legacy,
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : "",
    preferences: version === 2 ? cleanPreferences(raw.preferences || {}) : {},
    data: {},
  };
  const legacyRequired = new Set(["docs", "audio", "cache", "study"]);
  for (const name of BACKUP_STORES) {
    if (!(name in data)) {
      if (legacy && legacyRequired.has(name)) throw new Error("Respaldo v1 incompleto: falta " + name + ".");
      continue;
    }
    if (!Array.isArray(data[name])) throw new Error("Sección inválida en el respaldo: " + name + ".");
    if (data[name].length > 20000) throw new Error("El respaldo excede el máximo de registros.");
    const list = [];
    for (const item of data[name]) list.push(await decodeRecord(name, item));
    prepared.data[name] = list;
  }
  return prepared;
}

export async function planImport(prepared) {
  const plan = {
    byStore: {},
    new: 0,
    conflicts: 0,
    identical: 0,
    preferences: prepared.preferences || {},
    exportedAt: prepared.exportedAt || "",
    version: prepared.version,
  };
  for (const [name, incoming] of Object.entries(prepared.data)) {
    const existing = await all(name);
    const map = new Map(existing.map((item) => [item.id, item]));
    let fresh = 0;
    let conflicts = 0;
    let identical = 0;
    for (const item of incoming) {
      const current = map.get(item.id);
      if (!current) fresh++;
      else if (recordFingerprint(current) === recordFingerprint(item)) identical++;
      else conflicts++;
    }
    plan.byStore[name] = { new: fresh, conflicts, identical };
    plan.new += fresh;
    plan.conflicts += conflicts;
    plan.identical += identical;
  }
  return plan;
}

function revision(record) {
  return Number(record.updated || record.created || record.ts || 0) || 0;
}

/**
 * Aplica un respaldo ya validado en una única transacción.
 * mode: "skip" conserva lo existente; "overwrite" usa lo entrante;
 * "newest" elige la revisión más reciente y conserva lo existente en empate.
 */
export async function applyImport(prepared, { mode = "skip" } = {}) {
  if (!["skip", "overwrite", "newest"].includes(mode)) throw new Error("Modo de conflicto inválido.");
  const db = await openDatabase();
  const summary = { added: 0, updated: 0, kept: 0, identical: 0, byStore: {} };
  const names = Object.keys(prepared.data);
  if (!names.length) return summary;
  const encodedData = {};
  for (const name of names) {
    encodedData[name] = await Promise.all(prepared.data[name].map(encodeForStorage));
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, "readwrite");
    let pending = 0;
    let failed = false;
    tx.oncomplete = () => resolve(summary);
    tx.onerror = () => {
      failed = true;
      reject(tx.error || new Error("No se pudo importar el respaldo."));
    };
    tx.onabort = () => reject(tx.error || new Error("Importación cancelada; no se aplicaron cambios."));

    for (const name of names) {
      const incoming = prepared.data[name];
      const encoded = encodedData[name];
      const stats = { added: 0, updated: 0, kept: 0, identical: 0 };
      summary.byStore[name] = stats;
      const store = tx.objectStore(name);
      for (let index = 0; index < incoming.length; index++) {
        const item = incoming[index];
        const persisted = encoded[index];
        pending++;
        const request = store.get(item.id);
        request.onerror = () => {
          failed = true;
          try {
            tx.abort();
          } catch {}
        };
        request.onsuccess = () => {
          if (failed) return;
          const current = decodeFromStorage(request.result);
          if (!current) {
            store.put(persisted);
            stats.added++;
            summary.added++;
          } else if (recordFingerprint(current) === recordFingerprint(item)) {
            stats.identical++;
            summary.identical++;
          } else if (mode === "overwrite" || (mode === "newest" && revision(item) > revision(current))) {
            store.put(persisted);
            stats.updated++;
            summary.updated++;
          } else {
            stats.kept++;
            summary.kept++;
          }
          pending--;
        };
      }
    }
  });
}

export async function restore(source, options = {}) {
  const prepared = await parseBackup(source);
  return applyImport(prepared, options);
}

/** Borra sólo la caché cuyo id empieza por el prefijo indicado. */
export async function clearCachePrefix(prefix) {
  const keys = (await all("cache"))
    .filter((item) => typeof item.id === "string" && item.id.startsWith(prefix))
    .map((item) => item.id);
  if (!keys.length) return 0;
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("cache", "readwrite");
    for (const id of keys) tx.objectStore("cache").delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  return keys.length;
}

export async function storageStatus() {
  let estimate = { usage: 0, quota: 0 };
  let persisted = false;
  try {
    if (navigator.storage?.estimate) estimate = await navigator.storage.estimate();
    if (navigator.storage?.persisted) persisted = await navigator.storage.persisted();
  } catch {}
  return { usage: Number(estimate.usage) || 0, quota: Number(estimate.quota) || 0, persisted };
}
