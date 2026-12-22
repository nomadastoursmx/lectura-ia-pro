#!/usr/bin/env node
/** Comprobaciones estructurales rápidas, sin navegador ni red. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const ok = [];
function check(condition, message) {
  if (condition) ok.push(message);
  else failures.push(message);
}
function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), "utf8");
}

// La sintaxis se comprueba con `node --check` en el script npm "check" antes
// de llamar a este archivo. Evitamos spawnSync dentro de Node porque algunos
// entornos Windows confinados bloquean la creación de tuberías hijo.

const pkg = JSON.parse(read("package.json"));
check(pkg.version === "1.1.0", "Versión de package.json = 1.1.0");
const manifest = JSON.parse(read("manifest.webmanifest"));
check(manifest.id === "./" && manifest.scope === "./" && manifest.start_url === "./", "Manifest relativo para subdirectorios");
check(manifest.display === "standalone", "Manifest display standalone");
check(Array.isArray(manifest.icons) && manifest.icons.length >= 4, "Manifest incluye iconos normales y maskable");
for (const icon of manifest.icons || []) {
  const iconPath = path.join(ROOT, icon.src);
  if (!fs.existsSync(iconPath)) {
    failures.push("Icono ausente: " + icon.src);
    continue;
  }
  const png = fs.readFileSync(iconPath);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  check(icon.sizes === width + "x" + height, "Tamaño real de " + icon.src + " = " + icon.sizes);
}
check((manifest.icons || []).some((icon) => String(icon.purpose).includes("maskable")), "Hay al menos un icono maskable");

const index = read("index.html");
const sw = read("sw.js");
const ids = [...index.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
check(new Set(ids).size === ids.length, "No hay IDs duplicados en index.html (" + ids.length + " IDs)");
check(/<meta[^>]+Content-Security-Policy/i.test(index), "CSP presente en index.html");
check(/viewport-fit=cover/.test(index), "viewport-fit=cover para áreas seguras de iOS");
check(!/onclick\s*=|onchange\s*=|onerror\s*=/i.test(index), "Sin manejadores de eventos inline en HTML");
for (const match of index.matchAll(/(?:href|src)="\.\/([^"#]+)"/g)) {
  const target = match[1];
  if (target.startsWith("http")) continue;
  if (target.startsWith("vendor/") || target.startsWith("icons/") || /\.(css|js|webmanifest|png)$/.test(target)) {
    check(fs.existsSync(path.join(ROOT, target)), "Recurso referenciado existe: " + target);
  }
}
check(sw.includes("PRECACHE:START") && sw.includes('"./app.js"') && sw.includes('"./vendor/pdf.mjs"'), "Service Worker contiene precache del runtime");
check(/lectura-ai-pro-/.test(sw) && /CACHE_VERSION = "1\.1\.0"/.test(sw), "Service Worker usa caché versionada 1.1.0");
check(/SKIP_WAITING/.test(sw), "Service Worker permite actualización controlada");
check(!/lectura\.toJSON|localStorage\.setItem\([^\n]*(geminiKey|proxyToken|deepseekKey|customKey)/.test(read("app.js")), "Las claves no se escriben en localStorage");

const worker = read("worker/index.js");
check(/Access-Control-Allow-Origin/.test(worker) && /Authorization/.test(worker), "Worker restringe CORS y autentica bearer");
check(!/console\.log\([^\n]*(Authorization|ACCESS_TOKEN|GEMINI_KEY|DEEPSEEK_KEY)/.test(worker), "Worker no registra credenciales");

const secretPattern = /AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9_-]{24,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/;
const scanFiles = ["index.html", "app.js", "ai.js", "storage.js", "text.js", "pricing.js", "sw.js", "manifest.webmanifest", "worker/index.js", "worker/wrangler.toml"];
for (const relative of scanFiles) {
  check(!secretPattern.test(read(relative)), "Sin credenciales embebidas en " + relative);
}

if (failures.length) {
  console.error("FALLÓ la comprobación estructural:");
  for (const failure of failures) console.error(" - " + failure);
  process.exit(1);
}
console.log("OK · " + ok.length + " comprobaciones estructurales");
for (const line of ok) console.log("  ✓ " + line);
