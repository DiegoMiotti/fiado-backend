# Audio original

La rama `codex/cuenta-por-audio` acepta `audio` como alternativa exclusiva a `image` y `text` en `POST /api/v1/readings`.

```json
{"audio":{"mimeType":"audio/mp4","base64":"BYTES_ORIGINALES_EN_BASE64"},"clients":[]}
```

Máximo 2.000.000 bytes, Base64 canónico y cabecera MP4 `ftyp`. El límite del cuerpo JSON sigue en 4.000.000 bytes. El archivo no se almacena. La app Android graba AAC/MP4 a 96 kbps, hasta 60 segundos.

El servidor envía el audio directamente a Gemini mediante `inlineData` en `generateContent`, sin transcripción intermedia: [entrada de audio en Gemini](https://ai.google.dev/gemini-api/docs/generate-content/audio). El prompt pide separar cargos, pagos y saldos y preservar la descripción en `detalle`. La validación de resultados, total, autenticación y cuota son los existentes.

Configurar `AUDIO_API_KEY` y `AUDIO_MODEL` en el servidor; elegir un modelo habilitado para entrada de audio y salida JSON. La clave se envía en `x-goog-api-key` al dominio fijo de Gemini. El proveedor de fotos/texto mantiene sus variables `AI_*`. Sin configuración de audio, se devuelve `503 AUDIO_NOT_CONFIGURED` antes de consumir cuota.

Si `AI_BASE_URL` ya usa el dominio oficial `generativelanguage.googleapis.com`, se pueden reutilizar `AI_API_KEY` y `AI_MODEL` omitiendo las variables `AUDIO_*`, siempre que el modelo acepte audio. Las claves de otros proveedores no se reutilizan.

Ejemplo hablado: «Leo me debe 4000 de la cerveza más 300 de las salchichas». Se esperan dos cargos para Leo, con detalles «cerveza» y «salchichas» y total calculado 4300. Un importe ambiguo debe volver nulo con revisión y advertencia, sin completar cifras.

Validación local: `node --test` y `npm run check`. Las pruebas usan un proveedor simulado; no verifican la interpretación de una grabación real. El despliegue y la prueba real requieren configurar las variables y un token de teléfono autorizado.
