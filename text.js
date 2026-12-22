/**
 * Utilidades puras de texto: limpieza opcional, recuperación local, citas,
 * segmentación y validación. No accede a red ni a IndexedDB.
 */

const PAGE_NUMBER =
  /^(?:[-–—]\s*)?(?:p[áa]g(?:ina)?\.?\s*)?\d{1,4}(?:\s*(?:de|\/)\s*\d{1,4})?(?:\s*[-–—])?$/i;
const LIST_LINE = /^(?:[•●▪◦*\-–—]|\d{1,3}[.)]|[a-z][.)])\s+/i;
const HEADING_LINE =
  /^(?:cap[íi]tulo|chapter|secci[óo]n|parte|unidad|ap[ée]ndice|anexo|lecci[óo]n|tema)\b/i;
const LEADING_LETTER = /^\p{L}/u;

export const SPANISH_STOPWORDS = new Set(
  (
    "para como donde cuando desde entre sobre tambien también porque aunque sino solo sólo " +
    "este esta estos estas ese esa esos esas aquel aquella esto eso aquello tiene tienen " +
    "puede pueden hacer hace hacia hasta luego segun según sobre todo toda todos todas " +
    "otro otra otros otras mismo misma cuales cuál quien quién cuyo cuya mediante durante " +
    "contra ante bajo tras cada alguno alguna algunos algunas ninguno ninguna mucho mucha " +
    "muchos muchas poco poca pocos pocas mas más menos muy sin con por que qué como cómo " +
    "cual cuál ellos ellas nosotros nosotras usted ustedes como está están estan estar ser " +
    "son fue fueron era eran sido siendo hay haber había habia han hemos estará estara " +
    "the and for with that this from into your you are was were have has had not but"
  ).split(/\s+/),
);

export function stripDiacritics(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function normalizeKey(value) {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function normalizeForCleaning(value) {
  // No sustituimos dígitos por comodines: títulos como «Capítulo N» cambian
  // realmente entre páginas y no son encabezados repetidos.
  return stripDiacritics(String(value || ""))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Normaliza espacios, ligaduras, controles y signos de guion de extracción. */
export function normalizeRawText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00ad/g, "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\uFB00/g, "ff")
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(/\uFB03/g, "ffi")
    .replace(/\uFB04/g, "ffl")
    .replace(/\uFB05|\uFB06/g, "st")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ");
}

export function isPageNumberLine(line) {
  return PAGE_NUMBER.test(String(line || "").trim());
}

function edgeLines(page) {
  const lines = normalizeRawText(page)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return [...lines.slice(0, 2), ...lines.slice(-2)];
}

/**
 * Detecta encabezados/pies repetidos en los bordes de las páginas. No toca
 * líneas del cuerpo ni decide por sí sola que un texto sea basura.
 */
export function findRepeatedLines(rawPages, { threshold = 0.4 } = {}) {
  const pages = Array.isArray(rawPages) ? rawPages.map(String) : [];
  if (pages.length < 2) return [];
  const counts = new Map();
  for (const pageText of pages) {
    const seen = new Set();
    for (const line of edgeLines(pageText)) {
      if (line.length < 3 || line.length > 150) continue;
      const key = normalizeForCleaning(line);
      if (!key || key.length < 3 || isPageNumberLine(line) || seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const minimum = Math.max(2, Math.ceil(pages.length * threshold));
  return [...counts.entries()]
    .filter(([, count]) => count >= minimum)
    .map(([key]) => key);
}

function isHeading(line) {
  if (line.length > 90 || /[.!?…,;:]$/.test(line) || LIST_LINE.test(line)) return false;
  if (HEADING_LINE.test(line)) return true;
  const letters = line.match(/\p{L}/gu) || [];
  return letters.length >= 4 && letters.every((letter) => letter === letter.toUpperCase());
}

/**
 * Limpieza conservadora y reversible: los textos originales se conservan en
 * `rawPages` y esta función sólo se aplica al mostrarlos o indexarlos.
 */
export function cleanText(text, { repeated = [], removePageNumbers = true } = {}) {
  const repeatedSet = repeated instanceof Set ? repeated : new Set(repeated.map(normalizeForCleaning));
  const rawLines = normalizeRawText(text).split("\n");
  const lines = [];
  for (const rawLine of rawLines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) {
      lines.push("");
      continue;
    }
    if (removePageNumbers && isPageNumberLine(line)) continue;
    if (repeatedSet.has(normalizeForCleaning(line))) continue;
    lines.push(line);
  }

  const paragraphs = [];
  let current = "";
  const flush = () => {
    const value = current.replace(/\s+/g, " ").trim();
    if (value) paragraphs.push(value);
    current = "";
  };
  for (const line of lines) {
    if (!line) {
      flush();
      continue;
    }
    if (isHeading(line)) {
      flush();
      paragraphs.push(line);
      continue;
    }
    if (LIST_LINE.test(line)) {
      flush();
      current = line;
      continue;
    }
    if (!current) {
      current = line;
      continue;
    }
    if (/[-\u00ad¬]$/.test(current) && LEADING_LETTER.test(line)) {
      current = current.replace(/[-\u00ad¬]\s*$/, "") + line;
    } else {
      current += " " + line;
    }
  }
  flush();
  return paragraphs.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function pageCountOf(doc) {
  return Math.max(
    Number(doc?.pageCount) || 0,
    Array.isArray(doc?.pages) ? doc.pages.length : 0,
    Array.isArray(doc?.rawPages) ? doc.rawPages.length : 0,
  );
}

/** Texto OCR si existe; si no, el texto extraído por PDF.js o el de respaldo v1. */
export function getPageRawText(doc, pageIndex) {
  const ocr = doc?.ocr?.[pageIndex];
  if (ocr && (typeof ocr.rawText === "string" || typeof ocr.text === "string") && ocr.valid !== false) {
    return String(ocr.rawText ?? ocr.text ?? "");
  }
  return String(doc?.rawPages?.[pageIndex] ?? doc?.pages?.[pageIndex] ?? "");
}

export function getPageText(doc, pageIndex, cleaned = doc?.cleaned !== false) {
  const raw = getPageRawText(doc, pageIndex);
  if (!raw) return "";
  if (!cleaned) return raw;
  return cleanText(raw, { repeated: doc?.repeatedLines || [] });
}

export function getDocumentPages(doc, { cleaned = doc?.cleaned !== false } = {}) {
  const count = pageCountOf(doc);
  return Array.from({ length: count }, (_, index) => getPageText(doc, index, cleaned));
}

export function countWords(text) {
  return (String(text || "").match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []).length;
}

/**
 * Divide por párrafos y límites de oración; garantiza trozos <= max (salvo un
 * único "token" sin espacios más largo, que se corta de forma segura).
 */
export function splitText(text, max = 3000) {
  if (!Number.isFinite(max) || max < 80) throw new Error("Tamaño de segmento inválido.");
  const normalized = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];
  const pieces = [];
  let rest = normalized;
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = -1;
    for (const pattern of [/\n\s*\n/g, /[.!?…](?:["»”’')\]]*)\s+/g, /\n\s*/g, /\s+/g]) {
      let match;
      while ((match = pattern.exec(window))) {
        const end = match.index + match[0].length;
        if (end <= max) cut = Math.max(cut, end);
      }
      if (cut >= Math.floor(max * 0.35)) break;
    }
    if (cut < Math.floor(max * 0.35)) cut = max;
    // No dejar una mitad de surrogate aislada.
    const code = rest.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut--;
    const piece = rest.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

export function tokenize(text) {
  return stripDiacritics(String(text || ""))
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.filter((word) => word.length >= 3 && !SPANISH_STOPWORDS.has(word)) || [];
}

function escapeAttribute(value) {
  return String(value || "").replace(/[&"<>]/g, (char) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[char]);
}

/** Evita que el contenido del PDF cierre nuestros delimitadores de contexto. */
export function escapeUntrustedForPrompt(text) {
  return String(text || "").replace(/<\s*\/?\s*(?:fuente|fuentes)\b[^>]*>/gi, (tag) =>
    tag.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  );
}

function contextEntry(label, source, page, text) {
  return (
    `<fuente id="${label}" documento="${escapeAttribute(source.docName)}" pagina="${page}">\n` +
    escapeUntrustedForPrompt(text) +
    "\n</fuente>"
  );
}

function contextFooter(entries, sourceList, totalChars) {
  if (!entries.length) throw new Error("No hay texto utilizable en los documentos seleccionados. Ejecuta OCR o desactiva la limpieza.");
  const included = new Map(sourceList.map((source) => [source.label, new Set()]));
  for (const entry of entries) included.get(entry.label)?.add(entry.page);
  const sources = sourceList.map((source) => ({
    ...source,
    includedPages: [...included.get(source.label)].sort((a, b) => a - b),
  }));
  return {
    text:
      "<fuentes>\n" +
      entries.map((entry) => contextEntry(entry.label, sourceList.find((s) => s.label === entry.label), entry.page, entry.text)).join("\n") +
      "\n</fuentes>",
    sources,
    includedPages: Object.fromEntries(sources.map((source) => [source.docId, source.includedPages])),
    stats: { chars: totalChars, entries: entries.length, truncated: Boolean(totalChars) },
  };
}

/**
 * Recuperación local para documentos extensos o comparación de varios PDF.
 * - Con pregunta: elige fragmentos por frecuencia de términos e IDF, con
 *   representación mínima de cada documento.
 * - Sin pregunta (resumen/guía): muestreo estratificado por documento.
 */
export function buildContext({ docs, query = "", budget = 48000, mode = "auto" } = {}) {
  if (!Array.isArray(docs) || !docs.length) throw new Error("Selecciona al menos un documento.");
  if (!Number.isFinite(budget) || budget < 2000) throw new Error("Presupuesto de contexto inválido.");
  const workingBudget = budget - 120 - docs.length * 110;
  const sourceList = docs.map((doc, index) => ({
    label: "D" + (index + 1),
    docId: doc.id,
    docName: doc.name || "Documento " + (index + 1),
    pageCount: pageCountOf(doc),
  }));

  const pages = [];
  const chunks = [];
  let totalChars = 0;
  docs.forEach((doc, docIndex) => {
    const source = sourceList[docIndex];
    const count = pageCountOf(doc);
    for (let i = 0; i < count; i++) {
      const text = getPageText(doc, i, true).trim();
      if (!text) continue;
      totalChars += text.length;
      pages.push({ label: source.label, docIndex, page: i + 1, text });
      for (const part of splitText(text, 1800)) {
        chunks.push({
          label: source.label,
          docIndex,
          page: i + 1,
          text: part,
          order: chunks.length,
          lower: stripDiacritics(part).toLowerCase(),
        });
      }
    }
  });
  if (!pages.length) {
    throw new Error("No hay texto utilizable en los documentos seleccionados. Ejecuta OCR o desactiva la limpieza.");
  }
  const entries = [];
  let used = 0;
  const addEntry = (entry, textOverride) => {
    const text = textOverride ?? entry.text;
    // Un fragmento individual mayor al presupuesto se recorta por oración.
    const available = workingBudget - used;
    if (available < 80) return false;
    let fitted = text;
    if (fitted.length > available) {
      fitted = splitText(fitted, available)[0] || fitted.slice(0, available);
      if (fitted.length > available) fitted = fitted.slice(0, available);
      if (!fitted.trim()) return false;
    }
    entries.push({ label: entry.label, page: entry.page, text: fitted, order: entry.docIndex * 1e7 + entry.page * 100 });
    used += fitted.length;
    return true;
  };

  const terms = [...new Set(tokenize(query))];
  if (totalChars <= workingBudget || (mode === "overview" && totalChars <= workingBudget)) {
    for (const page of pages) addEntry(page);
  } else if (mode === "overview" || !terms.length) {
    // Presupuesto proporcional por documento; luego muestreo uniforme de páginas.
    const perDoc = Math.floor(workingBudget / docs.length);
    docs.forEach((doc, docIndex) => {
      const own = pages.filter((p) => p.docIndex === docIndex);
      if (!own.length) return;
      const ownTotal = own.reduce((n, p) => n + p.text.length, 0);
      const target = Math.min(ownTotal, perDoc);
      let acc = 0;
      const slots = Math.max(1, Math.min(own.length, Math.ceil(target / 1100)));
      const picks = [own[0], own[own.length - 1]];
      for (let k = 0; k < slots; k++) {
        picks.push(own[Math.round((k * (own.length - 1)) / Math.max(1, slots - 1))]);
      }
      const seenPages = new Set();
      for (const page of picks) {
        if (seenPages.has(page.page)) continue;
        seenPages.add(page.page);
        if (acc >= target) break;
        const beforeLen = entries.length;
        addEntry(page);
        if (entries.length > beforeLen) acc += entries[entries.length - 1].text.length;
      }
    });
  } else {
    // IDF + frecuencia normalizada; título del documento y la página también puntúan.
    const df = new Map();
    for (const term of terms) {
      let count = 0;
      for (const chunk of chunks) if (chunk.lower.includes(term)) count++;
      df.set(term, Math.max(1, count));
    }
    for (const chunk of chunks) {
      const docName = stripDiacritics(sourceList[chunk.docIndex].docName).toLowerCase();
      let score = 0;
      for (const term of terms) {
        const occurrences = chunk.lower.split(term).length - 1;
        if (occurrences) score += (1 + Math.log(occurrences)) * (Math.log(1 + chunks.length / df.get(term)) + 1);
        if (docName.includes(term)) score += 0.5;
      }
      score += Math.min(0.4, chunk.text.length / 5000);
      chunk.score = score;
    }
    const ranked = [...chunks].sort((a, b) => b.score - a.score || a.order - b.order);
    const selected = [];
    const selectedOrders = new Set();
    // Garantiza al menos un fragmento relevante por documento cuando exista.
    for (let d = 0; d < docs.length; d++) {
      const best = ranked.find((c) => c.docIndex === d && c.score > 0);
      if (best && !selectedOrders.has(best.order)) {
        selected.push(best);
        selectedOrders.add(best.order);
      }
    }
    for (const chunk of ranked) {
      if (selectedOrders.has(chunk.order)) continue;
      if (chunk.score <= 0) break;
      selected.push(chunk);
      selectedOrders.add(chunk.order);
      if (selected.length > 200) break;
    }
    // Añade contexto vecino a los mejores fragmentos, sin expandir en cascada.
    for (const chunk of selected.slice(0, 12)) {
      for (const neighbor of [chunk.order - 1, chunk.order + 1]) {
        const candidate = chunks[neighbor];
        if (candidate && !selectedOrders.has(neighbor)) {
          selected.push(candidate);
          selectedOrders.add(neighbor);
          break;
        }
      }
    }
    for (const chunk of [...selected].sort((a, b) => b.score - a.score || a.order - b.order)) {
      if (used >= workingBudget - 80) break;
      addEntry(chunk);
    }
    // Rellena de forma estratificada si aún queda presupuesto.
    if (used < workingBudget * 0.7) {
      const rest = ranked.filter((c) => !selectedOrders.has(c.order));
      for (const chunk of rest) {
        if (used >= workingBudget - 80) break;
        addEntry(chunk);
      }
    }
  }

  entries.sort((a, b) => a.order - b.order);
  const result = contextFooter(entries, sourceList, used);
  result.stats.totalCharsAvailable = totalChars;
  result.stats.truncated = used < totalChars;
  result.stats.mode = mode;
  return result;
}

/* ------------------------------- JSON / citas ------------------------------- */

export function parseJsonLoose(text) {
  const source = String(text || "").trim();
  if (!source) throw new Error("La IA devolvió una respuesta vacía.");
  const unfenced = source.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(unfenced);
  } catch {}
  const starts = [...unfenced.matchAll(/[\[{]/g)].map((m) => m.index);
  for (const start of starts) {
    const open = unfenced[start];
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < unfenced.length; i++) {
      const char = unfenced[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === open) depth++;
      else if (char === close) {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(unfenced.slice(start, i + 1));
          } catch {}
          break;
        }
      }
    }
  }
  throw new Error("La IA no devolvió un JSON válido. Vuelve a intentarlo o reduce la cantidad solicitada.");
}

export function parseCitations(text, sources = []) {
  const list = Array.isArray(sources) ? sources : [];
  const byLabel = new Map(list.map((source) => [source.label, source]));
  const single = list.length === 1 ? list[0] : null;
  const pattern = /\[(?:(D\d+)\s*,\s*)?p[áa]g(?:ina)?\.?\s*(\d{1,5})\]/gi;
  const tokens = [];
  const citations = [];
  for (const match of String(text || "").matchAll(pattern)) {
    const label = match[1]?.toUpperCase() || single?.label || "";
    const page = Number(match[2]);
    const source = byLabel.get(label);
    const valid = Boolean(source && source.includedPages?.includes(page));
    const token = {
      raw: match[0],
      index: match.index,
      length: match[0].length,
      label,
      page,
      valid,
      docId: source?.docId || "",
      docName: source?.docName || "",
    };
    tokens.push(token);
    citations.push({ label, page, valid, docId: token.docId, docName: token.docName });
  }
  return {
    tokens,
    citations,
    validCount: tokens.filter((t) => t.valid).length,
    invalidCount: tokens.filter((t) => !t.valid).length,
  };
}

export const validateCitations = parseCitations;

/** Añade un aviso verificable a una respuesta que contenga citas no válidas. */
export function validateAnswerReferences(text, sources) {
  const parsed = parseCitations(text, sources);
  if (!parsed.invalidCount) return { ...parsed, note: "" };
  return {
    ...parsed,
    note:
      parsed.invalidCount === 1
        ? "1 referencia no se pudo verificar contra las páginas enviadas."
        : parsed.invalidCount + " referencias no se pudieron verificar contra las páginas enviadas.",
  };
}

/* ------------------------------ Páginas / varios ------------------------------ */

export function parsePageSpec(spec, totalPages) {
  const total = Number(totalPages);
  if (!Number.isInteger(total) || total < 1) throw new Error("El documento no tiene páginas válidas.");
  const value = String(spec || "").trim();
  if (!value) throw new Error("Escribe páginas o rangos, por ejemplo 1-3, 5, 8.");
  const result = new Set();
  for (const part of value.split(/[;,]/)) {
    const piece = part.trim();
    if (!piece) continue;
    const match = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(piece);
    if (!match) throw new Error("Rango de páginas inválido: «" + piece + "».");
    const from = Number(match[1]);
    const to = Number(match[2] || match[1]);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > total || from > to) {
      throw new Error("Las páginas deben estar entre 1 y " + total + " y el rango debe ser ascendente.");
    }
    for (let p = from; p <= to; p++) result.add(p);
  }
  if (!result.size) throw new Error("No se seleccionó ninguna página.");
  return [...result].sort((a, b) => a - b);
}

export function compressPageRanges(pages) {
  const list = [...new Set(pages.map(Number).filter(Number.isInteger))].sort((a, b) => a - b);
  const ranges = [];
  for (const page of list) {
    const last = ranges[ranges.length - 1];
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  return ranges.map(([a, b]) => (a === b ? String(a) : a + "–" + b)).join(", ");
}

export function pagesToSpec(pages) {
  const list = [...new Set(pages.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  const ranges = [];
  for (const page of list) {
    const last = ranges[ranges.length - 1];
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  return ranges.map(([a, b]) => (a === b ? String(a) : a + "-" + b)).join(", ");
}

/** Evita duplicados conservando la primera aparición. */
export function dedupeBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Hash FNV-1a estable para IDs de preguntas, no apto como seguridad. */
export function stableId(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

export function normalizeAnswer(text) {
  return normalizeKey(text)
    .replace(/\b(el|la|los|las|un|una|unos|unas|de|del|al|a|en|y|o|que)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function estimateAudioSeconds(chars, charsPerSecond = 14) {
  return Math.max(1, Math.ceil(Math.max(0, Number(chars) || 0) / charsPerSecond));
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") : m + ":" + String(s).padStart(2, "0");
}

export function shortPreview(text, max = 90) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, Math.max(1, max - 1)).trimEnd() + "…" : flat;
}
