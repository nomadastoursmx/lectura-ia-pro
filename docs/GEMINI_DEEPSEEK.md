# Guía de configuración de Gemini, DeepSeek y proveedores compatibles

Verificación documental: **21 de diciembre de 2026** (America/Mexico_City). Los modelos, límites, precios y esquemas pueden cambiar; consulta siempre las fuentes oficiales antes de un uso intensivo. Esta guía no contiene claves reales.

## 1. Google Gemini

Fuentes oficiales consultadas:

- Catálogo de modelos: <https://aistudio.google.com/docs/models>
- Deprecaciones: <https://aistudio.google.com/docs/deprecations>
- Interacciones: <https://aistudio.google.com/docs/interactions-overview>
- Referencia de la API: <https://aistudio.google.com/api-reference/interactions-api>
- Generación de voz: <https://aistudio.google.com/docs/speech-generation>
- Precios: <https://aistudio.google.com/docs/pricing>
- Límites de tasa: <https://aistudio.google.com/docs/rate-limits>

### Modelos comprobados

| Modelo | Uso | Estado documental | Entrada / salida |
| --- | --- | --- | --- |
| `gemini-3.1-flash-lite` | Texto | Estable; retiro anunciado para 2027-05-07 (fecha más temprana posible); reemplazo recomendado `gemini-3.5-flash-lite` | 1 048 576 / 65 536 tokens |
| `gemini-3.8-flash` | Texto | Estable, generación Flash anterior | 1 048 576 / 65 536 tokens; `thinking_level` low/medium/high (`minimal` no admitido) |
| `gemini-3.8-flash-tts` | Audio TTS | Estable, requiere `v1beta` | 8 192 / 16 384 tokens de servicio; más de 130 idiomas |
| `gemini-3.8-flash-lite-tts` | Audio TTS | Alternativa rápida/económica, requiere `v1beta` | iguales límites de servicio |

La app usa los cuatro valores por defecto, pero todos son editables y se pueden detectar modelos con **Ajustes → Detectar modelos Gemini**. La detección consulta el catálogo real; no garantiza que un modelo nuevo tenga nivel gratuito. Un identificador fuera de la lista conocida sólo se permite si autorizas gasto en la sesión.

### Endpoints y autenticación

La API recomendada actual es **Interactions**. La app no usa el formato antiguo `generateContent`.

| Operación | Método y ruta | Cuerpo mínimo / observaciones |
| --- | --- | --- |
| Texto | `POST https://generativelanguage.googleapis.com/v1/interactions` | `{"model":"gemini-3.8-flash","input":"…","store":false}` |
| TTS | `POST https://generativelanguage.googleapis.com/v1beta/interactions` | ver ejemplo siguiente |
| Catálogo | `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000` | paginación con `nextPageToken` / `pageToken` |

Autenticación nativa: cabecera `x-goog-api-key: <clave>`. Las claves nuevas de AI Studio pueden ser *auth keys*; usa una clave vigente. Una clave recién creada puede tardar hasta ~1 minuto en activarse y devolver 401 mientras tanto.

### Respuesta de texto y consumo

La respuesta unaria trae `steps[]`; se recorre `type:"model_output"` y sus `content[]` de `type:"text"`. El objeto `usage` usa:

- `total_input_tokens`, `total_output_tokens`, `total_cached_tokens`, `total_tokens`;
- `total_thought_tokens` para tokens internos de razonamiento;
- `input_tokens_by_modality` / `output_tokens_by_modality` como desglose opcional.

La app contabiliza `total_input_tokens` y `total_output_tokens`, y descuenta `total_cached_tokens` del cálculo de tarifa cuando aplica.

### TTS: cuerpo, respuesta y voces

Ejemplo de un hablante:

```json
{
  "model": "gemini-3.8-flash-tts",
  "input": [{
    "type": "user_input",
    "content": [{
      "type": "text",
      "text": "Hola mundo",
      "annotations": [{"type": "speech_metadata", "style": "Natural, clara y pausada"}]
    }]
  }],
  "response_format": {"type": "audio"},
  "generation_config": {"speech_config": [{"voice": "Kore"}]}
}
```

Para dos hablantes, `speech_config` es un objeto `{"speakers":[{"speaker":"Ana","voice":"Kore"},{"speaker":"Luis","voice":"Puck"}]}` y cada bloque de texto incluye `annotations:[{"type":"speech_metadata","speaker":"Ana","style":"…"}]`. **Máximo dos hablantes por petición** con voces prebuilt. La app trocea podcasts largos en segmentos de diálogo compatibles.

La respuesta unaria contiene WAV en base64 dentro de `steps[].content[]` con `type:"audio"` y `mime_type`. La app decodifica el último bloque de audio, comprueba la cabecera RIFF y, de forma defensiva, envuelve PCM L16 en un WAV si el proveedor lo devolviera. **No se produce MP3**: no hay codificador MP3 incluido y la documentación no lo presenta como salida de TTS.

Voces prebuilt comprobadas (30): Zephyr, Puck, Charon, Kore, Fenrir, Leda, Orus, Aoede, Callirrhoe, Autonoe, Enceladus, Iapetus, Umbriel, Algieba, Despina, Erinome, Algenib, Rasalgethi, Laomedeia, Achernar, Alnilam, Schedar, Gacrux, Pulcherrima, Achird, Zubenelgenubi, Vindemiatrix, Sadachbia, Sadaltager, Sulafat. La interfaz ofrece un subconjunto; puedes cambiar los identificadores en el código si Google confirma otros.

> **Contradicción oficial que debes conocer:** la guía de TTS publica `generation_config.speech_config`, mientras que la referencia OpenAPI vigente muestra `structured_speech_config` dentro de `GenerationConfig`. La app envía primero la forma de la guía (`speech_config`) y, ante un HTTP 400, prueba una sola vez el nombre de la referencia (`structured_speech_config`). Ambas variantes comparten caché. No se pudo validar con una llamada real porque no había clave autorizada; si vas a producción, prueba ambos modelos TTS con tu proyecto y reporta el resultado.

### Nivel gratuito y precios

Importes oficiales estándar en **USD por millón de tokens**, consultados el 21/12/2026. La app incluye tarifas antes y después de 2027-01-01. El nivel gratuito existe para los cuatro modelos, pero es limitado y el contenido gratuito se usa para mejorar productos; no es ilimitado.

| Modelo | Entrada texto | Salida | Nota |
| --- | ---: | ---: | --- |
| `gemini-3.1-flash-lite` | $0.25 | $1.50 | Entrada de audio: $0.50/M; sin caché en nivel gratuito |
| `gemini-3.8-flash` | $0.75 | $3.75 | Hasta 2026-12-31; desde 2027-01-01: $1.50 / $7.50 |
| `gemini-3.8-flash-tts` | $0.50 | $9.00 (audio) | Hasta 2026-12-31; desde 2027: $1.00 / $18.00. Equivale a ~25 tokens de audio/segundo |
| `gemini-3.8-flash-lite-tts` | $0.50 | $6.00 (audio) | Hasta 2026-12-31; desde 2027: $1.00 / $12.00 |

La estimación local de TTS usa 25 tokens de audio por segundo y una aproximación de tokens de entrada (`caracteres/4`). Es una estimación, no una factura. Las tarifas de 2027 ya están publicadas oficialmente pero podrían cambiar. No se inventan precios para modelos no listados: se muestra “sin tarifa conocida”.

### Cómo activarla

1. En **Ajustes → Conexiones de IA**, proveedor principal “Google Gemini”.
2. Pega la clave en el campo de memoria; elige los modelos.
3. Marca **“Confirmo que mi proyecto Gemini no tiene facturación activada”** sólo si es cierto, o autoriza gasto en esta sesión.
4. **Probar conexión** manda una solicitud real mínima sin documentos; su consumo se registra.
5. Si usas el Worker, deja vacía la clave directa y configura URL + token del Worker.

## 2. DeepSeek

Fuentes oficiales consultadas:

- <https://api-docs.deepseek.com/>
- <https://api-docs.deepseek.com/quick_start/pricing/>
- <https://api-docs.deepseek.com/updates/>
- <https://api-docs.deepseek.com/guides/thinking_mode/>
- <https://api-docs.deepseek.com/guides/kv_cache/>

### Configuración vigente

- API base: `https://api.deepseek.com`
- Endpoint Chat Completions: `POST https://api.deepseek.com/chat/completions`
- Modelo V4.1 Flash: identificador `deepseek-flash`; el 2026-12-14 se actualizó a **DeepSeek-V4.1-Flash-1214**. “V4.1 Flash” es la versión del modelo, no un identificador separado.
- Otro modelo vigente: `deepseek-v4-pro` (`DeepSeek-V4-Pro-0813`, más caro).
- No usar `deepseek-chat` ni `deepseek-reasoner`: quedaron fuera del enum actual.

DeepSeek es **de pago**; la app no presupone cuota gratuita. Hay que marcar la autorización de gasto de sesión. Antes de activarlo, define presupuestos y límites en la plataforma DeepSeek.

### Cuerpo y razonamiento

```json
{
  "model": "deepseek-flash",
  "messages": [{"role": "user", "content": "Hola"}],
  "max_tokens": 8192,
  "stream": false,
  "thinking": {"type": "disabled"}
}
```

- `thinking.type` admite `enabled` / `disabled`. DeepSeek lo activa por defecto con esfuerzo alto; la app lo desactiva por defecto para respuestas directas y permite activarlo con esfuerzo `low`, `high` o `max` (`reasoning_effort`).
- Si se activa razonamiento, el contenido puede venir en `message.reasoning_content`; la app pide la respuesta final y no muestra la cadena de razonamiento.
- La temperatura/presencia no tienen efecto en modo razonamiento; la interfaz no las envía a DeepSeek.
- KV Cache es automático y de mejor esfuerzo; la respuesta reporta `prompt_cache_hit_tokens` y `prompt_cache_miss_tokens`.

### Precios oficiales (USD / millón de tokens, consultados 21/12/2026)

| Modelo | Periodo | Caché hit | Entrada miss | Salida |
| --- | --- | ---: | ---: | ---: |
| `deepseek-flash` | Peak | $0.006 | $0.30 | $1.20 |
| `deepseek-flash` | Off-peak | $0.003 | $0.15 | $0.60 |
| `deepseek-v4-pro` | Peak | $0.044 | $1.32 | $3.96 |
| `deepseek-v4-pro` | Off-peak | $0.022 | $0.66 | $1.98 |

Peak: 01:00–04:00 y 06:00–10:00 UTC, de lunes a viernes, excluyendo festivos públicos chinos. Off-peak es la mitad. La estimación local usa el calendario UTC pero **no** incluye festivos chinos ni ajustes automáticos por fecha; puede sobrestimar esos días. La app calcula con los tokens de caché reportados.

## 3. Proveedor compatible con OpenAI

En **Ajustes → Proveedor personalizado**:

- URL base HTTPS, por ejemplo `https://mi-proveedor.example/v1` (la app añade `/chat/completions`; también acepta que pegues la ruta completa).
- Clave, modelo, máximo de tokens, temperatura, timeout (5–300 s), streaming SSE opcional y precios opcionales de entrada/salida para la estimación.
- Se rechazan URLs con `http:`, credenciales embebidas, query o fragmento.
- Si el navegador no puede llamar por CORS, configura `CUSTOM_BASE_URL` y `CUSTOM_KEY` en el Worker; el navegador sólo habla con el Worker.

Ejemplo de streaming compatible:

```http
POST /chat/completions
Authorization: Bearer <clave>
Content-Type: application/json

{"model":"mi-modelo","messages":[{"role":"user","content":"Hola"}],"stream":true,"stream_options":{"include_usage":true}}
```

La app lee SSE `data: {...}` con `choices[0].delta.content` y el bloque final con `usage`. Si el proveedor ignora `stream` o responde JSON normal, también funciona. Para DeepSeek y compatibles, el parser tolera campos desconocidos; no se asume que `usage` de streaming tenga la misma forma en todos.

## 4. Cambio de proveedor, límites y costos

- **Principal y secundario** se eligen en Ajustes; con “Permitir cambio automático” se prueba el principal y después el secundario/otros modelos configurados. Sin esa casilla se usa sólo el principal.
- **Modelos por tarea**: chat/traducción, resúmenes/explicaciones, estudio y guion de podcast pueden tener proveedor/modelo propios; “Heredar” usa la prioridad general.
- Antes de cada ruta se aplica autorización: un modelo Gemini conocido con `freeProject` confirmado, o autorización de pago de la sesión. **Nunca** se pasa a DeepSeek/personalizado ni a un modelo Gemini no verificado si no está autorizado.
- Errores 401/403 no se reintentan y se muestran con mensaje comprensible. 429/5xx/red/timeout se reintentan hasta `maxRetries` (2 por defecto) con espera progresiva y `Retry-After` acotado. Una cancelación del usuario nunca reintenta.
- La caché de texto se indexa por proveedor/modelo/prompt/configuración; los segmentos TTS por cuerpo/modelo. Un acierto de caché no consume cuota de red local.
- El límite diario local se puede cambiar entre 1 y 10000; cuenta intentos de red (incluidos fallos) y no bloquea respuestas guardadas en caché. No es un control de facturación del proveedor.
- El panel de consumo muestra solicitudes de red, tokens, fallidas, caché, por proveedor/modelo, costo estimado e historial. Puedes borrar el historial local sin afectar el consumo real.

Para ocultar claves del navegador y añadir cuotas de servidor, sigue [CLOUDFLARE_WORKER.md](CLOUDFLARE_WORKER.md).
