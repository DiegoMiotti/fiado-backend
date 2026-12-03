<div align="center">

# Fiado · Backend API

**API serverless *zero-dependencies* en Node.js 24 para digitalizar fotos, audios o texto de cuentas corrientes ("fiados") con cálculo financiero determinístico y cuotas atómicas en Redis**

[![Node.js](https://img.shields.io/badge/Node.js-24%20(Zero%20Deps)-339933?logo=node.js&logoColor=white)](package.json)
[![Vercel](https://img.shields.io/badge/Vercel-Serverless-000000?logo=vercel&logoColor=white)](vercel.json)
[![Upstash Redis](https://img.shields.io/badge/Upstash%20Redis-Lua%20Atomic%20Quota-00E9A3?logo=redis&logoColor=black)](src/quota.js)
[![OpenAPI](https://img.shields.io/badge/OpenAPI-3.0.3-6BA539?logo=openapiinitiative&logoColor=white)](docs/openapi.json)
[![API checks](https://github.com/DiegoMiotti/fiado-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/DiegoMiotti/fiado-backend/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Cliente Android](https://img.shields.io/badge/Cliente%20Android-fiado--app-3DDC84?logo=android&logoColor=black)](https://github.com/DiegoMiotti/fiado-app)

[El problema](#el-problema-y-la-soluci%C3%B3n) · [Arquitectura](#arquitectura-y-flujo-de-datos) · [Decisiones técnicas](#decisiones-t%C3%A9cnicas-y-trade-offs) · [Seguridad](#seguridad-y-privacidad) · [Contrato HTTP](#contrato-http) · [Ejecución y despliegue](#ejecuci%C3%B3n-local-y-despliegue) · [Testing y CI](#testing-y-ci)

</div>

---

> **Ecosistema del sistema:** Este repositorio implementa el backend HTTP desplegado en producción ([`fiado-backend.vercel.app`](https://fiado-backend.vercel.app/api/health), versión `0.2.0`). El cliente móvil nativo reside en **[DiegoMiotti/fiado-app](https://github.com/DiegoMiotti/fiado-app)**.

## El problema y la solución

En comercios de cercanía que trabajan con cuenta corriente ("fiado"), cobrar implica revisar anotaciones en papel o notas de voz, separar compras de pagos, sumar saldos anteriores y enviar el detalle al cliente. **Fiado Backend** automatiza esa digitalización a través de una API privada y segura, sin delegar decisiones financieras a un modelo de IA.

La premisa de diseño es estricta: **la IA solo extrae estructura; nunca calcula cuánto se cobra ni confirma operaciones por su cuenta.**

- **Zero dependencies en producción:** Implementado íntegramente con módulos nativos de Node.js 24 (`node:http`, `node:crypto`, `fetch` nativo y `node:test`), sin `node_modules` de terceros en runtime, reduciendo superficie de ataque y arranque en frío en Vercel.
- **Multimodal e intercambiable:** Acepta foto (`image`), audio grabado en el teléfono (`audio`) o transcripción (`text`). Foto y texto utilizan un proveedor OpenAI-compatible (`/chat/completions`, DeepSeek por defecto) y el audio original AAC/MP4 viaja directo a Gemini (`generateContent`).
- **Control atómico de costos y cuotas:** Un script Lua en Upstash Redis reserva el límite mensual global y la tasa por minuto de forma atómica antes de llamar a IA, con política *fail-closed* si Redis no responde en producción.
- **Privacidad sin estado (*stateless*):** El servidor solo persiste contadores de uso en Redis. No almacena fotos, grabaciones, transcripciones ni agendas de clientes.

---

## Arquitectura y flujo de datos

```mermaid
flowchart TD
    subgraph Client["Cliente Móvil"]
        APP["Fiado Android (fiado-app)"]
    end

    subgraph Edge["Entrada Serverless · Vercel / Node.js 24"]
        EP["api/index.js · src/server.js"]
        AUTH["auth.js · Bearer SHA-256 (timingSafeEqual)"]
        VAL["validation.js · Límites, Base64 y Magic Bytes"]
        EP --> AUTH --> VAL
    end

    subgraph Quota["Control de Cuotas"]
        Q["quota.js · Script Lua atómico"]
        RED[("Upstash Redis REST (Prod)\no Memoria (Dev)")]
        Q <-->|"EVAL mes AR + minuto/token"| RED
    end

    subgraph AI["Proveedores IA (HTTPS, sin redirects, 45s timeout)"]
        CHAT["provider.js · Chat Completions (Foto o Texto)"]
        GEM["audio-provider.js · Gemini generateContent (Audio M4A)"]
    end

    subgraph Domain["Dominio Determinístico (Sin IA)"]
        RES["result.js · Esquema estricto + Saldo + Cargos - Pagos\n+ Matching exacto normalizado"]
    end

    APP -->|"HTTPS · Bearer Token + Foto / Audio / Texto"| EP
    VAL --> Q
    Q -->|"Foto o Texto"| CHAT
    Q -->|"Audio AAC/MP4 original"| GEM
    CHAT --> RES
    GEM --> RES
    VAL -.->|"Catálogo opcional (solo matching local)"| RES
    RES -->|"Propuesta JSON (requiere_confirmacion: true)"| APP
```

### Mapa de módulos principales

| Componente | Responsabilidad | Código |
|---|---|---|
| Entrypoints HTTP | Adaptador serverless Vercel (`maxDuration: 60s`) y servidor HTTP local con timeouts acotados | [`api/index.js`](api/index.js) · [`src/server.js`](src/server.js) · [`vercel.json`](vercel.json) |
| Handler central | Enrutamiento (`/api/health`, `/api/v1/readings`), headers de seguridad, `X-Request-Id` e inyección de dependencias | [`src/app.js`](src/app.js) |
| Autenticación | Verificación de tokens Bearer mediante hash SHA-256 y comparación constante (`timingSafeEqual`) | [`src/auth.js`](src/auth.js) |
| Validación binaria y de esquema | Límite de cuerpo (`4 MB`), Base64 canónico, *magic bytes* (`JPEG`, `PNG`, `WebP`, `MP4 ftyp`) y exclusión mutua | [`src/validation.js`](src/validation.js) |
| Cuotas atómicas | Reserva conjunta mensual (`America/Argentina/Buenos_Aires`) y por minuto vía Lua en Upstash Redis | [`src/quota.js`](src/quota.js) |
| Adaptador Chat Completions | Cliente HTTPS para foto/texto (DeepSeek o `compatible`), timeout `45s` y errores upstream saneados | [`src/provider.js`](src/provider.js) |
| Adaptador nativo de audio | Envío directo de audio AAC/MP4 a Gemini `generateContent` con MIME `audio/m4a` sin transcodificación | [`src/audio-provider.js`](src/audio-provider.js) |
| Dominio determinístico | Validación de salida IA, cálculo `saldo_anterior + cargos - pagos`, bloqueo *fail-safe* y matching normalizado | [`src/result.js`](src/result.js) |
| Configuración y prompt | Validación estricta de entorno, herencia de credenciales Gemini y prompt resistente a inyección | [`src/config.js`](src/config.js) · [`src/prompt.js`](src/prompt.js) |

---

## Decisiones técnicas y trade-offs

| Decisión | Cómo funciona | Por qué se eligió así |
|---|---|---|
| **Cero dependencias externas en producción** | `package.json` no declara `dependencies` ni `devDependencies`; todo corre sobre la librería estándar de Node.js 24. | Elimina riesgos de cadena de suministro, simplifica auditorías, acelera CI/CD y evita sobrecarga de bundle en funciones serverless. |
| **Cálculo financiero determinístico y *fail-safe*** | El prompt prohíbe al LLM sumar. [`buildResult`](src/result.js) exige enteros positivos (`<= 999.999.999`), resta `pago` y deja `total_calculado: null` ante cualquier duda, advertencia, saldo duplicado o ausencia de movimientos. | Los modelos de lenguaje pueden leer bien los renglones y equivocarse al sumar. Bloquear el total obliga a revisión humana en la app antes de cobrar. |
| **Cuotas atómicas en Redis con *fail-closed*** | [`createQuota`](src/quota.js) ejecuta un script `EVAL` Lua que evalúa y descuenta en un paso la cuota mensual global y la de minuto por credencial. Si Redis falla en producción, devuelve `503 QUOTA_UNAVAILABLE`. | En serverless concurren múltiples instancias; comprobar y luego incrementar generaría *race conditions*. Fallar cerrado protege el saldo de API ante caídas de Redis. |
| **Audio directo a Gemini sin transcodificación** | [`createAudioProvider`](src/audio-provider.js) conserva los bytes AAC/MP4 enviados por Android y normaliza solo el MIME a `audio/m4a` en `inlineData`. | Evita dependencias pesadas como `ffmpeg` en serverless y preserva la calidad original de la grabación de voz sin latencia ni pasos de transcripción intermedios. |
| **Validación por *magic bytes* antes de cuota/IA** | [`validateRequest`](src/validation.js) verifica Base64 canónico y cabeceras reales de archivo antes de consultar Redis o proveedores. | Descarta archivos corruptos, truncados o falsos en milisegundos con HTTP `400`/`413` sin gastar cuota mensual ni créditos del proveedor. |
| **Cero reintentos automáticos y errores saneados** | [`provider.js`](src/provider.js) y [`audio-provider.js`](src/audio-provider.js) mapean códigos HTTP upstream (`401`, `402`, `403`, `404`, `429`) sin reenviar cuerpos del proveedor ni reintentar en bucle. | Un timeout o error 5xx puede haber generado consumo en el proveedor; reintentar duplicaría costos y reenviar respuestas crudas podría filtrar contenido de la hoja. |

---

## Seguridad y privacidad

- **Credenciales por dispositivo sin registro público:** `npm run token` genera un token aleatorio de 32 bytes y su digest SHA-256. Solo el hash se guarda en `APP_TOKENS_JSON`; para revocar un teléfono basta quitar su hash y redesplegar.
- **Mínima exposición de datos de clientes:** La lista opcional `clients` (hasta 300 entradas con `id`, `name` y `aliases`, sin teléfonos) se procesa únicamente en [`src/result.js`](src/result.js) para coincidencias exactas normalizadas (sin tildes, mayúsculas ni separadores). **Nunca se envía al proveedor de IA.**
- **Contenido sujeto al proveedor elegido:** La foto, grabación o texto enviado en la lectura viaja al proveedor de IA configurado y queda sujeto a su política de datos. El backend no guarda copias ni registra cuerpos, tokens, claves o respuestas en logs.
- **Transporte y cabeceras endurecidas:** Validación estricta de URLs HTTPS sin credenciales ni query en `AI_BASE_URL` y Redis; `fetch` saliente con `redirect: 'error'`; respuestas con `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` y sin CORS habilitado (API destinada exclusivamente a cliente nativo).

---

## Contrato HTTP

- **`GET /api/health`**: verifica que la configuración del servidor carga correctamente (`200 OK`) e informa `version`, `commit` (SHA o `null`), `capabilities` (`image`, `text`, `audio`) y `audio_configured`. No realiza llamadas externas ni expone secretos.
- **`POST /api/v1/readings`**: requiere `Authorization: Bearer <token>` y `Content-Type: application/json`. Acepta exactamente uno de `image`, `audio` o `text`, más `clients` opcional.
- **Límites de entrada:** JSON total `<= 4.000.000` bytes; imagen `JPEG`/`PNG`/`WebP` decodificada `<= 2.800.000` bytes (sin URLs externas); audio `AAC`/`MP4` (`ftyp`) `<= 2.000.000` bytes; `text` `<= 12.000` caracteres; `clients` `<= 300` elementos.

<details>
<summary>Ver ejemplo de request/response JSON y tabla de códigos de error HTTP</summary>

**Request (`text` con catálogo de ejemplo):**
```json
{
  "text": "Demo A: lunes tarde 13.000",
  "clients": [
    { "id": "local-1", "name": "Cliente de prueba A", "aliases": ["Demo A"] }
  ]
}
```

**Response (`200 OK`):**
```json
{
  "request_id": "uuid",
  "moneda": "ARS",
  "unidad": "pesos_enteros",
  "requiere_confirmacion": true,
  "clientes": [
    {
      "cliente": "Demo A",
      "cliente_requiere_revision": false,
      "coincidencia": {
        "estado": "coincidencia_exacta",
        "candidatos": [{ "id": "local-1", "name": "Cliente de prueba A" }]
      },
      "operaciones": [
        {
          "tipo": "cargo",
          "referencia": "lunes tarde",
          "detalle": null,
          "importe": 13000,
          "requiere_revision": false
        }
      ],
      "total_calculado": 13000,
      "requiere_revision": true,
      "advertencias": []
    }
  ],
  "advertencias": []
}
```

**Códigos de error:**

| HTTP | Códigos habituales | Significado / Acción |
|---|---|---|
| `400` | `INVALID_REQUEST`, `INVALID_JSON` | Payload malformado o firma de imagen/audio inválida |
| `401` | `UNAUTHORIZED` | Token Bearer ausente, malformado o no registrado |
| `404` / `405` | `NOT_FOUND`, `METHOD_NOT_ALLOWED` | Ruta inexistente o método HTTP incorrecto |
| `413` | `BODY_TOO_LARGE`, `IMAGE_TOO_LARGE`, `AUDIO_TOO_LARGE` | Supera el límite de 4 MB / 2,8 MB / 2 MB |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Requiere `Content-Type: application/json` |
| `429` | `RATE_LIMIT`, `MONTHLY_LIMIT` | Límite por minuto (`Retry-After: 60`) o mensual agotado |
| `502` | `AI_UNAVAILABLE`, `AI_INVALID_RESPONSE`, `AI_AUTH_FAILED`, `AI_REQUEST_REJECTED` | Error o respuesta incompleta/inválida del proveedor IA |
| `503` | `SERVER_NOT_CONFIGURED`, `AI_NOT_CONFIGURED`, `AUDIO_NOT_CONFIGURED`, `VISION_DISABLED`, `QUOTA_UNAVAILABLE`, `AI_INSUFFICIENT_BALANCE` | Falta configuración, saldo agotado o Redis caído |
| `504` | `AI_TIMEOUT` | El proveedor excedió los 45 segundos configurados |

</details>

Especificación completa en [`docs/API.md`](docs/API.md), [`docs/openapi.json`](docs/openapi.json), [`docs/AUDIO.md`](docs/AUDIO.md) y [`docs/ANDROID.md`](docs/ANDROID.md).

---

## Ejecución local y despliegue

### Requisitos
- **Node.js 24.x** (especificado en [`package.json`](package.json))

### Levantar en local

```sh
npm ci
cp .env.example .env
npm run token
# Repetir `npm run token` para un segundo dispositivo.
# Editar `.env`: pegar los hashes SHA-256 en APP_TOKENS_JSON y configurar AI_API_KEY (y AUDIO_* si se prueba audio).
npm start
```

> En desarrollo local sin Upstash Redis, las cuotas se guardan en memoria y se reinician al detener el proceso. **En producción Redis es obligatorio.**

**Probar endpoints localmente:**
```sh
curl http://localhost:3000/api/health

curl http://localhost:3000/api/v1/readings \
  -H "Authorization: Bearer $FIADO_DEVICE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text":"Demo A: lunes tarde 13.000","clients":[{"id":"local-1","name":"Cliente de prueba A","aliases":["Demo A"]}]}'
```
*(Nota: `FIADO_DEVICE_TOKEN` es la credencial generada para el teléfono, no la clave de la API de IA. El modo `text` también consulta al proveedor de IA; no incluye OCR local).*

<details>
<summary>Despliegue en Vercel y configuración de proveedores de IA</summary>

1. **Importar el proyecto en Vercel:** usar preset **Other** y runtime **Node.js 24.x** (no requiere framework ni build command). [`vercel.json`](vercel.json) define `maxDuration: 60` segundos y los rewrites hacia `/api/index`.
2. **Configurar Upstash Redis (REST):** crear una base en Upstash y cargar `UPSTASH_REDIS_REST_URL` (HTTPS, nunca `redis://`) y `UPSTASH_REDIS_REST_TOKEN`.
3. **Configurar variables de entorno (`.env.example`):**
   - Seguridad y cuotas: `APP_TOKENS_JSON`, `MONTHLY_REQUEST_LIMIT` (default `150` global al mes entre dispositivos en zona horaria de Buenos Aires) y `MINUTE_REQUEST_LIMIT` (default `3` por minuto por credencial).
   - Foto/Texto (`AI_*`): por defecto `AI_PROVIDER=deepseek`, `AI_BASE_URL=https://api.deepseek.com`, `AI_MODEL=deepseek-flash`, `AI_VISION_ENABLED=true`, `AI_TIMEOUT_MS=45000`.
   - Proveedor alternativo: usar `AI_PROVIDER=compatible` con una API que soporte `/chat/completions`, `response_format: {type: "json_object"}`, `max_tokens`, bloques `image_url` y `finish_reason: "stop"`. Nunca usar credenciales de editores/Copilot como `AI_API_KEY`.
   - Audio (`AUDIO_*`): configurar `AUDIO_API_KEY` y `AUDIO_MODEL` de Gemini (p. ej. `gemini-3.5-flash-lite`). Si `AI_BASE_URL` ya apunta a `generativelanguage.googleapis.com`, el audio hereda `AI_API_KEY` y `AI_MODEL` salvo que se sobrescriban.
4. **Verificar sin consumir cuota:** ejecutar `npm run check:audio-config` en local (sin red ni impresión de secretos) y revisar `GET /api/health` tras el despliegue. Si Vercel usa *Deployment Protection*, habilitar el acceso antes de conectar la app Android.

</details>

---

## Testing y CI

```sh
npm run check   # Verifica sintaxis ESM de todos los .js con `node --check`
npm test        # Ejecuta la suite completa con `node --test`
```

- **28 pruebas automatizadas y determinísticas** (~200 ms, sin llamadas externas ni consumo de saldo usando inyección de dependencias):
  - [`test/api.test.js`](test/api.test.js) (**17 pruebas**): flujo HTTP completo, autenticación SHA-256, validación de firmas JPEG/PNG/WebP y Base64, matching de clientes y homónimos, aritmética y casos borde (`total_calculado: null`), cuotas Lua en Redis, cambio de mes argentino, política *fail-closed* y saneo de errores del proveedor.
  - [`test/audio.test.js`](test/audio.test.js) (**11 pruebas**): validación de contenedor MP4 (`ftyp`), conservación exacta de bytes con MIME `audio/m4a` hacia Gemini, herencia de credenciales, rechazo `503 AUDIO_NOT_CONFIGURED` previo a cuota, regresión de fotos/texto y reporte de capacidades en `/api/health`.
- **Integración Continua:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) ejecuta `npm ci`, `npm run check` y `npm test` sobre Node.js 24 en cada `push` y `pull_request`.
- **Alcance de verificación:** `/api/health` y las pruebas locales validan contratos, lógica y configuración con proveedores simulados; la calidad real de extracción sobre fotos o audios en producción se valida desde [Fiado Android](https://github.com/DiegoMiotti/fiado-app).

---

## Documentación y licencia

- **Documentación interna:** [Contrato de la API](docs/API.md) · [OpenAPI 3.0.3](docs/openapi.json) · [Guía de audio](docs/AUDIO.md) · [Integración Android](docs/ANDROID.md) · [Diagnóstico de audio](docs/DIAGNOSTICO_AUDIO.md)
- **Fuentes técnicas externas:** [DeepSeek Vision](https://api-docs.deepseek.com/guides/vision/) · [Gemini Audio](https://ai.google.dev/gemini-api/docs/generate-content/audio) · [Vercel Node.js Runtime & Limits](https://vercel.com/docs/functions/runtimes/node-js) · [Upstash Redis REST](https://upstash.com/docs/redis/features/restapi)
- **Licencia:** Distribuido bajo la [licencia MIT](LICENSE).
