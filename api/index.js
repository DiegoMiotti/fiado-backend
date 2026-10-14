import { loadConfig } from '../src/config.js';
import { createHandler } from '../src/app.js';
let handler;
export default async function endpoint(req, res) {
  try {
    handler ??= createHandler(loadConfig());
  } catch {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ error: { code: 'SERVER_NOT_CONFIGURED', message: 'Falta configurar el servidor.' } }));
  }
  return handler(req, res);
}
