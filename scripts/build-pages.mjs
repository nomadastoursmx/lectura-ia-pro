#!/usr/bin/env node
/**
 * Construye el artefacto estático para GitHub Pages y actualiza la lista de
 * precache del Service Worker. No require bundler: el frontend es ESM nativo.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(ROOT, "_site");
const ROOT_RUNTIME = [
  "index.html",
  "style.css",
  "app.js",
  "ai.js",
  "storage.js",
  "text.js",
  "pricing.js",
  "manifest.webmanifest",
  "sw.js",
  ".nojekyll",
];
const PRECACHE_FIRST = ["./", "./index.html"];
const PRECACHE_TAIL = [
  "style.css",
  "app.js",
  "ai.js",
  "storage.js",
  "text.js",
  "pricing.js",
  "manifest.webmanifest",
  "sw.js",
];

function walk(relativeDirectory) {
  const directory = path.join(ROOT, relativeDirectory);
  if (!fs.existsSync(directory)) return [];
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = path.posix.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) files.push(...walk(relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

for (const name of ROOT_RUNTIME) {
  if (!fs.existsSync(path.join(ROOT, name))) throw new Error("Falta un archivo de runtime: " + name);
}

const precache = [
  ...PRECACHE_FIRST,
  ...PRECACHE_TAIL.map((name) => "./" + name),
  ...walk("vendor").map((name) => "./" + name),
  ...walk("icons").map((name) => "./" + name),
];
const uniquePrecache = [...new Set(precache)];
const swPath = path.join(ROOT, "sw.js");
const swSource = fs.readFileSync(swPath, "utf8");
const markerPattern = /\/\/ PRECACHE:START[\s\S]*?\/\/ PRECACHE:END/;
if (!markerPattern.test(swSource)) throw new Error("sw.js no contiene los marcadores PRECACHE:START/END.");
const formatted = uniquePrecache.map((entry) => "  " + JSON.stringify(entry) + ",").join("\n");
const swUpdated = swSource.replace(markerPattern, "// PRECACHE:START\n" + formatted + "\n  // PRECACHE:END");
fs.writeFileSync(swPath, swUpdated, "utf8");

const resolvedSite = path.resolve(SITE);
if (path.dirname(resolvedSite) !== ROOT || path.basename(resolvedSite) !== "_site") {
  throw new Error("Ruta de salida inesperada: " + resolvedSite);
}
fs.rmSync(resolvedSite, { recursive: true, force: true });
fs.mkdirSync(resolvedSite, { recursive: true });

const runtimeFiles = [...ROOT_RUNTIME, ...walk("vendor"), ...walk("icons")];
for (const relative of runtimeFiles) {
  const source = path.join(ROOT, relative);
  const target = path.join(SITE, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

console.log("GitHub Pages listo en _site/");
console.log(runtimeFiles.length + " archivos runtime · " + uniquePrecache.length + " entradas de precache");
console.log("Versión de caché: " + (/CACHE_VERSION = "([^"]+)"/.exec(swUpdated)?.[1] || "desconocida"));
