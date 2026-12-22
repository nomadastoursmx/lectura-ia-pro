# Worker opcional de Cloudflare

El frontend funciona sin backend. El Worker sirve para dos cosas: **ocultar las claves de proveedor del navegador** y añadir **límites de solicitudes del lado del servidor**. Es un backend personal de un solo propietario, no un servicio multiusuario.

No se desplegó desde este entorno: falta una cuenta autorizada de Cloudflare. El código y la configuración están en `worker/`.

## 1. Requisitos

- Cuenta de Cloudflare con Workers habilitado.
- Node.js 24 y npx.
- Un token aleatorio largo para la app (mínimo 32 bytes; por ejemplo, generado con un gestor de contraseñas).
- Claves de proveedor que sólo se cargarán como *secretos* de Cloudflare.

## 2. Primer despliegue

Desde `worker/`:

```powershell
npx wrangler login
npx wrangler kv namespace create RATE_LIMIT
```

El comando de KV imprime un `id` (y posiblemente `preview_id`). Edita `worker/wrangler.toml` y descomenta:

```toml
[[kv_namespaces]]
binding = "RATE_LIMIT"
id = "ID_QUE_DEVOLVIO_WRANGLER"
```

Si no configuras KV, el límite funciona en memoria de cada aislante: sirve para desarrollo, pero se reinicia y no se comparte entre instancias. **Para producción se recomienda el namespace KV.** Incluso con KV, el límite es de mejor esfuerzo porque KV es eventualmente consistente; para un tope de gasto duro, configura presupuestos y cuotas en Google/DeepSeek/Cloudflare.

Carga los secretos (no los escribas en el TOML ni en Git):

```powershell
npx wrangler secret put ACCESS_TOKEN
npx wrangler secret put GEMINI_KEY
npx wrangler secret put DEEPSEEK_KEY
npx wrangler secret put CUSTOM_KEY
npx wrangler deploy
```

`CUSTOM_KEY` y `CUSTOM_BASE_URL` sólo son necesarios si usas un proveedor personalizado. Anota la URL que imprime Wrangler, por ejemplo `https://lectura-ai-pro-api.TU-SUBDOMINIO.workers.dev`.

## 3. Variables de `wrangler.toml`

```toml
[vars]
ALLOWED_ORIGIN = "https://nomadastoursmx.github.io"
GEMINI_UNBILLED = "false"
ALLOW_PAID = "false"
DAILY_REQUEST_LIMIT = "60"
RATE_LIMIT_PER_MINUTE = "12"
UPSTREAM_TIMEOUT_MS = "180000"
# CUSTOM_BASE_URL = "https://mi-proveedor.example/v1"
```

- `ALLOWED_ORIGIN`: origen exacto de la app, sin ruta ni barra final. Puedes separar varios orígenes con comas (por ejemplo, uno de producción y uno local). **No uses `*`.** Este valor NO es una URL completa con `/lectura-ai-pro/`; es `https://nomadastoursmx.github.io`.
- `GEMINI_UNBILLED`: pon `"true"` **sólo** si el proyecto Gemini no tiene facturación activada. El Worker no puede comprobarlo por ti. Aun así, el frontend debe marcar su casilla de sesión.
- `ALLOW_PAID`: `"false"` por defecto. Cualquier llamada a DeepSeek, proveedor personalizado o modelo Gemini fuera de la lista conocida requiere que el cuerpo pida `paid:true`, que el frontend haya autorizado gasto en esa sesión y que el Worker permita pago. Deja `"false"` si no quieres riesgo de cargos.
- `DAILY_REQUEST_LIMIT` y `RATE_LIMIT_PER_MINUTE`: límites de red por identidad (hash del token), no son cuotas de tokens ni facturas. El cuerpo y los errores tampoco consumen más de lo permitido.
- `UPSTREAM_TIMEOUT_MS`: entre 5 s y 300 s.
- `CUSTOM_BASE_URL`: HTTPS sin credenciales, query ni fragmento. El Worker le añade `/chat/completions`; nunca acepta una URL de proveedor enviada por el navegador. Si incluyes `/chat/completions` al final, se evita duplicarlo.

Después de cambiar variables, vuelve a desplegar: `npx wrangler deploy`.

## 4. Conectar la PWA

1. En **Ajustes → Worker opcional de Cloudflare** pega la URL HTTPS del Worker **sin `/api`** (la app también tolera que termine en `/api`).
2. Pega el mismo valor de `ACCESS_TOKEN` en “Token de acceso”.
3. Pulsa **Guardar ajustes**. El token vive sólo en memoria de esa sesión; al recargar hay que escribirlo de nuevo.
4. Pulsa **Probar conexión**. La prueba envía una petición real mínima y aparece en el panel de consumo.

Con Worker configurado, la PWA no usa las claves directas de Gemini/DeepSeek: manda `{provider, kind, model, body, paid, freeProject}` a `POST <worker>/api` con `Authorization: Bearer <ACCESS_TOKEN>`. El Worker:

- valida origen exacto, método, ruta, tamaño (500 kB) y campos permitidos;
- autentica el bearer con comparación en tiempo constante (SHA-256);
- limita solicitudes por identidad;
- aplica la compuerta gratuito/pago;
- reconstruye el payload permitido y llama a un destino fijo: Gemini `v1beta/interactions` o `v1/interactions`, DeepSeek `api.deepseek.com`, catálogo Gemini o `CUSTOM_BASE_URL` definido en el servidor;
- reenvía streaming SSE sin alterarlo y errores con CORS/Retry-After, sin registrar tokens, claves ni cuerpos;
- devuelve cabeceras `X-RateLimit-*` y `Vary: Origin`.

## 5. Rotación y seguridad operativa

- Guarda `ACCESS_TOKEN` y las claves sólo en un gestor de contraseñas. Rótalos si sospechas filtración: `npx wrangler secret put …` y actualiza el token en la app.
- No pongas secretos en `wrangler.toml`, `.env`, GitHub, capturas ni respaldos. `.gitignore` excluye `.dev.vars`, `.env`, `.wrangler` y logs.
- Restringe `ALLOWED_ORIGIN` a tu origen real. Un token filtrado permitiría consumir tu cuota; el límite diario y el de minuto reducen el impacto, pero no sustituyen la rotación ni los presupuestos del proveedor.
- El Worker no permite rutas arbitrarias, `tools`, imágenes, URLs de proveedor desde el cliente, `store:true` en Gemini ni más de dos hablantes TTS. Los campos desconocidos del sobre o del payload se rechazan.
- `console.warn` sólo registra `{event,provider,kind,model,status,code}` en errores upstream; los errores internos no imprimen secretos.

## 6. Probar en local

```powershell
cd worker
npx wrangler dev
```

Para desarrollo local, añade tu origen local a `ALLOWED_ORIGIN` (por ejemplo `http://127.0.0.1:4173`) separado por coma del origen de producción, y vuelve a probar. No dejes orígenes de desarrollo en producción si no los necesitas.

Las pruebas automatizadas del Worker (`tests/worker/worker.test.mjs`) simulan `fetch` y KV; no necesitan credenciales reales ni despliegan nada. Cubren CORS, bearer, validación, compuertas de pago, TTS, modelos, errores upstream, SSE y cuotas.

## 7. Solución de problemas

| Síntoma | Causa probable | Acción |
| --- | --- | --- |
| 403 `cors_denied` | `ALLOWED_ORIGIN` no coincide con el origen exacto | Corrige el valor (sin ruta), redeploy |
| 401 `unauthorized` | `ACCESS_TOKEN` ausente o distinto | Escribe el token en Ajustes y guarda |
| 503 `not_configured` | Falta secreto o variable | `wrangler secret put` / `[vars]`, redeploy |
| 403 `payment_blocked` | `ALLOW_PAID` o `GEMINI_UNBILLED` en false | No lo actives si no quieres pagar; usa Gemini gratuito y confirma proyecto sin facturación |
| 429 `backend_*_limit` | Cuota diaria/minuto del Worker | Espera, ajusta límites o revisa abuso; el frontend puede cambiar de ruta sólo si está autorizada |
| 429/5xx upstream | Cuota o caída del proveedor | El frontend reintenta de forma acotada; espera o cambia de modelo autorizado |
| Error CORS desde la PWA | Origen o URL del Worker incorrectos | Revisa `ALLOWED_ORIGIN` y que la URL no incluya `/api` duplicado |

No confíes sólo en el límite local del navegador: el frontend lo puede modificar el usuario. La defensa de servidor es este Worker más los presupuestos/cuotas del proveedor.
