import { ApiError } from './errors.js';
import { ensureAudio } from './config.js';
import { SYSTEM_PROMPT } from './prompt.js';

// Native Gemini audio input: the original recording is passed directly to the model.
export function createAudioProvider(config, fetchImpl = fetch) {
  return {
    async extract(input) {
      ensureAudio(config);
      try {
        const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.audioModel)}:generateContent`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.timeout),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.audioKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [
              { text: 'Escuchá esta cuenta y devolvé los movimientos con su importe y detalle en el JSON solicitado.' },
              // Android graba AAC en M4A/MP4. Gemini documenta audio/m4a.
              // Solo normalizamos el MIME; los bytes originales no se convierten.
              { inlineData: { mimeType: 'audio/m4a', data: input.audio.base64 } },
            ] }],
            generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 6000 },
          }),
        });
        if (!response.ok) {
          const errors = {
            400: ['AI_REQUEST_REJECTED', 'Gemini rechazó el audio o los parámetros (HTTP 400). Revisar el modelo de audio y el archivo M4A.'],
            401: ['AI_AUTH_FAILED', 'Gemini rechazó la clave de audio (HTTP 401). Revisar AUDIO_API_KEY o su configuración AI_* heredada.'],
            402: ['AI_INSUFFICIENT_BALANCE', 'Gemini informó saldo insuficiente (HTTP 402).'],
            403: ['AI_ACCESS_DENIED', 'Gemini denegó acceso al audio (HTTP 403). Revisar permisos y restricciones de la clave.'],
            404: ['AI_REQUEST_REJECTED', 'Gemini no encontró el modelo de audio (HTTP 404). Revisar AUDIO_MODEL.'],
            422: ['AI_REQUEST_REJECTED', 'Gemini rechazó los parámetros de audio (HTTP 422).'],
            429: ['AI_UNAVAILABLE', 'Gemini alcanzó su cuota o límite de solicitudes (HTTP 429).'],
          };
          const [code, message] = errors[response.status] || ['AI_UNAVAILABLE', `Gemini no pudo procesar el audio (HTTP ${response.status}).`];
          throw new ApiError([402, 429, 503].includes(response.status) ? 503 : 502, code, message);
        }
        const raw = await response.json();
        const candidate = raw.candidates?.[0];
        const text = candidate?.content?.parts?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('');
        if (candidate?.finishReason !== 'STOP' || !text)
          throw new ApiError(502, 'AI_INVALID_RESPONSE', 'La lectura del audio quedó incompleta.');
        try { return JSON.parse(text); }
        catch { throw new ApiError(502, 'AI_INVALID_RESPONSE', 'La IA devolvió un formato inválido.'); }
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (error.name === 'TimeoutError' || error.name === 'AbortError')
          throw new ApiError(504, 'AI_TIMEOUT', 'La lectura del audio demoró demasiado.');
        throw new ApiError(502, 'AI_UNAVAILABLE', 'No se pudo consultar al proveedor de audio.');
      }
    },
  };
}
