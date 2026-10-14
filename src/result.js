import { ApiError } from './errors.js';
const invalid = () => { throw new ApiError(502, 'AI_INVALID_RESPONSE', 'La IA devolvió datos inválidos; no se pueden usar como deuda.'); };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const nullableString = (x, max) => x === null || (typeof x === 'string' && x.trim().length > 0 && x.length <= max);
const keys = (x, expected) => object(x) && Object.keys(x).length === expected.length && expected.every(k => Object.hasOwn(x, k));
const normalize = x => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function match(name, clients) {
  if (!name) return { estado: 'sin_coincidencia', candidatos: [] };
  const normalized = normalize(name);
  if (!normalized) return { estado: 'sin_coincidencia', candidatos: [] };
  const candidates = clients.filter(c => [c.name, ...(c.aliases || [])].some(n => normalize(n) === normalized));
  return { estado: candidates.length === 1 ? 'coincidencia_exacta' : candidates.length > 1 ? 'ambiguo' : 'sin_coincidencia', candidatos: candidates.map(c => ({ id: c.id, name: c.name })) };
}
export function buildResult(data, clients = []) {
  if (!keys(data, ['clientes', 'advertencias']) || !Array.isArray(data.clientes) || data.clientes.length > 50 || !Array.isArray(data.advertencias) || data.advertencias.length > 30 || data.advertencias.some(a => typeof a !== 'string' || a.length > 500)) invalid();
  const result = data.clientes.map(c => {
    if (!keys(c, ['cliente', 'cliente_requiere_revision', 'operaciones']) || !nullableString(c.cliente, 120) || typeof c.cliente_requiere_revision !== 'boolean' || !Array.isArray(c.operaciones) || c.operaciones.length > 100) invalid();
    const operations = c.operaciones.map(op => {
      if (!keys(op, ['tipo', 'referencia', 'detalle', 'importe', 'requiere_revision']) || !['cargo', 'pago', 'saldo_anterior'].includes(op.tipo) || !nullableString(op.referencia, 160) || !nullableString(op.detalle, 500) || typeof op.requiere_revision !== 'boolean' || !(op.importe === null || (Number.isInteger(op.importe) && op.importe > 0 && op.importe <= 999999999))) invalid();
      return { ...op, requiere_revision: op.requiere_revision || op.importe === null };
    });
    const balances = operations.filter(op => op.tipo === 'saldo_anterior');
    const blocked = !operations.length || operations.some(op => op.requiere_revision) || balances.length > 1;
    const total = operations.reduce((sum, op) => sum + (op.tipo === 'pago' ? -1 : 1) * (op.importe ?? 0), 0);
    const outOfRange = total < 0 || total > 999999999;
    return {
      cliente: c.cliente,
      cliente_requiere_revision: c.cliente_requiere_revision || c.cliente === null,
      coincidencia: match(c.cliente, clients),
      operaciones: operations,
      total_calculado: blocked || outOfRange || data.advertencias.length > 0 ? null : total,
      requiere_revision: true,
      advertencias: [...(balances.length > 1 ? ['Hay más de un saldo anterior; revisar para evitar duplicación.'] : []), ...(outOfRange ? ['Total fuera del rango admitido por la app.'] : [])],
    };
  });
  return { moneda: 'ARS', unidad: 'pesos_enteros', requiere_confirmacion: true, clientes: result, advertencias: data.advertencias };
}
