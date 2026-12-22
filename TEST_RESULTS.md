# Resultados de pruebas · Lectura AI Pro v1.1.0

**Fecha de ejecución:** 21–22 de diciembre de 2026 (America/Mexico_City).  
**Resultado global de la suite ejecutada:** **39 unitarias + 11 Worker + 12 Playwright en Chromium 390×844 + 6 ejecuciones de humo adicionales en otras resoluciones/navegadores = 68 ejecuciones verdes; 0 fallos.** Además se ejecutó una verificación de humo contra la URL publicada real, con importación de PDF y recarga sin conexión: **PASS**. No se afirma que se hayan ejecutado pruebas reales en iPhone/Android físico ni llamadas reales a APIs de IA.

## Entorno

| Componente | Versión / observación |
| --- | --- |
| Sistema | Windows, workspace `C:\Users\alvar\OneDrive\Documentos\deepseek-harness\default-workspace` |
| Node.js / npm | 24.14.1 / 11.11.0 |
| Playwright / axe | `@playwright/test` 1.66.1 / `@axe-core/playwright` 4.14.1 |
| Chromium | Chrome for Testing 161.0.8219.4, headless shell de Playwright (paquete 1260) |
| Firefox | 162.0.1, build de Playwright (paquete 1589) |
| WebKit | 27.2, build de Playwright (paquete 2413) |
| PDF.js / Tesseract.js | 4.10.38 / 5.1.1, vendorizados |
| Base de pruebas | `fake-indexeddb` 6.2.9 (Node), fixtures propios (pdf-lib 1.17.1) |
| `npm audit --audit-level=high` | 0 vulnerabilidades conocidas en las dependencias instaladas en esa fecha |

No hay cuenta de Apple, dispositivo iOS/Android, credenciales de Gemini/DeepSeek ni cuenta de Cloudflare autorizada en este entorno.

## 1. Comandos y resultados

Logs completos en [docs/evidencias](docs/evidencias).

| Comando | Resultado | Evidencia |
| --- | --- | --- |
| `npm test` (`npm run check` + `test:unit` + `test:worker`) | **PASS** · 34 comprobaciones estructurales; 39 unitarias; 11 Worker | [unit-worker.log](docs/evidencias/unit-worker.log) |
| `npx playwright test --project=chromium-390x844 --workers=1 --reporter=line` | **PASS · 12/12** en 1.0 min | [e2e-chromium-390.log](docs/evidencias/e2e-chromium-390.log) |
| `npx playwright test smoke.spec.mjs --reporter=line` (7 proyectos) | **PASS · 7/7** en 18.8 s | [e2e-smoke-all.log](docs/evidencias/e2e-smoke-all.log) |
| `npm run test:e2e` (build + todos los proyectos) | **PASS · 18/18 ejecutadas; 66 omitidas esperadas** en 50.0 s (los escenarios integrales se reservan a Chromium 390; humo corre en los 7 proyectos) | [e2e-all-projects.log](docs/evidencias/e2e-all-projects.log) |
| `npm audit --audit-level=high` | **0 vulnerabilidades** | [npm-audit.log](docs/evidencias/npm-audit.log) |

### Verificación en vivo de GitHub Pages

**URL real:** <https://nomadastoursmx.github.io/lectura-ia-pro/> (repositorio `nomadastoursmx/lectura-ia-pro`, rama `Nomadas-tours`). El primer commit del usuario sólo contenía archivos de la raíz; faltaban `vendor/pdf.mjs` y demás subcarpetas, así que `app.js` no podía ejecutarse. Se completó el repositorio y Pages redeployó con éxito (run `50990046522`). Después se ejecutó una prueba temporal con Playwright/Chromium real contra la URL publicada:

- `fetch` 200 para `/`, `app.js`, `style.css`, `vendor/pdf.mjs`, `vendor/pdf.worker.mjs`, `sw.js`, `manifest.webmanifest` e iconos.
- Importación de `normal.pdf` desde Archivos simulada en el navegador real, apertura y extracción de la página 1 con el texto de la fotosíntesis.
- Service Worker controlando el ámbito `https://nomadastoursmx.github.io/lectura-ia-pro/`, caché `lectura-ai-pro-1.1.0`.
- `context.setOffline(true)`, recarga, banner sin conexión y lectura del PDF desde IndexedDB/SW: **PASS**.
- Cero `pageerror`, errores de consola, fallos de red o respuestas HTTP ≥400.

Evidencia: [live-verification.log](docs/evidencias/live-verification.log). No se ejecutaron llamadas a APIs de IA en esta prueba.

### Desglose unitario (39)

- `ai.test.mjs` (15): bloqueo de pago sin red, fallback gratuito, 401/403, 429 con reintentos acotados, 500/503, red, JSON inválido, timeout real de 5 s, streaming SSE OpenAI-compatible, DeepSeek con razonamiento/caché, límite diario, cancelación, TTS WAV multihablante y schema fallback, `joinWav`/PCM L16, catálogo paginado.
- `pricing.test.mjs` (5): tarifas Gemini 2026/2027, nivel gratuito, DeepSeek peak/off-peak y caché, proveedor personalizado sin tarifa inventada.
- `text.test.mjs` (12): encabezados repetidos, limpieza reversible, caché OCR, `splitText`, contexto relevante/multi-doc/muestra extensa, escape de delimitadores, JSON, citas, rangos y deduplicación.
- `storage.test.mjs` (6): CRUD/SHA-256/base64, respaldo v2 sin secretos, conflictos `skip/overwrite/newest`, validación sin cambios parciales, migración v1→v2 de respaldo y limpieza selectiva de caché.
- `storage-migration.test.mjs` (1): base IndexedDB v1 real con `fake-indexeddb` migra a v2 sin perder documentos/estudios/preferencias.

### Desglose Worker (11)

CORS/preflight/ruta/método; autenticación bearer y no filtración; validación estricta y rechazo de campos arbitrarios; compuerta gratuito/pago; DeepSeek y personalizado con doble autorización; TTS y límite de dos voces; catálogo paginado; errores upstream con CORS/Retry-After; streaming SSE sin alterar; límites de día/minuto con KV y memoria; logs sin secretos.

## 2. Matriz de navegadores y resoluciones

La prueba de humo cubre carga, importación de PDF real, navegación, tema, recarga con progreso persistido, Service Worker y manifest bajo `/lectura-ai-pro/`.

| Navegador | Resolución | Pruebas | Resultado |
| --- | --- | --- | --- |
| Chromium 161 | 375 × 667 | Humo | **PASS** |
| Chromium 161 | 390 × 844 | Humo + 11 escenarios integrales/axe/capturas | **PASS · 12/12** en el proyecto |
| Chromium 161 | 430 × 932 | Humo | **PASS** |
| Chromium 161 | 768 × 1024 | Humo | **PASS** |
| Chromium 161 | 1920 × 1080 | Humo | **PASS** |
| Firefox 162.0.1 | 390 × 844 | Humo | **PASS** |
| WebKit 27.2 | 390 × 844 | Humo | **PASS** |

**No son dispositivos físicos.** Firefox/WebKit de Playwright son motores reales, pero no sustituyen iPhone Safari, Chrome Android ni Edge real.

### Nota de ejecución local de Firefox

En este workspace, Firefox de Playwright se cerraba al iniciarse desde la ruta larga con `Documentos\...` (el binario salía con código 1; Chromium/WebKit no). Se copió el mismo binario a `C:\fftest\firefox-1589` y se ejecutó con:

```powershell
$env:PLAYWRIGHT_FIREFOX_EXECUTABLE='C:/fftest/firefox-1589/firefox/firefox.exe'
npx playwright test smoke.spec.mjs --reporter=line
```

`playwright.config.mjs` respeta esa variable opcional; en GitHub Actions/Ubuntu se usa la ruta estándar de `npx playwright install`. No se modificó el código de la app para esta particularidad del entorno.

## 3. Escenarios funcionales

| Escenario solicitado | Evidencia en la suite | Resultado / tipo |
| --- | --- | --- |
| Importar PDF normal | `library-reader`, `smoke`; PDF.js real | **PASS real** |
| Importar PDF escaneado | `ocr.spec.mjs`, fixture `scanned.pdf` sin capa de texto | **PASS real** (extracción, render y OCR) |
| Documento >100 páginas | `large.spec.mjs`, `large-105.pdf` de 105 páginas; navegación a 42/87/105, búsqueda `marcador105`, limpieza y persistencia | **PASS real** |
| Duplicados | `library-reader`: reimportar `normal.pdf`, SHA-256, queda 1 documento | **PASS real** |
| Navegar entre páginas / recuperar progreso | `smoke`, `library-reader`, `large`; recarga y apertura posterior | **PASS real** |
| Ejecutar OCR | Página escaneada con Tesseract.js en español (red real a CDN/tessdata); confianza, texto y `lang=spa` persistidos; alcances selected/missing/all omiten páginas válidas | **PASS real de una página**; OCR real de varias páginas y cancelación real quedan pendientes |
| Generar audio | `audio-podcast`: rango 1–2, WAV de 25 s; progreso/caché; petición a Gemini TTS | **PASS UI real + HTTP TTS simulado** (no hubo cargo/API real) |
| Reproducir y descargar audio | HTMLAudioElement, Media Session, ±15/30, velocidad, temporizador, playlist, posición, descarga WAV RIFF, offline reload | **PASS real con WAV sintético válido** |
| Generar podcasts | Guion JSON, preview editable, regenerar turno, 2 voces, TTS por segmentos, cancelar/reanudar, transcripción | **PASS UI real + HTTP Gemini/TTS simulado** |
| Crear exámenes | `assistant-study`: generación mixta (6 ítems, 1 duplicado omitido), sesión de 5, un error explicado, repaso de errores, SRS/estadísticas | **PASS UI real + HTTP estudio simulado** |
| Exportar e importar respaldos | Exportación real a JSON v2, sin claves/permisos; importación en contexto nuevo con diálogo y recarga; docs/chats/tema/historial | **PASS real (IndexedDB/descarga/subida)**; HTTP del chat era simulado |
| Recargar sin conexión | Service Worker controla la ruta; `context.setOffline(true)`, recarga, lectura PDF, materiales e historial; reproducción de audio offline | **PASS real** |
| Cambiar tema | Claro/oscuro/lectura, persistencia tras recarga | **PASS real** |
| Probar errores de API | `api-backup`: 503→éxito; 429 agotado en dos modelos (6 intentos); UI y consumo; unidades 401/403/timeout/red/invalid | **PASS con HTTP simulado** |
| Bloqueo de proveedores de pago | Unitarias y `api-backup`: sin confirmación/autorización no hay `fetch`; Worker también bloquea; DeepSeek autorizado sí funciona | **PASS** |
| Validar instalación PWA | Manifest, `start_url`/`scope` relativos, iconos 192/512 y maskable, Service Worker scope `/lectura-ai-pro/`, precache de 207 entradas, recarga offline | **PASS técnico**; diálogo nativo de instalación en dispositivo no ejecutado |
| Ruta `/lectura-ai-pro/` | Todos los E2E se sirven en `http://127.0.0.1:4173/lectura-ai-pro/`; recursos relativos y SW dentro del subdirectorio | **PASS real** |

### Escenarios reales frente a HTTP simulado

**Real (sin respuestas IA falsas):**

- PDF.js: carga, texto por página, outline real añadido con pypdf, render canvas/zoom, 105 páginas.
- Tesseract.js: reconocimiento OCR real en español; descarga real de motor/idioma desde jsDelivr y tessdata durante la primera ejecución.
- IndexedDB, migración, conflictos, respaldo JSON real, almacenamiento ArrayBuffer/Blob en WebKit.
- Service Worker, precache, recarga offline, manifest, iconos, PWA bajo subdirectorio.
- HTMLAudioElement, reproducción de WAV real, Media Session en Chromium, descarga WAV/transcripción, restauración de posición.
- DOM, generación de exámenes/tarjetas, SRS, sesiones, descarga de transcripción, descarga e importación de respaldos.

**HTTP simulado con `page.route` / `fetch` mock (no llamadas reales, sin cargos):**

- Respuestas de texto de Gemini en chat, comparación, resumen, estudio y guion de podcast.
- Respuestas de TTS de Gemini (audio WAV sintético válido de 8–25 s, con tono PCM).
- Errores 503 y 429, Retry-After, éxito posterior y compuertas de pago.
- Pruebas unitarias de `ai.js` para todos los proveedores/errores/streaming.
- Worker: `fetch` global simulado; nunca se contactó Gemini, DeepSeek ni Cloudflare.

## 4. Accesibilidad y capturas

- **axe-core** (etiquetas WCAG 2 A/AA) en Biblioteca, Lector, Asistente, Estudio, Audio y Ajustes: **0 violaciones** tras corregir contraste. Log: [e2e-chromium-390.log](docs/evidencias/e2e-chromium-390.log).
- La auditoría automatizada no sustituye revisión manual con VoiceOver/TalkBack; queda pendiente en dispositivo.
- Capturas reales tomadas por Playwright el 21/12/2026 con datos sintéticos; el chat/estudio muestran respuestas HTTP simuladas de la prueba y están identificadas como tales en la documentación. Imágenes en [docs/capturas](docs/capturas): biblioteca móvil/escritorio, lector móvil, asistente móvil, estudio escritorio, ajustes escritorio y consumo escritorio.

## 5. Defectos encontrados por las pruebas y corregidos

1. WebKit fallaba al guardar Blob/File en IndexedDB → almacenamiento ArrayBuffer+MIME transparente.
2. `normalizeForCleaning` eliminaba capítulos variables “Capítulo N” → se dejó de normalizar dígitos como comodines.
3. Citas válidas no enlazadas cuando había una inválida y texto `null` en encabezado del mensaje → re-render DOM correcto.
4. El modo de controles grandes ocultaba su propio interruptor → se mantiene visible.
5. `renderAudioLibrary` inexistente en `view("audio")` → `refreshAudioLibrary`.
6. Contraste `--muted` 4.19:1 → colores más oscuros; axe limpio.
7. Pruebas con selectores/estructura incorrectos (strict mode de “La acerté”, mayúsculas, panel ya abierto, conteo de actividad) → expectativas corregidas.

Detalle en [AUDITORIA.md](AUDITORIA.md) y [CHANGELOG.md](CHANGELOG.md).

## 6. No ejecutado / limitaciones de validación

- Safari iOS/iPadOS real, Chrome Android real y Edge real: no disponibles; WebKit/Chromium de Playwright no son equivalentes completos.
- Llamadas reales a Gemini (texto/TTS), DeepSeek, proveedor personalizado y Worker desplegado: requieren claves/cuenta y autorización de gasto. No se generaron cargos.
- Verificación empírica del esquema TTS vigente (`speech_config` vs `structured_speech_config`): pendiente de una clave real; se cubrió el reintento por HTTP 400 simulado.
- Instalación nativa desde Safari/Chrome Android, controles reales en pantalla bloqueada, AirPods/Bluetooth y llamadas entrantes: requieren dispositivo físico.
- Cancelación de OCR real en varias páginas y OCR real de páginas seleccionadas/todo: sólo se probó OCR real de una página y la omisión/alcance en UI. La cancelación/reanudación TTS sí se probó.
- Publicación GitHub Pages: se completó y verificó en vivo tras corregir el repositorio inicial; `wrangler deploy` (Cloudflare) no se ejecutó porque no hay cuenta/credenciales de Cloudflare autorizadas. El despliegue actual usa Pages desde la rama `Nomadas-tours`; los workflows de Actions quedan preparados para `main`/GitHub Actions.
- `npm run test:e2e` en un equipo normal ejecuta todos los proyectos; en este entorno Firefox requirió la variable de ruta corta descrita arriba y los procesos Playwright/Node se lanzaron con permiso elevado de sesión por el sandbox.

Lista completa y razones: [docs/LIMITACIONES.md](docs/LIMITACIONES.md).
