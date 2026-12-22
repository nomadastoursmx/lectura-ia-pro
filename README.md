# Lectura AI Pro · v1.1.0

PWA personal, local-first y mobile-first para **leer, escuchar y estudiar PDF**. No requiere cuenta ni backend para las funciones locales. La IA es opcional y se activa sólo con autorización explícita.

![Biblioteca móvil de Lectura AI Pro](docs/capturas/01-biblioteca-movil.png)

> **Estado de entrega:** código v1.1.0 **publicado en GitHub Pages** en <https://nomadastoursmx.github.io/lectura-ia-pro/> (repositorio `nomadastoursmx/lectura-ia-pro`, rama `Nomadas-tours`). El Worker no está desplegado todavía y no se hicieron llamadas reales a APIs de IA ni cargos.

## Inicio rápido

Requisitos para desarrollo y pruebas: Node.js 24 LTS y npm. El frontend no necesita compilación ni framework.

```powershell
npm ci
npm run build:pages
npm run serve
```

Abre <http://127.0.0.1:4173/lectura-ai-pro/> en Chrome, Edge, Firefox o Safari. No abras `index.html` con `file://`: los módulos ESM, PDF.js, IndexedDB y el Service Worker requieren HTTP(S).

Primeros pasos dentro de la app:

1. **Biblioteca → Agregar PDF**: elige un PDF local o de iCloud/Archivos. Se calcula SHA-256 para detectar duplicados.
2. Abre el documento. El lector muestra el texto limpio; **Ver PDF** dibuja la página con PDF.js. **OCR…** reconoce páginas escaneadas localmente.
3. Configura la IA en **Ajustes** sólo si la necesitas. Para lectura gratuita, OCR, estudio sin conexión y reproducción local no se requiere ninguna clave.
4. En el lector, abre **Voz y narración** para leer con la voz del sistema o generar un audiolibro WAV por rango de páginas.
5. Exporta un respaldo desde **Ajustes → Almacenamiento y respaldos** antes de cambiar de dispositivo o limpiar datos del navegador.

## Qué incluye

### Biblioteca

- Importación múltiple de PDF, incluyendo archivos de iCloud/Archivos de iOS; validación de tipo y límite de 100 MB por PDF.
- Detección de duplicados por SHA-256, búsqueda por título/carpeta/categoría/etiquetas, filtros, favoritos y orden por actividad, nombre, fecha o progreso.
- Carpetas, categorías, etiquetas, portada automática de la primera página, actividad reciente, progreso y asociaciones con audios/estudio.
- Indicador de espacio utilizado y solicitud de almacenamiento persistente. Las actualizaciones no borran IndexedDB.

### Lector PDF

- PDF.js 4.10.38 con worker local; texto extraído por página y render bajo demanda en canvas.
- Vista de texto/PDF, zoom 75–200 %, ajuste, navegación por página y atajos de teclado (`←/→`, `+/-`, `0`).
- Índice embebido cuando existe, búsqueda dentro del documento con resultados por página, miniaturas bajo demanda (lotes de 12), marcadores y selección de fragmentos.
- **Limpieza de texto reversible**: activa/desactiva encabezados y pies repetidos, números de página, guiones de corte, saltos y ligaduras. El texto original se conserva en `rawPages`; el OCR se guarda aparte y nunca destruye el texto extraído.
- Lectura de páginas o fragmentos mediante Web Speech API, con voz, velocidad, tono, pausa/continuación, resaltado por `boundary` y avance automático opcional.
- Modo oscuro, claro y lectura sepia; las preferencias se guardan localmente.

### OCR local

- Tesseract.js 5.1.1, idiomas español, inglés o ambos.
- Alcances: página actual, páginas/rangos seleccionados, todo el documento sin texto o todo el documento. Se omiten páginas con OCR válido para no reprocesarlas.
- Progreso, cancelación, normalización de imagen (escala, gris y contraste), preprocesado secuencial y guardado por página. Si se interrumpe, las páginas ya guardadas se reutilizan.
- La primera vez descarga el motor WASM y los datos de idioma; el OCR no envía imágenes a la IA. Consulta [limitaciones](docs/LIMITACIONES.md).

### Audio

- **Lectura gratuita** con voces del navegador (requiere voces instaladas en el dispositivo).
- **Audiolibros naturales** con Gemini TTS oficial: por capítulo (si el PDF trae índice) o rango de páginas; segmentación por oraciones, caché por segmento, reanudación tras interrupción, cancelación y unión a WAV real. Se descarga **WAV**; la app no simula MP3.
- **Reproductor HTMLAudioElement** con Media Session API: play/pausa, ±15 s, ±30 s, barra de progreso, velocidad, temporizador de apagado, lista de reproducción, reproducción continua, posición por audio, restauración de la última posición, recuperación tras interrupciones y modo de controles grandes.
- En iPhone/iPad los auriculares Bluetooth/AirPods usan la ruta de audio del sistema. La reproducción en segundo plano depende de iOS y se documenta en [iOS](docs/IOS.md).

### Asistente de documentos

- Chat con uno o varios PDF, resúmenes breve/medio/extenso, explicaciones por nivel, conceptos, glosario, guía de estudio, traducción y comparación.
- Recuperación local por relevancia (frecuencia, IDF, nombre del documento, presupuesto de caracteres) y muestreo estratificado para resúmenes o documentos extensos. No se envía el documento completo sin necesidad.
- Historial persistente por conversación. Las citas `[D1, Página N]` se validan contra las páginas realmente incluidas: sólo las válidas se convierten en enlaces; las inválidas se marcan en rojo. La app avisa antes de enviar texto a un tercero.
- Protección contra inyección de instrucciones en PDF: delimitadores escapados, instrucciones explícitas y validación de referencias. Es defensa en capas, no una garantía absoluta.

### Modo estudio

- Generación de tarjetas, opción múltiple, verdadero/falso, preguntas abiertas y completar frases; examen personalizado por cantidad, dificultad y tema.
- Validación de esquema, deduplicación por pregunta, referencias de página verificadas, explicación de respuestas incorrectas, repaso de errores, estadísticas y sesiones.
- Repetición espaciada (intervalos crecientes y facilidad ajustable), historial de sesiones y estudio sin conexión de los materiales ya generados.

### Podcasts

- Guion en español/inglés/portugués/francés, duración, participantes (1 o 2, límite oficial de hablantes), profundidad, estilo educativo/conversacional/documental, temas y voces.
- Vista previa editable, guardado de borrador, regeneración de una intervención y generación de audio por segmentos con cancelación/reanudación.
- Descarga de audio WAV y de transcripción, guardado en la biblioteca y reproducción sin conexión.

### Biblioteca de audio y respaldos

- Audios y podcasts asociados a su PDF, con reproductor y descargas.
- Exportación/importación JSON v2 con validación estricta, detección de conflictos (`conservar`, `sobrescribir`, `más reciente`), importación en una única transacción, migración de respaldos v1 y previsualización antes de aplicar.
- Preferencias y consumo se incluyen; **claves, tokens y permisos de pago nunca**. El respaldo puede incluir opcionalmente caché de texto/TTS.
- La caché se puede vaciar por tipo sin borrar documentos, audios ni materiales.

### Seguridad y privacidad

- Sin cuentas ni telemetría propia. Las claves directas y el token del Worker viven sólo en memoria durante la sesión; nunca en `localStorage`, IndexedDB, respaldos ni logs.
- CSP en la página, sin manejadores inline, salida mediante `textContent`/DOM, validación de entradas y respaldos.
- Worker opcional de Cloudflare con bearer token comparado en tiempo constante, CORS exacto, validación/reconstrucción de payloads, destinos fijos, compuertas de pago dobles y límites diario/por minuto por identidad. Consulta [Worker](docs/CLOUDFLARE_WORKER.md).
- El modo gratuito es el inicial. Ninguna ruta cambia a un proveedor de pago sin autorización de sesión. Los límites locales **no sustituyen** cuotas, presupuestos ni restricciones de facturación del proveedor.

## Proveedores de IA

Comprobación documental oficial: **21 de diciembre de 2026**. Los identificadores pueden cambiar; la app permite editarlos y detectar los modelos disponibles.

| Proveedor | Uso | Valores iniciales |
| --- | --- | --- |
| Google Gemini | Texto/estudio/asistente | `gemini-3.1-flash-lite`, alternativa `gemini-3.8-flash`, API Interactions `v1` |
| Google Gemini | TTS natural | `gemini-3.8-flash-tts`, alternativa `gemini-3.8-flash-lite-tts`, API Interactions `v1beta` |
| DeepSeek | Texto compatible OpenAI | Base `https://api.deepseek.com`, `deepseek-flash` (V4.1-Flash-1214); razonamiento opcional |
| Personalizado | Texto OpenAI-compatible | URL base HTTPS + `/chat/completions`, modelo, tokens, temperatura, timeout y streaming SSE opcional |

Detalles, precios de referencia, voces, niveles gratuitos y enlaces oficiales: [Guía de Gemini y DeepSeek](docs/GEMINI_DEEPSEEK.md) y [Guía del Worker](docs/CLOUDFLARE_WORKER.md).

### Activación mínima

1. Ajustes → elige proveedor principal (y secundario si quieres fallback).
2. Pega la clave (sólo memoria) o configura URL + token del Worker.
3. Marca **“Confirmo que mi proyecto Gemini no tiene facturación activada”** sólo si es verdad, o autoriza gasto de forma explícita para esa sesión.
4. **Guardar ajustes** y **Probar conexión**. Si usas Worker, las claves de proveedor se cargan como secretos en Cloudflare, no en el navegador.

## Despliegue actual en GitHub Pages

**URL correcta:** <https://nomadastoursmx.github.io/lectura-ia-pro/>  
**Repositorio:** <https://github.com/nomadastoursmx/lectura-ia-pro>  
**Rama publicada:** `Nomadas-tours`, con Pages sirviendo la raíz de esa rama.

> El nombre del repositorio publicado es `lectura-ia-pro` (con `ia`), no `lectura-ai-pro`. La URL `/lectura-ai-pro/` devuelve 404. El repositorio vacío `letura-ia-pro` no se usa. Para no romper la URL activa, no cambies el nombre del repositorio sin actualizar también la URL y los marcadores de los usuarios.

Para republicar cambios hay que incluir **todo** el contenido de esta carpeta, especialmente las subcarpetas `vendor/`, `icons/`, `docs/`, `tests/`, `scripts/`, `worker/` y `.github/`. Subir sólo los archivos de la raíz deja la página sin `vendor/pdf.mjs`, el módulo de entrada falla y ningún botón funciona. El ZIP raíz de entrega se puede clonar/descomprimir y subir con Git, GitHub Desktop o arrastrando la carpeta completa; no subas `node_modules/`, `_site/`, `test-results/`, `playwright-report/`, respaldos, PDF privados ni claves.

Estado de Pages: actualmente usa el despliegue automático desde la rama `Nomadas-tours` (no requiere Actions). Los workflows [Pages](.github/workflows/pages.yml) y [Calidad](.github/workflows/ci.yml) quedan preparados para `main`/GitHub Actions: si prefieres ese modo, cambia la rama o los disparadores y en **Settings → Pages → Build and deployment** selecciona **GitHub Actions**. El workflow Pages instala, ejecuta `npm test`, construye `_site` con `scripts/build-pages.mjs` y publica el artefacto.

Con Git CLI, clonando el repositorio activo:

```powershell
git clone https://github.com/nomadastoursmx/lectura-ia-pro.git
cd lectura-ia-pro
# copiar/actualizar el contenido completo de esta carpeta (incluidas subcarpetas)
git add -A
git commit -m "Actualizar Lectura AI Pro v1.1.0"
git push origin Nomadas-tours
```

No hagas `push --force`. El repositorio previsto originalmente era `nomadastoursmx/lectura-ai-pro`, pero al publicarse se creó con el nombre `lectura-ia-pro`; esta versión documenta el estado real.

## Instalar en iPhone/iPad

Guía paso a paso, iCloud, audífonos, interrupciones y límites reales: [docs/IOS.md](docs/IOS.md).

Resumen: Safari → Compartir → **Agregar a pantalla de inicio**. No instales desde Chrome/Firefox de iOS. La importación usa el selector nativo de **Archivos**, que puede descargar archivos de iCloud bajo demanda.

## Respaldos y privacidad de datos

- IndexedDB `lectura-ai-pro` v2: `docs`, `audio`, `cache`, `study`, `chats`, `activity`, `usage`, `meta`.
- La migración v1→v2 crea tiendas nuevas y normaliza documentos/estudios existentes sin borrar PDFs. Los binarios se guardan como `ArrayBuffer` + MIME y se reconstruyen como `Blob` al leer, para compatibilidad con WebKit/Safari.
- iOS puede liberar almacenamiento de una PWA que no se usa; los respaldos son la copia de seguridad. El límite local de IA es sólo una defensa de interfaz.
- La app no incluye analítica, publicidad ni telemetría propia. Al usar un proveedor externo se aplican sus términos y políticas.

## Pruebas

```powershell
npm test                         # sintaxis + estructura + 39 unitarias + 11 Worker
npx playwright install chromium firefox webkit
npm run test:e2e                # build + Playwright (todos los proyectos)
```

- `tests/unit/*.test.mjs`: precios, texto/limpieza/citas/contexto, respaldos/migración y administrador de IA con HTTP simulado (reintentos, streaming SSE, TTS, cancelación).
- `tests/worker/worker.test.mjs`: CORS, autenticación, validación, pago, cuotas, SSE y no filtración de secretos.
- `tests/e2e/*.spec.mjs`: 10 escenarios integrales en Chromium 390×844 + humo en 375×667, 390×844, 430×932, 768×1024 y 1920×1080, Firefox 390×844 y WebKit 390×844, más axe y capturas.
- OCR: prueba real con Tesseract.js en español sobre un PDF escaneado sintético. IA: respuestas HTTP **simuladas** en las pruebas de interfaz; no son llamadas reales.

Resultados, matriz de cobertura y distinción entre pruebas reales/simuladas: [TEST_RESULTS.md](TEST_RESULTS.md). Logs: [docs/evidencias](docs/evidencias).

## Estructura

```text
index.html, style.css          interfaz PWA y sistema visual
app.js                         orquestación de interfaz y flujos
ai.js                          proveedores, caché, reintentos, uso, TTS/WAV
pricing.js                     tarifas oficiales con fecha de vigencia
storage.js                     IndexedDB v2, migraciones, respaldos
text.js                        limpieza, recuperación, citas, JSON, rangos
sw.js                          Service Worker con precache generado
manifest.webmanifest          PWA, iconos any/maskable y atajos
vendor/                        PDF.js, Tesseract.js, cmaps y fuentes
worker/                        Cloudflare Worker opcional + wrangler.toml
scripts/                       build Pages, check e iconos
tests/                         unitarias, Worker, Playwright, fixtures
docs/                          guías, auditoría visual, capturas y evidencias
```

## Documentación

- [AUDITORIA.md](AUDITORIA.md) — hallazgos de v1.0.0, prioridad y solución.
- [CHANGELOG.md](CHANGELOG.md) — cambios de v1.1.0.
- [TEST_RESULTS.md](TEST_RESULTS.md) — pruebas ejecutadas, evidencia y pendientes.
- [Limitaciones y problemas pendientes](docs/LIMITACIONES.md).
- [Guía de Gemini y DeepSeek](docs/GEMINI_DEEPSEEK.md).
- [Instalación y uso en iPhone/iPad](docs/IOS.md).
- [Worker de Cloudflare](docs/CLOUDFLARE_WORKER.md).

## Dependencias y licencias

- PDF.js 4.10.38 — Apache 2.0; ver `vendor/PDFJS-LICENSE`.
- Tesseract.js 5.1.1 — Apache 2.0; ver `vendor/TESSERACT-LICENSE`.
- Dependencias sólo de desarrollo: `@playwright/test`, `@axe-core/playwright`, `fake-indexeddb`, `pdf-lib`, `prettier`. No se envían al navegador.

## Actualizaciones

Al cambiar archivos de runtime, aumenta `CACHE_VERSION` en `sw.js`, `version` en `package.json`, `scripts/check.mjs` y la versión de `manifest.webmanifest`/documentación según corresponda, ejecuta `npm run build:pages` y publica. El Service Worker nuevo espera a que el usuario pulse **Actualizar ahora** en la interfaz; no borra IndexedDB. Nunca elimines el origen o los datos del sitio si quieres conservar tu biblioteca.
