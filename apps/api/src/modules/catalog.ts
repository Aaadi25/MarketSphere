import { Router } from 'express';
import { z } from 'zod';
import { h, err, parse, page } from '../lib/http.js';
import { q, one, tx } from '../lib/db.js';
import { requireRole, userOf, sellerScope, audit } from '../lib/auth.js';
import { indexProduct } from '../ai/retrieval.js';
const reindex = (id: string) => indexProduct(id).catch((e) => console.error(JSON.stringify({ level: 'warn', msg: 'reindex failed', id, error: e.message })));

export const catalogRouter = Router();

const AVAIL = `COALESCE((SELECT sum(i.on_hand - i.reserved) FROM inventory i WHERE i.sku_id = s.id),0)::int`;

catalogRouter.get('/products', h(async (req, res) => {
  const f = parse(z.object({
    q: z.string().trim().max(100).optional(), category: z.string().max(50).optional(), seller: z.string().max(80).optional(),
    minPrice: z.coerce.number().int().min(0).optional(), maxPrice: z.coerce.number().int().min(0).optional(),
    sort: z.enum(['relevance', 'price_asc', 'price_desc', 'rating', 'newest']).default('relevance'),
  }), req.query);
  const { limit, offset, page: p } = page(req);
  const where = [`p.deleted_at IS NULL`, `p.status = 'active'`, `se.status = 'approved'`];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (f.q) add(`p.search @@ websearch_to_tsquery('english', ?)`, f.q);
  if (f.category) add(`p.category = ?`, f.category);
  if (f.seller) add(`se.slug = ?`, f.seller);
  if (f.minPrice !== undefined) add(`pr.min_price >= ?`, f.minPrice);
  if (f.maxPrice !== undefined) add(`pr.min_price <= ?`, f.maxPrice);
  const order = { relevance: f.q ? `ts_rank(p.search, websearch_to_tsquery('english', $1)) DESC` : `p.rating_avg DESC, p.created_at DESC`,
    price_asc: 'pr.min_price ASC', price_desc: 'pr.min_price DESC', rating: 'p.rating_avg DESC', newest: 'p.created_at DESC' }[f.sort];
  const base = `FROM products p JOIN sellers se ON se.id = p.seller_id
    JOIN LATERAL (SELECT min(price_cents) AS min_price, max(compare_at_cents) AS compare_at FROM skus WHERE product_id = p.id AND active) pr ON true
    WHERE ${where.join(' AND ')}`;
  const [items, total] = await Promise.all([
    q(`SELECT p.id, p.title, p.slug, p.category, p.brand, p.hue, p.rating_avg::float AS rating, p.rating_count AS "ratingCount",
        pr.min_price AS "priceCents", pr.compare_at AS "compareAtCents", se.name AS "sellerName", se.slug AS "sellerSlug"
        ${base} ORDER BY ${order}, p.id LIMIT ${limit} OFFSET ${offset}`, args),
    one(`SELECT count(*)::int AS n ${base}`, args),
  ]);
  res.json({ data: items, page: p, limit, total: total.n });
}));

catalogRouter.get('/categories', h(async (_req, res) => {
  res.json({ data: await q(`SELECT category AS name, count(*)::int AS count FROM products WHERE deleted_at IS NULL AND status='active' GROUP BY 1 ORDER BY 1`) });
}));

catalogRouter.get('/products/:slug', h(async (req, res) => {
  const p = await one(`SELECT p.id, p.title, p.slug, p.description, p.category, p.brand, p.hue, p.rating_avg::float AS rating, p.rating_count AS "ratingCount",
      se.name AS "sellerName", se.slug AS "sellerSlug"
    FROM products p JOIN sellers se ON se.id = p.seller_id
    WHERE p.slug = $1 AND p.deleted_at IS NULL AND p.status = 'active' AND se.status = 'approved'`, [String(req.params.slug).slice(0, 200)]);
  if (!p) throw err(404, 'NOT_FOUND', 'Product not found');
  const [skus, reviews] = await Promise.all([
    q(`SELECT s.id, s.code, s.attrs, s.price_cents AS "priceCents", s.compare_at_cents AS "compareAtCents", ${AVAIL} AS available
       FROM skus s WHERE s.product_id = $1 AND s.active ORDER BY s.price_cents, s.code`, [p.id]),
    q(`SELECT r.id, r.rating, r.body, r.created_at AS "createdAt", u.name AS author FROM reviews r JOIN users u ON u.id = r.user_id
       WHERE r.product_id = $1 ORDER BY r.created_at DESC LIMIT 20`, [p.id]),
  ]);
  res.json({ ...p, skus, reviews });
}));

// ---------- Seller onboarding ----------
catalogRouter.post('/sellers/apply', requireRole('customer'), h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ name: z.string().trim().min(2).max(80) }), req.body);
  const slug = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'seller';
  const s = await tx(async (c) => {
    const s = await one(`INSERT INTO sellers(name, slug) VALUES ($1, $2 || '-' || substr(md5(random()::text),1,4)) RETURNING id, name, slug, status`, [b.name, slug], c);
    await q(`UPDATE users SET role = 'seller', seller_id = $1 WHERE id = $2`, [s.id, u.id], c);
    await audit(u.id, 'seller.apply', 'seller', s.id, {}, (req as any).id, c);
    return s;
  });
  res.status(201).json({ ...s, note: 'Application pending admin approval. Log in again to refresh your role.' });
}));

// ---------- Seller catalog (tenant-isolated) ----------
const ProductIn = z.object({
  title: z.string().trim().min(2).max(200), description: z.string().max(5000).default(''),
  category: z.string().trim().min(2).max(50), brand: z.string().trim().max(80).default(''),
  hue: z.number().int().min(0).max(360).default(260), status: z.enum(['draft', 'active', 'archived']).default('active'),
});
const SkuIn = z.object({
  code: z.string().trim().regex(/^[A-Z0-9-]{3,40}$/, 'Uppercase letters, digits, dashes'),
  attrs: z.record(z.string().max(30), z.string().max(60)).default({}),
  priceCents: z.number().int().positive().max(10_000_000), compareAtCents: z.number().int().positive().nullable().optional(),
});
const seller = requireRole('seller', 'admin');

catalogRouter.get('/seller/products', seller, h(async (req, res) => {
  const sid = sellerScope(userOf(req), req.query.sellerId as string | undefined);
  const { limit, offset, page: p } = page(req);
  const rows = await q(`SELECT p.id, p.title, p.slug, p.category, p.status, p.hue,
      (SELECT json_agg(json_build_object('id', s.id, 'code', s.code, 'attrs', s.attrs, 'priceCents', s.price_cents,
         'onHand', COALESCE((SELECT sum(on_hand) FROM inventory WHERE sku_id = s.id),0), 'reserved', COALESCE((SELECT sum(reserved) FROM inventory WHERE sku_id = s.id),0)) ORDER BY s.code)
       FROM skus s WHERE s.product_id = p.id) AS skus
    FROM products p WHERE p.seller_id = $1 AND p.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT ${limit} OFFSET ${offset}`, [sid]);
  res.json({ data: rows, page: p, limit });
}));

catalogRouter.post('/seller/products', seller, h(async (req, res) => {
  const u = userOf(req);
  const sid = sellerScope(u, req.body?.sellerId);
  const b = parse(ProductIn.extend({ skus: z.array(SkuIn).min(1).max(20) }), req.body);
  const out = await tx(async (c) => {
    const slug = `${b.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}-${Math.random().toString(36).slice(2, 6)}`;
    const p = await one(`INSERT INTO products(seller_id, title, slug, description, category, brand, hue, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, slug`,
      [sid, b.title, slug, b.description, b.category, b.brand, b.hue, b.status], c);
    for (const s of b.skus) await q(`INSERT INTO skus(product_id, seller_id, code, attrs, price_cents, compare_at_cents) VALUES ($1,$2,$3,$4,$5,$6)`,
      [p.id, sid, s.code, s.attrs, s.priceCents, s.compareAtCents ?? null], c);
    await audit(u.id, 'product.create', 'product', p.id, { title: b.title }, (req as any).id, c);
    return p;
  });
  await reindex(out.id);
  res.status(201).json(out);
}));

/** Ownership enforced in SQL: WHERE seller_id = caller's seller. Another seller's id -> 404 (no existence leak). */
catalogRouter.patch('/seller/products/:id', seller, h(async (req, res) => {
  const u = userOf(req);
  const b = parse(ProductIn.partial(), req.body);
  const id = parse(z.string().uuid(), req.params.id);
  const sets = Object.entries(b).map(([k], i) => `${k} = $${i + 3}`);
  if (!sets.length) throw err(400, 'NOTHING_TO_UPDATE', 'No fields given');
  const r = await one(`UPDATE products SET ${sets.join(', ')} WHERE id = $1 AND ($2::uuid IS NULL OR seller_id = $2) AND deleted_at IS NULL RETURNING id, title, status`,
    [id, u.role === 'admin' ? null : u.sellerId, ...Object.values(b)]);
  if (!r) throw err(404, 'NOT_FOUND', 'Product not found');
  await audit(u.id, 'product.update', 'product', id, b, (req as any).id);
  await reindex(id);
  res.json(r);
}));

catalogRouter.delete('/seller/products/:id', seller, h(async (req, res) => {
  const u = userOf(req);
  const id = parse(z.string().uuid(), req.params.id);
  const r = await one(`UPDATE products SET deleted_at = now() WHERE id = $1 AND ($2::uuid IS NULL OR seller_id = $2) AND deleted_at IS NULL RETURNING id`, [id, u.role === 'admin' ? null : u.sellerId]);
  if (!r) throw err(404, 'NOT_FOUND', 'Product not found');
  await reindex(id); // soft-deletes the AI document -> excluded from retrieval
  await audit(u.id, 'product.delete', 'product', id, {}, (req as any).id);
  res.status(204).end();
}));

// ---------- Admin: seller approval ----------
catalogRouter.get('/admin/sellers', requireRole('admin', 'support'), h(async (_req, res) => {
  res.json({ data: await q(`SELECT s.*, (SELECT count(*)::int FROM products WHERE seller_id = s.id AND deleted_at IS NULL) AS products FROM sellers s ORDER BY created_at DESC`) });
}));
catalogRouter.patch('/admin/sellers/:id', requireRole('admin'), h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ status: z.enum(['approved', 'suspended']).optional(), commissionBps: z.number().int().min(0).max(5000).optional() }), req.body);
  const r = await one(`UPDATE sellers SET status = COALESCE($2, status), commission_bps = COALESCE($3, commission_bps) WHERE id = $1 RETURNING *`,
    [parse(z.string().uuid(), req.params.id), b.status ?? null, b.commissionBps ?? null]);
  if (!r) throw err(404, 'NOT_FOUND', 'Seller not found');
  await audit(u.id, 'seller.update', 'seller', r.id, b, (req as any).id);
  res.json(r);
}));
