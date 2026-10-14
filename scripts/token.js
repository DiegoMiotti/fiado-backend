import { randomBytes, createHash } from 'node:crypto';
const token = randomBytes(32).toString('base64url');
console.log('Token privado (guardar en el teléfono, no en GitHub):', token);
console.log('Hash SHA-256 (guardar en APP_TOKENS_JSON):', createHash('sha256').update(token).digest('hex'));
