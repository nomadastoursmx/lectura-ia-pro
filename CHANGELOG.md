# Changelog

Todas las fechas son locales de Mexico City. El proyecto sigue versionado semántico y conserva la base local-first de v1.0.0.

## [1.1.0] — 2026-12-21

### Añadido

- Lector PDF: zoom 75–200 %, ajuste, búsqueda por página con resaltado, índice embebido, miniaturas por lotes, marcadores, selección de fragmentos (Leer/Preguntar/Copiar), limpieza de texto reversible y tema sepia de lectura.
- OCR local por página, rango seleccionado, páginas sin texto o todo el documento; progreso, cancelación, reanudación por páginas guardadas, preprocesado de imagen, confianza/idioma y omisión de OCR válido.
- Audiolibros WAV por rango o capítulo con segmentación, caché por segmento, cancelación/reanudación, recuperación tras recarga, estimación de duración/consumo y voces/estilos.
- Reproductor avanzado sobre HTMLAudioElement: lista, reproducción continua, ±15 s, ±30 s, velocidad, temporizador, posición por audio, recuperación de interrupciones, Media Session ampliada y modo de controles grandes.
- Asistente multi-documento con recuperación local por relevancia, resúmenes por longitud, explicaciones por nivel, conceptos, glosario, guía, traducción, comparación, historial persistente y citas verificadas/enlazadas.
- Modo estudio mixto (MCQ, V/F, abierta, completar, tarjetas), examen personalizado, deduplicación, explicación de errores, repaso de errores, SRS, estadísticas, sesiones e historial.
- Podcasts con duración, participantes (1/2), profundidad, estilo, idioma, temas, voces, guion editable, borrador, regeneración de turnos, audio multihablante por segmentos, transcripción y descarga.
- Biblioteca con carpetas, categorías, etiquetas, favoritos, portadas automáticas, búsqueda/filtros/orden, actividad, asociaciones y almacenamiento.
- Administrador de proveedores: principal/secundario/fallback, proveedores por tarea, DeepSeek con razonamiento, proveedor personalizado con tokens/temperatura/timeout/streaming SSE, detección de modelos Gemini.
- Panel de consumo con solicitudes de red, tokens, fallidas, caché, desglose por proveedor/modelo, costo estimado, historial local y límite diario configurable.
- Respaldos JSON v2 con validación, conflictos, transacción, caché opcional y migración v1; exportación/importación de preferencias sin secretos.
- Worker Cloudflare reforzado: CORS de orígenes exactos, bearer en tiempo constante, validación/lista blanca de payloads, destinos fijos, compuertas de pago dobles, límite diario/por minuto, KV opcional, streaming SSE y sanitización de errores.
- Documentación: `README.md`, `AUDITORIA.md`, `TEST_RESULTS.md`, `docs/GEMINI_DEEPSEEK.md`, `docs/IOS.md`, `docs/CLOUDFLARE_WORKER.md`, `docs/LIMITACIONES.md`, capturas reales y workflows de calidad/Pages.
- Pruebas: unitarias con `node:test`/`fake-indexeddb`, Worker con HTTP simulado, Playwright E2E en Chromium/Firefox/WebKit, axe y fixtures de PDF normal, escaneado y 105 páginas.

### Cambiado

- Interfaz y sistema visual “Cuaderno Lumen”: navegación inferior móvil/lateral escritorio, reproductor fijo, componentes accesibles, modo claro/oscuro/lectura, estados vacíos y mensajes de error.
- Service Worker con precache generado desde el build (207 entradas), caché versionada y actualización controlada mediante aviso “Actualizar ahora”.
- Manifest con iconos `any` y `maskable` separados, iconos originales, Apple Touch, favicon y atajos.
- Almacenamiento IndexedDB v2; binarios guardados como ArrayBuffer + MIME y reconstruidos como Blob al leer para compatibilidad WebKit/Safari.
- Endpoints Gemini actualizados a Interactions `v1` (texto) y `v1beta` (TTS), con parsing de `usage` actual y catálogo paginado.
- TTS: unión WAV verificada, soporte defensivo de PCM L16, rechazo explícito de formatos no soportados, reintento acotado de nombre de esquema (`speech_config` → `structured_speech_config`) ante 400.
- Límites de render/memoria: cancelación de tareas PDF.js, tope de píxeles/DPR, canvas liberado al ocultarse, miniaturas y OCR secuenciales.
- Respaldos excluyen credenciales, tokens y permisos de pago; los límites locales se describen como defensa de interfaz, no como cuota del proveedor.

### Corregido

- Importación PDF fallaba en WebKit al guardar Blobs en IndexedDB.
- La limpieza eliminaba capítulos variables (`Capítulo N`) por normalizar dígitos como comodines.
- Citas válidas no se enlazaban cuando el mensaje también tenía citas inválidas; texto literal `null` en encabezados de mensaje.
- El modo de controles grandes ocultaba el control para desactivarlo.
- `ReferenceError` en la vista Audio por nombre de función incorrecto.
- Contraste insuficiente de textos secundarios detectado por axe.
- Texto original destruido al sobrescribir páginas con OCR.
- Fallos de concurrencia/estado en render, generación TTS y reproductor.

### Seguridad

- Sin claves reales en el repositorio; CSP; DOM seguro; validación de respaldos; escaping de delimitadores de contexto; compuertas de pago frontend y Worker; logs del Worker sin secretos.
- Se eliminó la posibilidad de que el Worker reenvíe campos arbitrarios o una URL de proveedor elegida por el cliente.

### Pruebas

- Ver [TEST_RESULTS.md](TEST_RESULTS.md). Las pruebas de IA usan HTTP simulado; no hubo llamadas reales ni cargos. OCR/Tesseract, PDF.js, IndexedDB, Service Worker/offline y audio WAV se ejecutaron localmente.

### Despliegue

- Repositorio real: `nomadastoursmx/lectura-ia-pro`, rama `Nomadas-tours`, publicado en <https://nomadastoursmx.github.io/lectura-ia-pro/>.
- El primer despliegue sólo contenía archivos de la raíz; faltaban `vendor/`, `icons/`, `docs/`, `tests/`, `scripts/`, `worker/` y `.github/`. `app.js` no podía importar `vendor/pdf.mjs` y ningún botón funcionaba. Se subió el contenido completo, se actualizó la documentación a la URL/rama reales y se verificó la página en línea con Chromium real.

### Pendiente / no incluido

- Ver [docs/LIMITACIONES.md](docs/LIMITACIONES.md): dispositivo iOS/Android físico, APIs reales con credenciales, despliegue Cloudflare/GitHub, prompt nativo de instalación y cancelación OCR multi-página real.

## [1.0.0] — versión inicial recibida

- Base PWA local-first con biblioteca PDF, extracción de texto, lector básico, OCR de página visible, lectura Web Speech, TTS Gemini por segmentos, asistente de un documento, examen/tarjetas MCQ, podcasts y respaldo v1. No se modificó el ZIP original.
