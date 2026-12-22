#!/usr/bin/env node
/** Servidor estático de pruebas: sirve _site bajo /lectura-ai-pro/. */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(ROOT, "_site");
const PREFIX = "/lectura-ai-pro/";
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
const HOST = "127.0.0.1";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".pfb": "application/octet-stream",
  ".bcmap": "application/octet-stream",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

if (!fs.existsSync(path.join(SITE, "index.html"))) {
  console.error("Falta _site/index.html. Ejecuta primero: npm run build:pages");
  process.exit(1);
}

const server = http.createServer((request, response) => {
  try {
    const requestUrl = new URL(request.url, "http://" + HOST + ":" + PORT);
    if (requestUrl.pathname === "/") {
      response.writeHead(302, { Location: PREFIX });
      response.end();
      return;
    }
    if (requestUrl.pathname === "/lectura-ai-pro") {
      response.writeHead(302, { Location: PREFIX });
      response.end();
      return;
    }
    if (!requestUrl.pathname.startsWith(PREFIX)) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Sólo se sirve /lectura-ai-pro/");
      return;
    }
    let relative;
    try {
      relative = decodeURIComponent(requestUrl.pathname.slice(PREFIX.length));
    } catch {
      response.writeHead(400);
      response.end("Ruta inválida");
      return;
    }
    if (relative === "" || relative.endsWith("/")) relative += "index.html";
    const target = path.resolve(SITE, relative);
    const rootWithSeparator = SITE.endsWith(path.sep) ? SITE : SITE + path.sep;
    if (target !== SITE && !target.startsWith(rootWithSeparator)) {
      response.writeHead(403);
      response.end("Fuera del sitio");
      return;
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("No encontrado: " + relative);
      return;
    }
    const extension = path.extname(target).toLowerCase();
    const headers = {
      "Content-Type": MIME[extension] || "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Service-Worker-Allowed": PREFIX,
    };
    const size = fs.statSync(target).size;
    headers["Content-Length"] = String(size);
    response.writeHead(200, headers);
    if (request.method === "HEAD") response.end();
    else fs.createReadStream(target).pipe(response);
  } catch (error) {
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Error del servidor de pruebas: " + String(error?.message || error));
  }
});

server.listen(PORT, HOST, () => {
  console.log("Lectura AI Pro (build _site) en http://" + HOST + ":" + PORT + PREFIX);
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
