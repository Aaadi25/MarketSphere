import { Router } from 'express';
import { z } from 'zod';
import { h, err, parse } from '../lib/http.js';
import { q, one } from '../lib/db.js';
import { requireRole, userOf } from '../lib/auth.js';

export const cartRouter = Router();
const customer = requireRole('customer');

export async function cartOf(userId: string, c?: any) {
  const items = await q(`SELECT ci.sku_id AS "skuId", ci.qty, s.price_cents AS "unitPriceCents", s.attrs, p.title, p.slug, p.hue, p.seller_id AS "sellerId",
      COALESCE((SELECT sum(on_hand - reserved) FROM inventory WHERE sku_id = s.id),0)::int AS available
    FROM carts ca JOIN cart_items ci ON ci.cart_id = ca.id JOIN skus s ON s.id = ci.sku_id JOIN products p ON p.id = s.product_id
    WHERE ca.user_id = $1 AND s.active AND p.deleted_at IS NULL ORDER BY p.title`, [userId], c);
  return { items, subtotalCents: items.reduce((a: number, i: any) => a + i.qty * i.unitPriceCents, 0) };
}

cartRouter.get('/cart', customer, h(async (req, res) => res.json(await cartOf(userOf(req).id))));

/** Set quantity (0 removes). Server validates SKU and caps at available stock; price always comes from DB. */
cartRouter.put('/cart/items/:skuId', customer, h(async (req, res) => {
  const u = userOf(req);
  const skuId = parse(z.string().uuid(), req.params.skuId);
  const { qty } = parse(z.object({ qty: z.number().int().min(0).max(20) }), req.body);
  const sku = await one(`SELECT s.id, COALESCE((SELECT sum(on_hand - reserved) FROM inventory WHERE sku_id = s.id),0)::int AS available
    FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = $1 AND s.active AND p.deleted_at IS NULL AND p.status = 'active'`, [skuId]);
  if (!sku) throw err(404, 'NOT_FOUND', 'SKU not found');
  if (qty > sku.available) throw err(409, 'INSUFFICIENT_STOCK', `Only ${sku.available} available`, { available: sku.available });
  const cart = await one(`INSERT INTO carts(user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET updated_at = now() RETURNING id`, [u.id]);
  if (qty === 0) await q(`DELETE FROM cart_items WHERE cart_id = $1 AND sku_id = $2`, [cart.id, skuId]);
  else await q(`INSERT INTO cart_items(cart_id, sku_id, qty) VALUES ($1,$2,$3) ON CONFLICT (cart_id, sku_id) DO UPDATE SET qty = EXCLUDED.qty`, [cart.id, skuId, qty]);
  res.json(await cartOf(u.id));
}));
