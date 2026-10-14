import { ApiError } from './errors.js';
export const MAX_BODY = 4_000_000;
export const MAX_IMAGE = 2_800_000;
const bad = () => { throw new ApiError(400, 'INVALID_REQUEST', 'Enviar image {mimeType, base64} o text, y clients opcional [{id, name, aliases}].'); };
const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;

export function validateRequest(body) {
  if (!obj(body) || Object.keys(body).some(k => !['image', 'text', 'clients'].includes(k))) bad();
  if (Boolean(body.image) === Boolean(body.text)) bad();
  if (body.text !== undefined && !str(body.text, 12000)) bad();
  if (body.image !== undefined) {
    const im = body.image;
    if (!obj(im) || Object.keys(im).some(k => !['mimeType', 'base64'].includes(k)) || !['image/jpeg', 'image/png', 'image/webp'].includes(im.mimeType) || typeof im.base64 !== 'string') bad();
    if (im.base64.length > Math.ceil(MAX_IMAGE / 3) * 4) throw new ApiError(413, 'IMAGE_TOO_LARGE', 'Comprimir la imagen a menos de 2,8 MB.');
    if (!im.base64.length || im.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(im.base64)) bad();
    const bytes = Buffer.from(im.base64, 'base64');
    if (bytes.length > MAX_IMAGE) throw new ApiError(413, 'IMAGE_TOO_LARGE', 'Comprimir la imagen a menos de 2,8 MB.');
    if (bytes.toString('base64') !== im.base64) bad();
    const valid = im.mimeType === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : im.mimeType === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!valid) bad();
  }
  const clients = body.clients ?? [];
  if (!Array.isArray(clients) || clients.length > 300) bad();
  const ids = new Set();
  for (const c of clients) {
    if (!obj(c) || Object.keys(c).some(k => !['id', 'name', 'aliases'].includes(k)) || !str(c.id, 80) || !str(c.name, 120) || ids.has(c.id)) bad();
    if (c.aliases !== undefined && (!Array.isArray(c.aliases) || c.aliases.length > 10 || c.aliases.some(a => !str(a, 120)))) bad();
    ids.add(c.id);
  }
  return { ...body, clients };
}
