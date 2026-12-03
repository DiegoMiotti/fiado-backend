# Audio original

La rama `codex/cuenta-por-audio` acepta `audio` como alternativa exclusiva a `image` y `text` en `POST /api/v1/readings`.

```json
{"audio":{"mimeType":"audio/mp4","base64":"BYTES_ORIGINALES_EN_BASE64"},"clients":[]}
```

Máximo 2.000.000 bytes, Base64 canónico y cabecera MP4 `ftyp`. El límite del cuerpo JSON sigue en 4.000.000 bytes. El archivo no se almacena. La app Android graba AAC/MP4 a 96 kbps, hasta 60 segundos.

El servidor envía el audio directamente a Gemini mediante `inlineData` en `generateContent`, sin transcripción intermedia: [entrada de audio en Gemini](https://ai.google.dev/gemini-api/docs/generate-content/audio). El prompt pide separar cargos, pagos y saldos y preservar la descripción en `detalle`. La validación de resultados, total, autenticación y cuota son los existentes.

Configurar `AUDIO_API_KEY` y `AUDIO_MODEL` en el servidor; elegir un modelo habilitado para entrada de audio y salida JSON. La clave se envía en `x-goog-api-key` al dominio fijo de Gemini. El proveedor de fotos/texto mantiene sus variables `AI_*`. Sin configuración de audio, se devuelve `503 AUDIO_NOT_CONFIGURED` antes de consumir cuota.

Si `AI_BASE_URL` ya usa el dominio oficial `generativelanguage.googleapis.com`, se pueden reutilizar `AI_API_KEY` y `AI_MODEL` omitiendo las variables `AUDIO_*`, siempre que el modelo acepte audio. Las claves de otros proveedores no se reutilizan.

Ejemplo hablado: «Demo A me debe 4000 de la cerveza más 300 de las salchichas». Se esperan dos cargos para Demo A, con detalles «cerveza» y «salchichas» y total calculado 4300. Un importe ambiguo debe volver nulo con revisión y advertencia, sin completar cifras.

Validación local: `node --test` y `npm run check`. Las pruebas usan un proveedor simulado; no verifican la interpretación de una grabación real. El despliegue y la prueba real requieren configurar las variables y un token de teléfono autorizado.

## Compatibilidad MIME con Gemini

Android sigue enviando `audio/mp4`: AAC dentro de un archivo `.m4a` generado por MediaRecorder. El adaptador nativo cambia únicamente el MIME de `inlineData` a `audio/m4a`, el formato documentado por Gemini para este contenedor. La cadena base64 y los bytes originales se conservan exactamente; no hay transcodificación, transcripción local ni cambio del contrato Android.

Fuentes verificadas el 15/10/2026:
- https://ai.google.dev/gemini-api/docs/generate-content/audio (M4A y generateContent)
- https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite (entrada de audio y salida estructurada)

## Comprobar configuración sin consumo

`npm run check:audio-config` carga el `.env` local y comprueba la presencia de clave y modelo de audio y los requisitos generales de configuración. No hace solicitudes de red. Imprime únicamente el nombre del modelo, indicadores de configuración y el modo de conexión; nunca claves ni tokens. No pegar secretos en comandos, commits ni capturas.

Si fotos ya usan Gemini oficial, se heredan `AI_API_KEY` y `AI_MODEL`. Para fijar el modelo de audio de manera independiente, configurar `AUDIO_MODEL=gemini-3.5-flash-lite`. Se puede mantener la clave heredada sin duplicarla. Si fotos usan otro proveedor, hace falta una clave Gemini explícita en `AUDIO_API_KEY`. La disponibilidad, permisos, restricciones y cuota efectiva de esa clave requieren verificación en el panel de Google; la comprobación offline no los demuestra.

Después del despliegue autorizado, `GET /api/health` debe informar `version: "0.2.0"`, `capabilities.audio: true`, `audio_configured: true` y el SHA `commit` cuando Vercel expone `VERCEL_GIT_COMMIT_SHA`. Si `commit` es null, comprobar el commit en el panel de Vercel o configurar `APP_COMMIT_SHA` con el SHA aprobado. Los indicadores no prueban conectividad, saldo ni interpretación real.

Los errores de Gemini distinguen formato/parámetros (400/422), clave (401), permisos (403), modelo (404), saldo (402) y cuota (429), sin mostrar el cuerpo del proveedor. No hay reintentos automáticos.
