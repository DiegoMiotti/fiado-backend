import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { validateRequest, MAX_AUDIO } from '../src/validation.js';
import { loadConfig } from '../src/config.js';
import { createProvider } from '../src/provider.js';
import { createHandler } from '../src/app.js';

const token = 'a'.repeat(43);
const cfg = extra => loadConfig({ APP_TOKENS_JSON: JSON.stringify({ test: createHash('sha256').update(token).digest('hex') }),
  AUDIO_API_KEY: 'fake-audio-key', AUDIO_MODEL: 'test-model', ...extra });
const audio = { mimeType: 'audio/mp4', base64: Buffer.from('0000ftypM4A 0000').toString('base64') };
const data = { clientes: [{ cliente: 'Demo A', cliente_requiere_revision: false, operaciones: [
  { tipo: 'cargo', referencia: null, detalle: 'cerveza', importe: 4000, requiere_revision: false },
  { tipo: 'cargo', referencia: null, detalle: 'salchichas', importe: 300, requiere_revision: false },
] }], advertencias: [] };

test('Configuración: reutiliza Gemini existente sin reutilizar claves de otros proveedores', () => {
  const existing = cfg({ AUDIO_API_KEY: '', AUDIO_MODEL: '', AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai', AI_API_KEY: 'existing-gemini', AI_MODEL: 'existing-model' });
  assert.equal(existing.audioKey, 'existing-gemini');
  assert.equal(existing.audioModel, 'existing-model');
  assert.equal(cfg({ AUDIO_API_KEY: '', AI_API_KEY: 'other-provider' }).audioKey, '');
});

test('Audio original: formato, límites y exclusión mutua de fuentes', () => {
  assert.deepEqual(validateRequest({ audio }).audio, audio);
  for (const body of [{ audio, text: 'x' }, { audio, image: {} }, { audio: null },
    { audio: { ...audio, mimeType: 'audio/wav' } }, { audio: { ...audio, base64: '???=' } },
    { audio: { ...audio, base64: Buffer.from('no es audio mp4').toString('base64') } },
    { audio: { ...audio, transcript: 'inventado' } }]) assert.throws(() => validateRequest(body));
  assert.throws(() => validateRequest({ audio: { ...audio, base64: 'A'.repeat(Math.ceil(MAX_AUDIO / 3) * 4 + 4) } }), e => e.status === 413);
});

test('Proveedor Gemini recibe los mismos bytes de audio; no recibe agenda ni transcripción local', async () => {
  let payload;
  const provider = createProvider(cfg(), async (url, options) => {
    assert.match(url, /^https:\/\/generativelanguage.googleapis.com\/v1beta\/models\/test-model:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'], 'fake-audio-key');
    payload = JSON.parse(options.body);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(data) }] } }] });
  });
  assert.deepEqual(await provider.extract({ audio, clients: [{ id: 'secret', name: 'Private' }] }), data);
  const inline = payload.contents[0].parts[1].inlineData;
  assert.deepEqual(inline, { mimeType: 'audio/m4a', data: audio.base64 });
  assert.deepEqual(Buffer.from(inline.data, 'base64'), Buffer.from(audio.base64, 'base64'));
  assert.doesNotMatch(JSON.stringify(payload), /Private|secret|Transcripción a estructurar/);
  assert.equal(payload.generationConfig.responseMimeType, 'application/json');
});

test('Audio: errores del proveedor y salida incompleta no filtran cuerpos', async () => {
  for (const [fetchImpl, code] of [
    [async () => new Response('private audio', { status: 401 }), 'AI_AUTH_FAILED'],
    [async () => new Response('private audio', { status: 429 }), 'AI_UNAVAILABLE'],
    [async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }), 'AI_INVALID_RESPONSE'],
    [async () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'invalid' }] } }] }), 'AI_INVALID_RESPONSE'],
    [async () => { throw new DOMException('timeout', 'TimeoutError'); }, 'AI_TIMEOUT'],
  ]) await assert.rejects(createProvider(cfg(), fetchImpl).extract({ audio }), e => e.code === code && !e.message.includes('private audio'));
});

test('HTTP: audio obtiene cargos con detalle y total 4300; sin configuración no consume cuota', async t => {
  let calls = 0;
  const server = createServer(createHandler(cfg(), { reserve: async () => calls++, provider: {
    extract: async input => { assert.deepEqual(input.audio, audio); return data; },
  } }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/readings`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ audio }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.clientes[0].total_calculado, 4300);
  assert.deepEqual(result.clientes[0].operaciones.map(op => op.detalle), ['cerveza', 'salchichas']);
  assert.equal(result.requiere_confirmacion, true);
  assert.equal(calls, 1);

  const unconfigured = createServer(createHandler(cfg({ AUDIO_API_KEY: '' }), {
    reserve: async () => assert.fail('No quota without audio config'), provider: { extract: async () => assert.fail('No provider') },
  }));
  unconfigured.listen(0, '127.0.0.1'); await once(unconfigured, 'listening');
  t.after(() => new Promise(resolve => { unconfigured.closeAllConnections(); unconfigured.close(resolve); }));
  const unavailable = await fetch(`http://127.0.0.1:${unconfigured.address().port}/api/v1/readings`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ audio }),
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, 'AUDIO_NOT_CONFIGURED');
});

test('HTTP integrado: payload Android pasa validación, cuota, Gemini nativo y cálculo', async t => {
  let reservations = 0;
  let upstreamCalls = 0;
  const config = cfg({ AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    AUDIO_API_KEY: '', AUDIO_MODEL: '', AI_API_KEY: 'inherited-key', AI_MODEL: 'gemini-3.5-flash-lite' });
  const provider = createProvider(config, async (url, options) => {
    upstreamCalls++;
    assert.equal(reservations, 1);
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    assert.equal(options.headers['x-goog-api-key'], 'inherited-key');
    assert.doesNotMatch(url, /inherited-key/);
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.contents[0].parts[1].inlineData, { mimeType: 'audio/m4a', data: audio.base64 });
    assert.equal(payload.generationConfig.responseMimeType, 'application/json');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { thought: true, text: 'no usar razonamiento como resultado' }, { text: JSON.stringify(data) },
    ] } }] });
  });
  const server = createServer(createHandler(config, { reserve: async () => reservations++, provider }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const url = `http://127.0.0.1:${server.address().port}/api/v1/readings`;
  const request = (body, auth = token) => fetch(url, { method: 'POST', headers: {
    Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json',
  }, body: JSON.stringify(body) });
  assert.equal((await request({ audio, clients: [] }, 'b'.repeat(43))).status, 401);
  assert.equal((await request({ audio: { ...audio, mimeType: 'audio/wav' } })).status, 400);
  assert.equal(reservations, 0); assert.equal(upstreamCalls, 0);
  const response = await request({ audio, clients: [] });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.clientes[0].total_calculado, 4300);
  assert.equal(result.requiere_confirmacion, true);
  assert.equal(upstreamCalls, 1);
});

test('Audio conserva cuotas: cuota denegada no llama al proveedor', async t => {
  const config = cfg();
  const reserve = (await import('../src/quota.js')).createQuota({ ...config, monthlyLimit: 1 });
  await reserve('other-device');
  const server = createServer(createHandler(config, { reserve, provider: { extract: async () => assert.fail('No llamar Gemini') } }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/readings`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ audio, clients: [] }),
  });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, 'MONTHLY_LIMIT');
});

test('Fotos y texto siguen usando Chat Completions, incluso sin audio configurado', async () => {
  const config = cfg({ AUDIO_API_KEY: '', AUDIO_MODEL: '', AI_API_KEY: 'photo-key' });
  const calls = [];
  const provider = createProvider(config, async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    assert.equal(options.headers.Authorization, 'Bearer photo-key');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] });
  });
  await provider.extract({ image: { mimeType: 'image/jpeg', base64: '/9j/' } });
  await provider.extract({ text: 'Demo A 4300' });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.url.endsWith('/chat/completions')));
  assert.equal(calls[0].body.messages[1].content[1].image_url.url, 'data:image/jpeg;base64,/9j/');
});

test('Audio: status upstream específicos y respuestas bloqueadas no filtran secretos', async () => {
  for (const [status, code] of [[400, 'AI_REQUEST_REJECTED'], [402, 'AI_INSUFFICIENT_BALANCE'],
    [403, 'AI_ACCESS_DENIED'], [404, 'AI_REQUEST_REJECTED'], [422, 'AI_REQUEST_REJECTED'], [500, 'AI_UNAVAILABLE']]) {
    await assert.rejects(createProvider(cfg(), async () => new Response('SECRET_AUDIO SECRET_KEY', { status })).extract({ audio }), error => {
      assert.equal(error.code, code);
      assert.match(error.message, new RegExp(String(status)));
      assert.doesNotMatch(error.message, /SECRET/);
      return true;
    });
  }
  for (const response of [{ promptFeedback: { blockReason: 'SAFETY' } },
    { candidates: [{ finishReason: 'SAFETY' }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: '{}' }] } }] }]) {
    await assert.rejects(createProvider(cfg(), async () => Response.json(response)).extract({ audio }), e => e.code === 'AI_INVALID_RESPONSE');
  }
});

test('Health identifica capacidades y commit sin mostrar credenciales ni consultar servicios', async t => {
  const revision = 'a'.repeat(40);
  const config = cfg({ VERCEL_GIT_COMMIT_SHA: revision, AI_API_KEY: 'SECRET_AI' });
  const server = createServer(createHandler(config, {
    reserve: async () => assert.fail('Health no reserva cuota'), provider: { extract: async () => assert.fail('Health no consulta IA') },
  }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
  const raw = await response.text();
  const result = JSON.parse(raw);
  assert.equal(result.version, '0.2.0'); assert.equal(result.commit, revision);
  assert.equal(result.capabilities.audio, true); assert.equal(result.audio_configured, true);
  assert.doesNotMatch(raw, /fake-audio-key|SECRET_AI|test-model/);
  assert.equal(cfg({ APP_COMMIT_SHA: 'invalid' }).revision, null);
});

test('Audio: overrides explícitos y modelos inválidos se validan sin llamadas externas', async () => {
  const config = cfg({ AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    AI_API_KEY: 'photo-key', AI_MODEL: 'photo-model', AUDIO_API_KEY: 'audio-key', AUDIO_MODEL: 'audio-model' });
  assert.equal(config.audioKey, 'audio-key'); assert.equal(config.audioModel, 'audio-model');
  await assert.rejects(createProvider(cfg({ AUDIO_MODEL: '../bad' }), async () => assert.fail('Sin llamada')).extract({ audio }), e => e.code === 'AUDIO_NOT_CONFIGURED');
});
