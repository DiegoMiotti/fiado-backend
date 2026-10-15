import { randomUUID } from 'node:crypto';
import { ApiError } from './errors.js';
import { authenticate } from './auth.js';
import { ensureAi, ensureAudio } from './config.js';
import { validateRequest, MAX_BODY } from './validation.js';
import { buildResult } from './result.js';
import { createProvider } from './provider.js';
import { createQuota } from './quota.js';

async function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) throw new ApiError(413, 'BODY_TOO_LARGE', 'La solicitud supera 4 MB.');
  // Vercel puede entregar JSON ya parseado. Reaplicar el límite igualmente.
  if (req.body !== undefined) {
    const raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);
    if (Buffer.byteLength(raw) > MAX_BODY) throw new ApiError(413, 'BODY_TOO_LARGE', 'La solicitud supera 4 MB.');
    try { return JSON.parse(raw); } catch { throw new ApiError(400, 'INVALID_JSON', 'JSON inválido.'); }
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, 'BODY_TOO_LARGE', 'La solicitud supera 4 MB.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new ApiError(400, 'INVALID_JSON', 'JSON inválido.'); }
}
export function createHandler(config, { provider = createProvider(config), reserve = createQuota(config) } = {}) {
  return async (req, res) => {
    const requestId = randomUUID();
    const send = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Request-Id', requestId);
      res.end(JSON.stringify(body));
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/api/health') {
        if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método no permitido.'); }
        return send(200, {
          status: 'ok', version: '0.2.0', commit: config.revision,
          capabilities: { image: true, text: true, audio: true },
          audio_configured: Boolean(config.audioKey && /^[a-zA-Z0-9._-]{1,120}$/.test(config.audioModel || '')),
        });
      }
      if (path !== '/api/v1/readings') throw new ApiError(404, 'NOT_FOUND', 'Ruta inexistente.');
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método no permitido.'); }
      const id = authenticate(req.headers.authorization, config.tokens);
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Enviar application/json.');
      const input = validateRequest(await readBody(req));
      if (input.audio) ensureAudio(config); else ensureAi(config);
      if (input.image && !config.vision) throw new ApiError(503, 'VISION_DISABLED', 'Configurar un modelo con visión antes de procesar fotos.');
      await reserve(id);
      const data = await provider.extract(input);
      return send(200, { request_id: requestId, ...buildResult(data, input.clients) });
    } catch (error) {
      const safe = error instanceof ApiError ? error : new ApiError(500, 'INTERNAL_ERROR', 'No se pudo procesar la solicitud.');
      if (safe.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
      if (safe.code === 'RATE_LIMIT') res.setHeader('Retry-After', '60');
      send(safe.status, { error: { code: safe.code, message: safe.message }, request_id: requestId });
    }
  };
}
