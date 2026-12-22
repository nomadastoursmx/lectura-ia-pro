# Limitaciones reales y problemas pendientes

Este listado separa lo que la app no puede garantizar por limitaciones de la plataforma de lo que falta validar antes de producción.

## Pendiente de validación en dispositivos/servicios reales

| Elemento | Estado | Qué falta exactamente |
| --- | --- | --- |
| Safari en iPhone/iPad físico | **No probado en dispositivo real** | Instalar desde Safari, importar desde iCloud/Archivos, bloqueo de pantalla, interrupciones de llamada, audio por AirPods, Media Session real, rotación, notch/barra de inicio y memoria con PDFs grandes. Se probó WebKit 27.2 de Playwright en escritorio con viewport 390×844 como aproximación. |
| Android/Chrome real | **No probado en dispositivo Android** | Instalación desde Chrome Android, selector de archivos, reproducción en segundo plano y memoria. Se probó Chromium 161 en escritorio con viewports móviles. |
| Chrome/Edge de escritorio reales | Chromium probado; **Edge no se probó por separado** | Prueba manual de instalación/impresión y descargas en Edge estable si se necesita soporte formal. |
| APIs Gemini/DeepSeek en vivo | **No ejecutadas** | No hubo claves ni autorización de gasto. Las pruebas de interfaz y de `ai.js` usan HTTP simulado; los modelos/endpoints se verificaron documentalmente el 21/12/2026. Antes de producción: probar una llamada real a texto y otra a TTS en un proyecto sin facturación, revisar cuotas/latencia y confirmar el esquema TTS vigente. |
| Worker desplegado en Cloudflare | **No desplegado** | Falta cuenta autorizada. Validar `wrangler deploy`, KV, CORS real, token, streaming a través del Worker y cuotas. Las pruebas unitarias del Worker usan `fetch` simulado. |
| Instalación PWA real | Parcial | Manifest, iconos, scope, Service Worker, recarga offline y ruta `/lectura-ai-pro/` están verificados; no se probó el diálogo nativo “Agregar a pantalla de inicio” ni el evento `beforeinstallprompt` en un dispositivo real. |
| Repositorio GitHub Pages | **Publicado y verificado en línea** | Repositorio real `nomadastoursmx/lectura-ia-pro`, rama `Nomadas-tours`: <https://nomadastoursmx.github.io/lectura-ia-pro/>. El despliegue inicial falló porque sólo se subieron archivos raíz (faltaba `vendor/pdf.mjs`, entre otros); se completó el repositorio. No se probó la instalación nativa en dispositivo. |

## Limitaciones por plataforma

- **Web Speech API**: depende de las voces instaladas y del motor del sistema. En iOS puede detenerse al bloquear la pantalla, cambiar de app o recibir una llamada; el avance automático entre páginas también depende de que Safari siga ejecutando la lectura. No es reproducción de audio en segundo plano garantizada. El resaltado por palabra puede no aparecer si la voz no emite eventos `boundary`.
- **Audio en segundo plano**: la app usa `HTMLAudioElement` y Media Session para audiolibros WAV. iOS/Android pueden pausar, interrumpir o no mostrar todos los controles de pantalla bloqueada. La app guarda posición e intenta reanudar al volver, pero no puede controlar las políticas del sistema ni llamadas/Siri.
- **Temporizador de apagado**: es JavaScript. Si el sistema suspende la PWA, el vencimiento puede retrasarse; no es una alarma del sistema operativo.
- **CORS de proveedores**: una llamada directa desde el navegador puede fallar si el proveedor no permite tu origen. Usa el Worker. El streaming SSE depende de que el proveedor compatible lo implemente; si devuelve JSON, la app también lo procesa.
- **TTS**: la app descarga/guarda WAV; no genera MP3. La documentación oficial vigente no ofrece MP3 en esta API y no se incluyó un codificador. Los archivos WAV son más grandes; para audiolibros extensos usa rangos/capítulos.
- **Esquema TTS**: hay una contradicción oficial entre la guía (`speech_config`) y el OpenAPI de referencia (`structured_speech_config`). La app intenta la guía y, tras HTTP 400, una única variante de referencia. Debe probarse con una clave real.
- **OCR**: la primera vez necesita internet para descargar el motor WASM y los idiomas (CDN de jsDelivr y tessdata). La calidad depende de la resolución, inclinación, idioma y ruido del escaneo. Procesa una página a la vez para no saturar memoria; no se probó cancelación real en un iPhone ni en un documento de cientos de páginas escaneadas.
- **Almacenamiento**: IndexedDB puede ser purgado por el navegador bajo presión de espacio (especialmente iOS). `navigator.storage.persist()` no está garantizado. Exporta respaldos. Un respaldo JSON con base64 puede consumir mucha memoria en PDFs muy grandes; para esos casos conserva también los originales y respalda con frecuencia.
- **Límite de PDF**: 100 MB por archivo, hasta 10 000 páginas en importación de respaldo; los límites reales de memoria del dispositivo son menores. No hay contraseña para PDFs cifrados.
- **Extracción/limpieza**: la heurística de encabezados repetidos es conservadora y reversible, pero puede no detectar encabezados con formato variable o eliminar una línea si se repite en muchas páginas. Desactiva “Limpiar texto” para ver el original; el texto original por página nunca se destruye al aplicar OCR.
- **Búsqueda**: busca en la página completa (no muestra todas las coincidencias por separado), sin resaltar todas a la vez. En documentos muy grandes limita a 150 páginas con coincidencias para mantener la interfaz fluida.
- **Miniaturas**: se generan bajo demanda en lotes de 12, no todas a la vez. Documentos enormes pueden tardar; al cerrar el panel se cancela la generación.
- **LibreOffice/escaneos con columnas**: la extracción de texto de PDF.js sigue el orden del PDF; en diseños complejos el orden de lectura y la limpieza pueden no ser ideales. El OCR tampoco reconstruye tablas.
- **Traducción**: se traduce el contexto seleccionado (completo si cabe en presupuesto; si el documento es extenso, las fuentes relevantes incluidas), no necesariamente el libro íntegro. La interfaz avisa cuando el contexto es parcial.
- **Citas**: sólo se verifica que la página citada esté entre las fuentes incluidas; no se comprueba semánticamente que la afirmación esté respaldada por esa página. Revisa la cita con el enlace.
- **Inyección de prompts**: se escapan delimitadores y se instruye al modelo para tratar el PDF como datos no confiables, pero ningún filtro local elimina todos los ataques de prompt injection de un LLM. No uses herramientas de IA externas no autorizadas sobre documentos sensibles.
- **Modelos y precios**: pueden cambiar sin aviso. La estimación de costos es local y orientativa; no es una factura. En DeepSeek no se descuentan festivos chinos y el horario peak/off-peak se calcula en UTC. En TTS los tokens de entrada se aproximan por caracteres/4. No se inventan tarifas para modelos personalizados o desconocidos (se muestra “sin tarifa”).
- **Proveedores personalizados**: no se garantiza compatibilidad con todas sus extensiones propietarias; se implementó el subconjunto `/chat/completions` con streaming SSE. La URL debe ser HTTPS y el Worker usa `CUSTOM_BASE_URL` del servidor.
- **Cloudflare Worker/KV**: los límites de solicitudes del Worker son de mejor esfuerzo (KV no es atómico y puede tardar en propagarse); el límite en memoria sin KV se reinicia con el aislante. No sustituyen presupuestos/cuotas del proveedor. El Worker es personal, de un solo token; no tiene cuentas ni facturación multiusuario.
- **CSP con GitHub Pages**: GitHub Pages no permite cabeceras HTTP personalizadas; la CSP va en `<meta>` (no cubre `frame-ancestors`). Para cabeceras completas se necesitaría un proxy/CDN delante. `connect-src https:` es amplio para permitir proveedores personalizados configurados por el usuario.
- **Temas**: “lectura” es un tema sepia de contraste reducido luminosamente; no es un modo de ahorro de energía ni filtra luz azul.
- **Sin SW en modo privado**: algunos navegadores privados no permiten Service Worker/almacenamiento persistente; la app sigue funcionando online, pero no promete offline en ese modo.
- **Sin MP3, sin sincronización entre dispositivos, sin cuentas, sin push, sin reproducción de video, sin OCR de escritura manual garantizado**.

## Limitaciones del entorno de pruebas

- Las pruebas Playwright se ejecutaron en Windows con los navegadores descargados por Playwright. Chromium 161, Firefox 162.0.1 y WebKit 27.2 son motores reales, pero **no son Safari iOS ni Chrome Android físicos**.
- Firefox de Playwright no iniciaba desde la ruta larga con acentos del workspace; se ejecutó una copia del mismo binario en una ruta ASCII corta (`C:\fftest\...`) mediante `PLAYWRIGHT_FIREFOX_EXECUTABLE`. Es una particularidad del entorno, no un requisito de la app; en GitHub Actions/Ubuntu los navegadores se instalan en la ruta estándar.
- Playwright y el ejecutor de pruebas de Node requieren crear procesos hijo; en el sandbox de este entorno se ejecutaron con permiso elevado de la sesión. No es un requisito de la aplicación para el usuario final.
- `npm audit` no encontró vulnerabilidades conocidas en las dependencias de desarrollo en la fecha de la prueba; eso no garantiza que no aparezcan en el futuro. Revisa `npm audit` y actualiza con cuidado.
- No se probó la impresión, descarga o reproducción real en Safari iOS; las descargas WAV y JSON se probaron en Chromium/WebKit según la matriz de [TEST_RESULTS.md](../TEST_RESULTS.md).

## Problemas conocidos de menor prioridad

- El icono de tema en la cabecera cicla claro → oscuro → lectura; el selector de Ajustes permite además “Seguir al sistema”. No hay animación de transición de tema personalizada más allá de las transiciones CSS.
- Las conversaciones eliminadas no se pueden deshacer; los documentos eliminados borran su material de estudio, pero conservan audios y podcasts asociados (se indica en el diálogo).
- El historial de consumo local se puede borrar; los registros `pending` de una pestaña que muera a mitad de una petición quedan como pendientes en el historial (no afectan salvo para mostrar el estado).
- El temporizador de apagado no tiene opción “al final de la pista”; usa minutos.
- El modo de foco del reproductor oculta la lista de reproducción, el arte y el botón de descarga, pero mantiene los controles de velocidad/temporizador y el selector para salir del modo.
- Las pruebas de OCR de selección/todo no ejecutan reconocimiento real en varias páginas; sí cubren la página individual real y la lógica de selección/omisión de páginas ya reconocidas. La cancelación de OCR y la recuperación tras recarga no se probaron con un proceso real de Tesseract en curso; la persistencia por página está implementada.
