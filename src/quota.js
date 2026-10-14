import { ApiError } from './errors.js';
// Reserva ambos contadores en una sola operación. Las reservas no se devuelven:
// un timeout puede haber generado consumo en el proveedor.
const LUA = `local monthly = tonumber(redis.call('GET', KEYS[1]) or '0')
local minute = tonumber(redis.call('GET', KEYS[2]) or '0')
if monthly >= tonumber(ARGV[1]) then return 1 end
if minute >= tonumber(ARGV[2]) then return 2 end
redis.call('INCR', KEYS[1]); redis.call('EXPIRE', KEYS[1], 3456000)
redis.call('INCR', KEYS[2]); redis.call('EXPIRE', KEYS[2], 120)
return 0`;
function denied(code) {
  if (code === 1) throw new ApiError(429, 'MONTHLY_LIMIT', 'Se alcanzó el límite mensual de lecturas.');
  if (code === 2) throw new ApiError(429, 'RATE_LIMIT', 'Esperá un minuto antes de volver a consultar.');
}
export function createQuota(config, fetchImpl = fetch, now = () => new Date()) {
  const memory = new Map();
  return async function reserve(id) {
    const date = now();
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit' }).format(date);
    const keys = [`fiado:v1:month:${month}`, `fiado:v1:minute:${id}:${Math.floor(date.getTime() / 60000)}`];
    if (!config.redisUrl) {
      if (config.production) throw new ApiError(503, 'QUOTA_UNAVAILABLE', 'No se pudo verificar el límite de uso.');
      const values = keys.map(k => memory.get(k)?.value || 0);
      denied(values[0] >= config.monthlyLimit ? 1 : values[1] >= config.minuteLimit ? 2 : 0);
      for (const [key, item] of memory) if (item.expires < date.getTime()) memory.delete(key);
      keys.forEach((key, i) => memory.set(key, { value: values[i] + 1, expires: date.getTime() + (i === 0 ? 3456000000 : 120000) }));
      return;
    }
    let code;
    try {
      const response = await fetchImpl(config.redisUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${config.redisToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', LUA, '2', ...keys, String(config.monthlyLimit), String(config.minuteLimit)]),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.error || ![0, 1, 2].includes(data.result)) throw new Error();
      code = data.result;
    } catch { throw new ApiError(503, 'QUOTA_UNAVAILABLE', 'No se pudo verificar el límite de uso.'); }
    denied(code);
  };
}
