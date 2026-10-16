import { ApiError } from './errors.js';

function number(env, key, fallback, min, max) {
  const value = Number(env[key] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Configuración inválida: ${key}`);
  return value;
}
export function loadConfig(env = process.env) {
  const provider = env.AI_PROVIDER || 'deepseek';
  if (!['deepseek', 'compatible'].includes(provider)) throw new Error('AI_PROVIDER inválido');
  const baseUrl = new URL(env.AI_BASE_URL || 'https://api.deepseek.com');
  if (baseUrl.protocol !== 'https:' || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw new Error('AI_BASE_URL debe ser HTTPS sin credenciales ni query');
  let tokens;
  try { tokens = JSON.parse(env.APP_TOKENS_JSON || '{}'); } catch { throw new Error('APP_TOKENS_JSON inválido'); }
  if (!tokens || Array.isArray(tokens) || typeof tokens !== 'object' || !Object.keys(tokens).length || Object.entries(tokens).some(([id, hash]) => !/^[a-z0-9_-]{1,40}$/.test(id) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) throw new Error('Configurar hashes SHA-256 válidos en APP_TOKENS_JSON');
  const redisUrl = env.UPSTASH_REDIS_REST_URL || '';
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN || '';
  if (Boolean(redisUrl) !== Boolean(redisToken)) throw new Error('Configurar ambas variables de Redis');
  if (redisUrl && new URL(redisUrl).protocol !== 'https:') throw new Error('Redis REST debe usar HTTPS');
  const production = env.NODE_ENV === 'production' || Boolean(env.VERCEL);
  if (production && !redisUrl) throw new Error('Redis es obligatorio en producción para cuotas persistentes');
  const revision = env.VERCEL_GIT_COMMIT_SHA || env.APP_COMMIT_SHA || '';
  return {
    revision: /^[a-f0-9]{40}$/.test(revision) ? revision : null,
    audioKey: env.AUDIO_API_KEY || (baseUrl.hostname === 'generativelanguage.googleapis.com' ? env.AI_API_KEY || '' : ''),
    audioModel: env.AUDIO_MODEL || (baseUrl.hostname === 'generativelanguage.googleapis.com' ? env.AI_MODEL || '' : ''),
    provider, baseUrl: baseUrl.href.replace(/\/$/, ''), tokens,
    apiKey: env.AI_API_KEY || '', model: env.AI_MODEL || 'deepseek-flash',
    vision: env.AI_VISION_ENABLED === 'true', production, redisUrl, redisToken,
    timeout: number(env, 'AI_TIMEOUT_MS', 45000, 1000, 50000),
    monthlyLimit: number(env, 'MONTHLY_REQUEST_LIMIT', 150, 1, 1000),
    minuteLimit: number(env, 'MINUTE_REQUEST_LIMIT', 3, 1, 60),
  };
}
export function ensureAi(config) {
  if (!config.apiKey) throw new ApiError(503, 'AI_NOT_CONFIGURED', 'Falta configurar la clave de IA en el servidor.');
}
export function ensureAudio(config) {
  if (!config.audioKey || !/^[a-zA-Z0-9._-]{1,120}$/.test(config.audioModel || ''))
    throw new ApiError(503, 'AUDIO_NOT_CONFIGURED', 'Configurar AUDIO_API_KEY y AUDIO_MODEL de Gemini para procesar audio.');
}
