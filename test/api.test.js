import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { loadConfig } from '../src/config.js';
import { createHandler } from '../src/app.js';
import { createQuota } from '../src/quota.js';
import { createProvider } from '../src/provider.js';
import { buildResult } from '../src/result.js';
import { validateRequest, MAX_IMAGE } from '../src/validation.js';
import { ApiError } from '../src/errors.js';
const token = 'a'.repeat(43);
const hash = createHash('sha256').update(token).digest('hex');
const config = (extra = {}) => loadConfig({ APP_TOKENS_JSON: JSON.stringify({ diego: hash }), AI_API_KEY: 'fake', AI_VISION_ENABLED: 'true', ...extra });
const op = (importe = 13000, extra = {}) => ({ tipo: 'cargo', referencia: 'lunes tarde', detalle: null, importe, requiere_revision: false, ...extra });
const data = (ops = [op()], extra = {}) => ({ clientes: [{ cliente: 'Demo A', cliente_requiere_revision: false, operaciones: ops }], advertencias: [], ...extra });
async function app(t, deps = {}, cfg = config()) {
  const server = createServer(createHandler(cfg, { provider: { extract: async () => data() }, reserve: async () => {}, ...deps }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return (body = { text: 'Demo A 13000' }, headers = {}, path = '/api/v1/readings', method = 'POST') => fetch(`http://127.0.0.1:${server.address().port}` + path, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
}
test('HTTP: lectura, coincidencia y confirmación obligatoria', async t => {
  const request = await app(t);
  const response = await request({ text: 'Demo A 13.000', clients: [{ id: '1', name: 'Cliente de prueba A', aliases: ['Demo A'] }] });
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json(); assert.equal(result.clientes[0].total_calculado, 13000);
  assert.equal(result.clientes[0].coincidencia.candidatos[0].id, '1'); assert.equal(result.requiere_confirmacion, true);
});
test('HTTP: acceso y validación antes de cuota', async t => {
  let calls = 0; const request = await app(t, { reserve: async () => calls++ });
  assert.equal((await request({}, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await request({ text: 'x' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await request({})).status, 400);
  assert.equal((await request({ text: 'x', clients: [{ id: 'a', name: 'a', phone: 'private' }] })).status, 400);
  assert.equal(calls, 0);
});
test('HTTP: health, rutas y métodos', async t => {
  const request = await app(t);
  assert.equal((await request(undefined, {}, '/api/health', 'GET')).status, 200);
  assert.equal((await request(undefined, {}, '/api/v1/readings', 'GET')).status, 405);
  assert.equal((await request(undefined, {}, '/unknown', 'GET')).status, 404);
});
test('HTTP: errores internos no filtran secretos', async t => {
  const request = await app(t, { provider: { extract: async () => { throw new Error('SECRET_KEY raw photo'); } } });
  const response = await request(); assert.equal(response.status, 500); assert.doesNotMatch(await response.text(), /SECRET_KEY|raw photo/);
});
test('HTTP: límite impide llamada a IA', async t => {
  let calls = 0; const request = await app(t, { provider: { extract: async () => calls++ }, reserve: async () => { throw new ApiError(429, 'RATE_LIMIT', 'Esperá'); } });
  const response = await request(); assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '60'); assert.equal(calls, 0);
});
test('HTTP: sin visión rechaza foto pero admite texto', async t => {
  const request = await app(t, {}, config({ AI_VISION_ENABLED: 'false' }));
  assert.equal((await request({ image: { mimeType: 'image/png', base64: Buffer.from([137,80,78,71,13,10,26,10]).toString('base64') } })).status, 503);
  assert.equal((await request()).status, 200);
});
test('Resultado: saldo + cargos - pagos', () => {
  assert.equal(buildResult(data([op(1000, { tipo: 'saldo_anterior' }), op(13000), op(2000, { tipo: 'pago' })])).clientes[0].total_calculado, 12000);
});
test('Resultado: ambigüedad, advertencias, saldos duplicados y negativos', () => {
  for (const d of [data([op(null)]), data([op(3000, { requiere_revision: true })]), data([op(1)], { advertencias: ['Hoja cortada'] }), data([op(1, { tipo: 'saldo_anterior' }), op(2, { tipo: 'saldo_anterior' })]), data([op(10, { tipo: 'pago' })]), data([])]) assert.equal(buildResult(d).clientes[0].total_calculado, null);
});
test('Resultado: esquema y montos inválidos se rechazan', () => {
  for (const d of [{}, data([op('13.000')]), data([op(-1)]), data([op(0)]), data([op(1.5)]), data([op(1000000000)]), data([op(1, { tipo: 'total' })]), data([op()], { total: 999 })]) assert.throws(() => buildResult(d), e => e.code === 'AI_INVALID_RESPONSE');
});
test('Clientes: homónimos y nombres desconocidos no se seleccionan', () => {
  const match = buildResult(data(), [{ id: 'a', name: 'Démo A' }, { id: 'b', name: 'DEMO A' }]).clientes[0].coincidencia;
  assert.equal(match.estado, 'ambiguo'); assert.equal(match.candidatos.length, 2);
  assert.equal(buildResult(data(), [{ id: 'c', name: 'Cliente de prueba A' }]).clientes[0].coincidencia.estado, 'sin_coincidencia');
});
test('Imagen: firma, base64, tamaño y IDs repetidos', () => {
  assert.throws(() => validateRequest({ image: { mimeType: 'image/png', base64: Buffer.from('not png').toString('base64') } }));
  assert.throws(() => validateRequest({ image: { mimeType: 'image/png', base64: '???=' } }));
  assert.throws(() => validateRequest({ image: { mimeType: 'image/png', base64: 'a'.repeat(Math.ceil(MAX_IMAGE / 3) * 4 + 4) } }), e => e.status === 413);
  assert.throws(() => validateRequest({ text: 'x', clients: [{ id: '1', name: 'Demo A' }, { id: '1', name: 'Demo A' }] }));
});
test('Cuota: mensual compartida y cambio de mes argentino', async () => {
  let date = new Date('2026-11-01T01:00:00Z');
  const reserve = createQuota(config({ MONTHLY_REQUEST_LIMIT: '2' }), undefined, () => date);
  await reserve('diego'); await reserve('papa'); await assert.rejects(reserve('diego'), e => e.code === 'MONTHLY_LIMIT');
  date = new Date('2026-11-01T04:00:00Z'); await reserve('diego');
});
test('Cuota Redis: reserva atómica y fallo cerrado', async () => {
  const cfg = config({ UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'fake', NODE_ENV: 'production' });
  let command;
  await createQuota(cfg, async (_, options) => { command = JSON.parse(options.body); return Response.json({ result: 0 }); })('diego');
  assert.equal(command[0], 'EVAL'); assert.equal(command[2], '2');
  await assert.rejects(createQuota(cfg, async () => Response.json({ result: 1 }))('papa'), e => e.code === 'MONTHLY_LIMIT');
  await assert.rejects(createQuota(cfg, async () => { throw new Error(); })('papa'), e => e.code === 'QUOTA_UNAVAILABLE');
});
test('Configuración: producción exige Redis y hashes válidos', () => {
  assert.throws(() => config({ NODE_ENV: 'production' })); assert.throws(() => config({ VERCEL: '1' }));
  assert.throws(() => config({ APP_TOKENS_JSON: '{"diego":"plaintext"}' })); assert.throws(() => config({ AI_BASE_URL: 'http://unsafe.example' }));
});
test('Proveedor: visión + JSON sin enviar agenda a la IA', async () => {
  let payload;
  const provider = createProvider(config(), async (_, options) => { payload = JSON.parse(options.body); return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data()) } }] }); });
  await provider.extract({ image: { mimeType: 'image/jpeg', base64: 'abc' }, clients: [{ id: 'private', name: 'Private' }] });
  assert.equal(payload.messages[1].content[1].type, 'image_url'); assert.equal(payload.response_format.type, 'json_object'); assert.doesNotMatch(JSON.stringify(payload), /Private/);
});
test('Proveedor: truncamiento, HTTP, JSON inválido y timeout', async () => {
  for (const [fakeFetch, code] of [
    [async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }), 'AI_INVALID_RESPONSE'],
    [async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'invalid' } }] }), 'AI_INVALID_RESPONSE'],
    [async () => new Response('sensitive', { status: 429 }), 'AI_UNAVAILABLE'],
    [async () => { throw new DOMException('timeout', 'TimeoutError'); }, 'AI_TIMEOUT'],
  ]) await assert.rejects(createProvider(config(), fakeFetch).extract({ text: 'x' }), e => e.code === code);
});

test('Proveedor: distingue clave, saldo y configuración sin filtrar el cuerpo', async () => {
  for (const [status, code] of [[400, 'AI_REQUEST_REJECTED'], [401, 'AI_AUTH_FAILED'], [402, 'AI_INSUFFICIENT_BALANCE'], [403, 'AI_ACCESS_DENIED'], [404, 'AI_ENDPOINT_NOT_FOUND'], [422, 'AI_REQUEST_REJECTED'], [500, 'AI_UNAVAILABLE']]) {
    const provider = createProvider(config(), async () => new Response('SECRET_KEY contenido privado', { status }));
    await assert.rejects(provider.extract({ text: 'x' }), error => {
      assert.equal(error.code, code);
      assert.match(error.message, new RegExp(String(status)));
      assert.doesNotMatch(error.message, /SECRET_KEY|contenido privado/);
      return true;
    });
  }
});
