# Instalación y uso en iPhone / iPad

Lectura AI Pro es una PWA. En iOS/iPadOS se instala desde **Safari** y se comporta como una app independiente, pero sigue sujeta a las reglas de Safari/WebKit y de iOS. No se probó en un iPhone físico en este entorno; la compatibilidad WebKit se verificó con Playwright WebKit 27.2 en escritorio. Ver [TEST_RESULTS.md](../TEST_RESULTS.md) y [LIMITACIONES.md](LIMITACIONES.md).

## 1. Instalar

1. Abre en **Safari** la URL publicada: <https://nomadastoursmx.github.io/lectura-ia-pro/> (el repositorio se llama `lectura-ia-pro`, con `ia`).
2. Toca **Compartir** (cuadrado con flecha hacia arriba).
3. Desplázate y elige **Agregar a pantalla de inicio**.
4. Confirma el nombre **Lectura AI** y pulsa **Agregar**.
5. Ábrela desde el icono nuevo. Debe mostrarse sin la barra de Safari y respetar el área segura del *notch*/isla dinámica.

No se puede instalar desde Chrome o Firefox en iOS: esos navegadores no ofrecen la instalación de PWA en iOS. Si ya tienes datos en una pestaña de Safari, exporta un respaldo antes de pasarte al icono instalado; iOS puede mantener almacenamientos separados entre Safari y la PWA. Lo más sencillo es importar tus PDF directamente dentro de la app instalada.

## 2. Importar desde Archivos o iCloud

1. Toca **Biblioteca → Agregar PDF**. Se abre el selector nativo de **Archivos**.
2. Elige **iCloud Drive**, **En mi iPhone/iPad** u otro proveedor. Si el archivo está sólo en la nube, tócalo para descargarlo; el sistema lo entrega a la app cuando esté disponible.
3. Mantén la app en primer plano durante la importación. La app muestra el avance, extrae texto página a página y tolera PDF de hasta 100 MB.
4. Si un PDF grande no termina de importarse, ábrelo primero en Archivos para descargarlo por completo y vuelve a intentarlo. Para libros muy extensos, divídelos por capítulos.
5. Para importar un respaldo JSON: **Ajustes → Importar respaldo**, elige el archivo desde Archivos/iCloud y revisa el resumen antes de aplicar.

Los PDF con contraseña no se pueden abrir: la app lo indica y no guarda un archivo a medias.

## 3. Pantalla, orientación y táctil

- La interfaz es mobile-first y usa `env(safe-area-inset-*)` para cabecera, navegación inferior, reproductor y modales.
- Funciona en vertical y horizontal; en horizontal con poca altura se compactan navegación y reproductor.
- Los campos usan 16 px para evitar el zoom automático de Safari al enfocarlos. Los botones tienen objetivos táctiles de al menos ~44 px.
- Navegación inferior en móvil y lateral en escritorio/tablet ancha. El reproductor queda fijo encima de la navegación inferior.
- **Lector**: toca **Ver PDF** para el canvas; usa los botones −/+ o **Ajustar**. El canvas y el panel de texto tienen desplazamiento táctil nativo. Para seleccionar texto, mantén pulsado sobre la página en modo texto; aparecen **Leer**, **Preguntar a IA** y **Copiar**.
- Los ajustes de tema (claro, oscuro, lectura sepia) se conservan en `localStorage` local.

## 4. Voces, audífonos y reproducción

### Lectura gratuita (Web Speech API)

- Usa las voces instaladas en iOS. En **Voz local** se listan las voces disponibles; si no aparece una voz española, instálala en **Ajustes de iOS → Accesibilidad → Contenido hablado → Voces**.
- La lectura del sistema puede detenerse o no continuar cuando bloqueas la pantalla, cambias de app o recibes una llamada. **No es una función de audio en segundo plano garantizada por Safari.** Para escuchar con la pantalla bloqueada, genera un audiolibro WAV y usa el reproductor.
- El resaltado por palabra depende de los eventos `boundary`; algunas voces de iOS no los emiten. La lectura sigue funcionando aunque no haya resaltado.

### Audiolibros WAV y AirPods/Bluetooth

- Los audiolibros generados se guardan como WAV en IndexedDB y se reproducen con un `HTMLAudioElement` (`playsinline`). El audio sale por la ruta activa del sistema: altavoz, Lightning/USB-C, Bluetooth o AirPods. La app no necesita permisos especiales de Bluetooth.
- Abre el audio guardado, pulsa reproducir y bloquea la pantalla. iOS **puede** mantener la reproducción y mostrar controles en pantalla bloqueada mediante **Media Session API** (título, reproducción/pausa, ±15 s, anterior/siguiente). La disponibilidad exacta depende de la versión de iOS, de si la PWA está instalada y de las políticas de audio del sistema; no se puede prometer en todas las versiones.
- En llamadas, Siri, cambio de ruta o interrupciones del sistema, el audio puede pausarse. Cuando vuelves a la app, intenta reanudar automáticamente si estaba reproduciendo y no lo habías pausado tú; también aparece **Reanudar reproducción** en el reproductor ampliado.
- La posición se guarda cada ~3 s y al pausar/cambiar de pista. Tras reabrir la app se recupera la última posición del audio seleccionado.
- **Temporizador de apagado**: es un temporizador JavaScript. Si iOS suspende la PWA en segundo plano, puede retrasarse; no es una alarma del sistema. Para dormir con audio, mantén la app activa o usa el temporizador del dispositivo.
- La descarga WAV usa el diálogo de compartir/descarga de iOS. Para audios muy largos puede consumir memoria; genera por capítulos/rangos.

## 5. IA, cuotas y Worker en iOS

- Las claves directas se guardan sólo en memoria: si recargas o cierras la PWA, hay que volver a introducirlas. Para uso habitual se recomienda configurar el **Worker** opcional y pegar su URL y token; el token tampoco se persiste.
- En Safari las peticiones a APIs externas pueden fallar por CORS. El Worker está pensado para evitar ese problema y ocultar las claves del navegador. Sigue [CLOUDFLARE_WORKER.md](CLOUDFLARE_WORKER.md).
- No se puede verificar desde la app si tu proyecto Gemini tiene facturación. La casilla de proyecto sin facturación es una confirmación tuya y dura sólo la sesión. Si el proyecto está facturado, un modelo “gratuito” puede generar cargos; configura presupuestos en Google/DeepSeek.
- En modo sin conexión, el lector, los PDF/texto/OCR guardados, los audios WAV, los materiales de estudio y las conversaciones guardadas siguen disponibles. Las funciones que requieren red se deshabilitan o muestran un error comprensible.

## 6. Memoria y almacenamiento

- El render PDF limita la resolución a ~9 millones de píxeles y DPR ≤2; al ocultar el canvas se libera. Las miniaturas se generan en lotes de 12 y el OCR procesa una página a la vez.
- Aun así, un PDF con imágenes muy pesadas o cientos de páginas puede agotar la memoria de Safari. Genera audiolibros/OCR por rangos y evita abrir varios documentos enormes a la vez.
- IndexedDB puede ser purgado por iOS si el dispositivo tiene poco espacio. Pulsa **Solicitar almacenamiento persistente**; la concesión depende de Safari. Exporta respaldos con regularidad a iCloud Drive/Archivos.
- La caché de texto/TTS se puede vaciar por tipo en Ajustes sin borrar documentos, audios ni materiales.
- Actualizar la app no borra IndexedDB. La migración v1→v2 es aditiva.

## 7. Respaldo recomendado en iPhone

1. Ajustes → elige si incluir caché de IA/TTS (normalmente no es necesario).
2. **Exportar respaldo** → guarda el JSON en iCloud Drive/Archivos.
3. Para restaurar en otro iPhone/iPad, instala la PWA allí, abre Ajustes → **Importar respaldo**, selecciona el JSON y revisa conflictos.
4. Las claves, tokens y permisos de pago no están en el respaldo: vuelve a introducirlos en cada sesión.

## 8. Límites reales que no se prometen

- Reproducción garantizada en segundo plano para Web Speech: **no**.
- Instalación desde navegadores de iOS distintos de Safari: **no**.
- Notificaciones push, sincronización en segundo plano, acceso arbitrario al sistema de archivos o reproducción MP3 generada: **no incluidos**.
- Funcionamiento de OCR por primera vez sin internet: no; la primera vez descarga motor e idiomas. Después puede reutilizar la caché del navegador.
- Permisos de audio de la pantalla bloqueada: dependen de iOS; Media Session se usa cuando está disponible.
