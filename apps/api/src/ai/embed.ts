/** Deterministic hashing embedder. MUST stay identical to services/py/app/embedding.py (parity test in test/ai.test.ts). */
export const EMBEDDING_VERSION = 'hash-256-v1';
const DIM = 256;
export function fnv1a(s: string) {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(s, 'utf8')) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
const STOP = new Set('a an the is are was my me i you your do does how what which to of and or in on for with it this that be can about tell please'.split(' '));
export const tokens = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const content = (t: string) => tokens(t).filter((w) => !STOP.has(w));
export function embed(text: string): number[] {
  const v = new Array(DIM).fill(0);
  for (const t of content(text)) { const h = fnv1a(t); v[h % DIM] += (h >>> 31) & 1 ? -1 : 1; }
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map((x) => Math.round((x / n) * 1e6) / 1e6);
}
export const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
