// Captures documentation screenshots from a running local stack (web :3000, api :4000). Usage: node e2e/screenshots.mjs
import { chromium } from '@playwright/test';
const OUT = new URL('../../../docs/screenshots/', import.meta.url).pathname;
const API = 'http://localhost:4000/api/v1', WEB = 'http://localhost:3000';
const cache = {};
const login = async (who) => cache[who] ??= (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${who}@marketsphere.test`, password: 'Demo@1234' }) })).json();
const b = await chromium.launch({ channel: 'chrome' });
async function shot(who, path, name, act) {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  if (who) { const s = await login(who); await p.goto(WEB + '/login'); await p.evaluate((s) => localStorage.setItem('ms_session', JSON.stringify(s)), s); }
  await p.goto(WEB + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(700);
  if (act) await act(p);
  await p.screenshot({ path: `${OUT}${name}.png` }); await ctx.close(); console.log('shot', name);
}
await shot('customer1', '/', '01-storefront');
await shot(null, '/products/aurora-wireless-headphones', '02-product-detail');
await shot('customer1', '/products/pulse-smart-watch', '03-cart-drawer', async (p) => { await p.getByRole('button', { name: 'Add to cart' }).click(); await p.waitForTimeout(800); });
await shot('customer1', '/checkout', '04-checkout');
await shot('customer1', '/', '05-ai-assistant', async (p) => { await p.getByLabel('Open AI assistant').click(); await p.getByLabel('Message').fill('How many days do I have to return an item?'); await p.getByLabel('Send').click(); await p.waitForTimeout(2500); });
const c = await login('customer2');
const orders = await (await fetch(`${API}/orders`, { headers: { Authorization: `Bearer ${c.accessToken}` } })).json();
if (orders.data?.[0]) await shot('customer2', `/orders/${orders.data[0].id}`, '06-order-tracking');
await shot('seller1', '/seller', '07-seller-catalog');
await shot('seller1', '/seller/orders', '08-seller-orders');
await shot('seller1', '/seller/assistant', '09-seller-ai-agent', async (p) => { await p.getByRole('button', { name: 'Analyse my stock' }).click(); await p.waitForTimeout(1200); });
await shot('admin', '/admin/reports', '10-admin-reports');
await shot('admin', '/admin/ai', '11-admin-ai-ops');
await shot('warehouse', '/ops', '12-ops-console');
await shot(null, '/login', '13-login');
{ const ctx = await b.newContext({ viewport: { width: 1360, height: 860 } }); const p = await ctx.newPage(); await p.goto('http://localhost:4000/docs/'); await p.waitForTimeout(1500); await p.screenshot({ path: OUT + '14-swagger.png' }); await ctx.close(); }
await b.close();
