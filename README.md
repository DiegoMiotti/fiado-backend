# Fiado Backend

API privada para convertir una foto, un texto o un audio de fiados en una propuesta de clientes, movimientos y totales, que el usuario revisa en Fiado Android.

## Estado

El 3 de diciembre de 2026, [producción](https://fiado-backend.vercel.app/api/health) informó versión **0.2.0**, commit `20b5a1ad95f5fa790671813eaedbd7de2af067ee` de `master` y audio configurado. El backend corre en Node.js 24 y solo usa módulos nativos. Las 28 pruebas locales utilizan servicios simulados. La consulta de salud verifica la configuración que carga el servidor. La calidad de una lectura real desde Android queda fuera de esa comprobación.

## Arquitectura

```mermaid
flowchart TD
    A[Fiado Android] -->|HTTPS · token y foto, texto o audio| V[Función Vercel]
    V --> H[Autenticar y validar entrada]
    H --> Q[Reservar cuota]
    Q <-->|Contadores de uso| R[(Upstash Redis)]
    Q -->|Foto o texto| P[Proveedor Chat Completions]
    Q -->|Audio original AAC/MP4| G[Gemini generateContent]
    P --> B[Validar movimientos y calcular totales]
    G --> B
    H -->|Catálogo opcional de clientes| B
    B -->|Propuesta para revisión| A
```

El catálogo opcional se usa dentro del backend para buscar coincidencias. El proveedor recibe el contenido de la lectura, que puede incluir nombres. Cada resultado lleva `requiere_confirmacion: true`. El usuario revisa los movimientos y el total antes de aplicarlos en Android.

## Ejecutar localmente

```sh
npm ci
cp .env.example .env
npm run token
# Repetir para generar la credencial del segundo teléfono.
# Editar .env: hashes en APP_TOKENS_JSON y una AI_API_KEY de desarrollo para foto/texto.
npm start
```

`npm run token` genera un token privado y su SHA-256. Guardar el token en el teléfono; poner solo el hash en `APP_TOKENS_JSON`, por ejemplo `{"equipo-a":"<hash>","equipo-b":"<hash>"}`. Nunca subir `.env`, tokens ni claves. Para revocar un teléfono, quitar o cambiar su hash y reiniciar el servidor o volver a desplegar.

```sh
curl http://localhost:3000/api/health
curl http://localhost:3000/api/v1/readings \
  -H "Authorization: Bearer $FIADO_DEVICE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"text":"Demo A: lunes tarde 13.000","clients":[{"id":"local-1","name":"Cliente de prueba A","aliases":["Demo A"]}]}'
```

La variable `FIADO_DEVICE_TOKEN` en el ejemplo es la credencial del teléfono, no la clave de DeepSeek. El modo `text` también consulta IA; permite enviar una transcripción producida por OCR externo o probar sin foto. No hay un motor OCR local incluido.

## Vercel

1. Importar este repositorio en Vercel, preset **Other**, Node.js **24.x**; no hace falta un framework ni build command.
2. Crear un Redis REST de Upstash y configurar `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`. No usar una URL `redis://`.
3. Agregar `APP_TOKENS_JSON`, `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_VISION_ENABLED`, `MONTHLY_REQUEST_LIMIT` y `MINUTE_REQUEST_LIMIT` desde `.env.example` en las variables del entorno elegido.
   Para audio, configurar `AUDIO_API_KEY` y `AUDIO_MODEL` de Gemini o usar la herencia documentada en la [guía de audio](docs/AUDIO.md). En Production, configurar los secretos en Vercel. Usar credenciales distintas para desarrollo.
4. Desplegar y verificar `/api/health`. Un health correcto comprueba que carga la configuración; no comprueba conectividad ni saldo del proveedor/Redis. Probar una lectura autorizada antes de usarla.
5. Configurar la URL HTTPS en Android. Si Vercel tiene Deployment Protection habilitado para ese entorno, resolver el acceso antes de conectar la app; el token de Fiado no sustituye esa protección.

El límite es global: por defecto 150 intentos de lectura al mes entre ambos teléfonos, con 3 por minuto por credencial. El mes usa la zona de Buenos Aires. Redis reserva ambas cuotas de forma atómica entre instancias de Vercel. Si Redis falla, no se llama a IA. Los intentos ya reservados cuentan aunque el proveedor falle, porque un timeout puede haber generado consumo. Los rechazos de autenticación o validación no consumen cuota.

En desarrollo sin Redis, las cuotas quedan en memoria y se reinician con el proceso. **Producción exige Redis**. La cuota limita solicitudes, no un importe exacto en dinero: configurar también controles de gasto en el proveedor si están disponibles. No hay reintentos automáticos ni fallback a otro proveedor que duplique consumo.

La solicitud JSON debe ser de hasta 4.000.000 bytes; la imagen decodificada, hasta 2.800.000 bytes, y el audio AAC/MP4, hasta 2.000.000 bytes. Comprimir del lado de Android antes de base64. Admitidos JPEG, PNG y WebP. No se aceptan URLs de imágenes. `vercel.json` configura la función con 60 segundos; la IA tiene timeout de 45 segundos y Redis de 5.

## Proveedor intercambiable

Por defecto: `AI_PROVIDER=deepseek`, `AI_BASE_URL=https://api.deepseek.com`, `AI_MODEL=deepseek-flash`, `AI_VISION_ENABLED=true`. La documentación de visión consultada el 14/10/2026 describe imágenes en Chat Completions mediante `image_url`.

Para otro servicio: `AI_PROVIDER=compatible`, modificar `AI_BASE_URL`, `AI_API_KEY` y `AI_MODEL`, y verificar visión antes de habilitar `AI_VISION_ENABLED=true`. Debe aceptar `/chat/completions`, `response_format: {type: "json_object"}`, `max_tokens`, bloques `image_url` y `finish_reason: "stop"`. Los proveedores que usan otro protocolo necesitan un adaptador en `src/provider.js`; cambiar solo la URL no alcanza. Probar el nuevo modelo con anotaciones conocidas antes de usarlo.

Los créditos de un editor o servicio intermediario no necesariamente sirven en la API oficial de DeepSeek. Usar la clave y endpoint del servicio donde se tenga saldo; nunca credenciales de GitHub/Copilot como `AI_API_KEY`.

## Privacidad y acceso

- Dos tokens personales aprovisionados manualmente. No hay registro público ni token incrustado en el APK.
- El servidor solo conserva contadores de uso en Redis, ninguna foto, grabación, transcripción ni agenda.
- La foto, grabación o transcripción se envía al proveedor seleccionado y está sujeta a su política de datos. Los nombres de la hoja forman parte de ese contenido.
- La lista `clients` se usa localmente en el servidor para coincidencias exactas normalizadas; no se envía a IA. Enviar solo IDs, nombres y apodos, no teléfonos.
- No se registran cuerpos, tokens, claves ni respuestas del proveedor. Revisar también la configuración de observabilidad del hosting.
- Respuestas sin caché. CORS no se habilita: el cliente previsto es Android nativo.

## Contrato y validación

Ver [contrato de la API](docs/API.md), [OpenAPI](docs/openapi.json) e [integración Android](docs/ANDROID.md).

```sh
npm run check
npm test
```

28 pruebas cubren solicitudes HTTP, autenticación, validación, lectura incompleta, importes dudosos, pagos/saldos, homónimos, cuotas compartidas, fallos de Redis y proveedor, y configuración de producción. CI ejecuta los mismos controles.

## Fuentes técnicas

- https://api-docs.deepseek.com/guides/vision/
- https://vercel.com/docs/functions/runtimes/node-js
- https://vercel.com/docs/functions/limitations
- https://upstash.com/docs/redis/features/restapi

## Licencia

El código se distribuye bajo la [licencia MIT](LICENSE).
