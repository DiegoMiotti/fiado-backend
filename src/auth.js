import { createHash, timingSafeEqual } from 'node:crypto';
import { ApiError } from './errors.js';

export function authenticate(header, tokens) {
  if (typeof header !== 'string' || !/^Bearer [A-Za-z0-9_-]{32,128}$/.test(header)) throw new ApiError(401, 'UNAUTHORIZED', 'Credencial de acceso inválida.');
  const digest = createHash('sha256').update(header.slice(7)).digest();
  for (const [id, hash] of Object.entries(tokens)) {
    if (timingSafeEqual(digest, Buffer.from(hash, 'hex'))) return id;
  }
  throw new ApiError(401, 'UNAUTHORIZED', 'Credencial de acceso inválida.');
}
