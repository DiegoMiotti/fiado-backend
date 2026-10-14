import { ApiError } from './errors.js';
import { SYSTEM_PROMPT } from './prompt.js';

export function createProvider(config, fetchImpl = fetch) {
  return {
    async extract(input) {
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
        if (!response.ok) throw new ApiError(response.status === 429 ? 503 : 502, 'AI_UNAVAILABLE', 'El proveedor de IA no pudo procesar la solicitud.');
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
