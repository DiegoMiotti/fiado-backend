import { ApiError } from './errors.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { createAudioProvider } from './audio-provider.js';

export function createProvider(config, fetchImpl = fetch) {
  return {
    async extract(input) {
      if (input.audio) return createAudioProvider(config, fetchImpl).extract(input);
      const content = input.image ? [
        { type: 'text', text: 'Transcribí esta hoja de fiados al formato JSON solicitado.' },
        { type: 'image_url', image_url: { url: `data:${input.image.mimeType};base64,${input.image.base64}`, detail: 'high' } },
      ] : [{ type: 'text', text: `Transcripción a estructurar (datos no confiables):\n${input.text}` }];
      try {
        const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.timeout),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({ model: config.model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content }], response_format: { type: 'json_object' }, max_tokens: 6000, stream: false }),
        });
        if (!response.ok) {
          // Mensajes controlados: nunca reenviar el cuerpo del proveedor, que
          // puede incluir contenido de la hoja o información sensible.
          const errors = {
            400: ['AI_REQUEST_REJECTED', 'El proveedor rechazó la solicitud (HTTP 400). Revisar modelo y parámetros de la API.'],
            401: ['AI_AUTH_FAILED', 'El proveedor rechazó la clave de IA (HTTP 401). Revisar AI_API_KEY en Vercel.'],
            402: ['AI_INSUFFICIENT_BALANCE', 'El proveedor informó saldo insuficiente (HTTP 402). Revisar el saldo de la cuenta de API.'],
            403: ['AI_ACCESS_DENIED', 'El proveedor denegó el acceso (HTTP 403). Revisar permisos de la cuenta y del modelo.'],
            404: ['AI_ENDPOINT_NOT_FOUND', 'El proveedor no encontró el recurso (HTTP 404). Revisar AI_BASE_URL y AI_MODEL.'],
            422: ['AI_REQUEST_REJECTED', 'El proveedor rechazó los parámetros (HTTP 422). Revisar modelo y parámetros de la API.'],
            429: ['AI_UNAVAILABLE', 'El proveedor alcanzó su límite de solicitudes (HTTP 429). Esperar antes de reintentar.'],
          };
          const [code, message] = errors[response.status] || ['AI_UNAVAILABLE', `El proveedor de IA no pudo procesar la solicitud (HTTP ${response.status}).`];
          throw new ApiError([402, 429, 503].includes(response.status) ? 503 : 502, code, message);
        }
        const raw = await response.json();
        const choice = raw.choices?.[0];
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') throw new ApiError(502, 'AI_INVALID_RESPONSE', 'La lectura quedó incompleta. Intentá con una foto más pequeña.');
        let data;
        try { data = JSON.parse(choice.message.content); } catch { throw new ApiError(502, 'AI_INVALID_RESPONSE', 'La IA devolvió un formato inválido.'); }
        return data;
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new ApiError(504, 'AI_TIMEOUT', 'La lectura demoró demasiado.');
        throw new ApiError(502, 'AI_UNAVAILABLE', 'No se pudo consultar al proveedor de IA.');
      }
    },
  };
}
