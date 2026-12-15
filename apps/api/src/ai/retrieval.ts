import { createHash } from 'node:crypto';
import { q, one, tx } from '../lib/db.js';
import type { AuthUser } from '../lib/auth.js';
import { embed, cosine, EMBEDDING_VERSION } from './embed.js';

/** (Re)index one product into ai_documents/ai_chunks. Skips if content hash unchanged; soft-deletes if product gone. */
export async function indexProduct(productId: string) {
  const p = await one(`SELECT p.id, p.title, p.description, p.category, p.brand, p.seller_id, p.deleted_at, p.status, s.name AS seller,
      (SELECT string_agg(sk.code || ' ' || sk.attrs::text || ' $' || (sk.price_cents / 100.0)::text, '; ') FROM skus sk WHERE sk.product_id = p.id AND sk.active) AS skus
    FROM products p JOIN sellers s ON s.id = p.seller_id WHERE p.id = $1`, [productId]);
  if (!p || p.deleted_at || p.status !== 'active') {
    await q(`UPDATE ai_documents SET deleted_at = now() WHERE source_type = 'product' AND source_id = $1 AND deleted_at IS NULL`, [productId]);
    return 'removed';
  }
  const text = `${p.title}. ${p.description} Category: ${p.category}. Brand: ${p.brand}. Sold by ${p.seller}. Variants: ${p.skus ?? ''}`;
  const hash = createHash('sha256').update(`${EMBEDDING_VERSION}|${text}`).digest('hex');
  const cur = await one(`SELECT content_hash, deleted_at FROM ai_documents WHERE source_type = 'product' AND source_id = $1`, [productId]);
  if (cur && cur.content_hash === hash && !cur.deleted_at) return 'unchanged';
  await tx(async (c) => {
    // product docs are public catalogue content; seller_id kept as tenant tag for filtering/reporting
    const d = await one(`INSERT INTO ai_documents(source_type, source_id, seller_id, access_scope, title, content_hash, embedding_version, deleted_at, updated_at)
      VALUES ('product',$1,$2,'public',$3,$4,$5,NULL,now()) ON CONFLICT (source_type, source_id) DO UPDATE SET title = EXCLUDED.title, content_hash = EXCLUDED.content_hash,
      embedding_version = EXCLUDED.embedding_version, deleted_at = NULL, updated_at = now() RETURNING id`, [productId, p.seller_id, p.title, hash, EMBEDDING_VERSION], c);
    await q(`DELETE FROM ai_chunks WHERE document_id = $1`, [d.id], c);
    await q(`INSERT INTO ai_chunks(document_id, idx, text, embedding) VALUES ($1,0,$2,$3)`, [d.id, text.slice(0, 1500), embed(text)], c);
  });
  return 'indexed';
}
export async function reindexAll() {
  const ids = await q(`SELECT id FROM products`);
  const r = { indexed: 0, unchanged: 0, removed: 0 } as Record<string, number>;
  for (const { id } of ids) r[await indexProduct(id)]++;
  return r;
}

export type Hit = { n: number; chunkId: string; title: string; sourceType: string; sourceId: string; text: string; score: number };
/**
 * Authorization-aware retrieval. Filters are applied in SQL BEFORE similarity ranking:
 * - not deleted, not past retention
 * - access_scope: public for everyone; 'seller' only where seller_id = caller's seller; 'staff' only for support/admin
 * - product docs only while the product is live (deleted/archived products never leak)
 * Cosine similarity is computed in app code over real[] embeddings (pgvector not assumed on host).
 */
export async function retrieve(u: AuthUser | null, query: string, k = 4, minScore = 0.08): Promise<Hit[]> {
  const rows = await q(`SELECT c.id, c.text, c.embedding, d.title, d.source_type, d.source_id FROM ai_chunks c JOIN ai_documents d ON d.id = c.document_id
    WHERE d.deleted_at IS NULL AND (d.retain_until IS NULL OR d.retain_until > now())
      AND (d.access_scope = 'public' OR (d.access_scope = 'seller' AND d.seller_id IS NOT NULL AND d.seller_id = $1::uuid) OR (d.access_scope = 'staff' AND $2 IN ('support','admin')))
      AND (d.source_type <> 'product' OR EXISTS (SELECT 1 FROM products p WHERE p.id::text = d.source_id AND p.deleted_at IS NULL AND p.status = 'active'))
    LIMIT 5000`, [u?.role === 'seller' ? u.sellerId : null, u?.role ?? 'anon']);
  const qv = embed(query);
  return rows.map((r: any) => ({ chunkId: r.id, title: r.title, sourceType: r.source_type, sourceId: r.source_id, text: r.text, score: cosine(qv, r.embedding) }))
    .filter((h) => h.score >= minScore).sort((a, b) => b.score - a.score).slice(0, k).map((h, i) => ({ ...h, n: i + 1, score: Math.round(h.score * 1000) / 1000 }));
}
