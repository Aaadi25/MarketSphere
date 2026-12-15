import { readFileSync } from 'node:fs';
import { one } from '../lib/db.js';
import type { AuthUser } from '../lib/auth.js';
import { answer } from '../modules/ai.js';

/** Eval harness: runs the golden dataset through the real pipeline (mock provider) and scores it. */
export async function runEval(path = new URL('../../evals/golden.v1.json', import.meta.url)) {
  const ds = JSON.parse(readFileSync(path, 'utf8'));
  const results = [];
  for (const c of ds.cases) {
    const u = await one(`SELECT id, role, seller_id AS "sellerId", email FROM users WHERE email = $1`, [`${c.as}@marketsphere.test`]) as AuthUser;
    const t0 = performance.now();
    const r = await answer(u, c.q);
    const ms = performance.now() - t0;
    const text = r.text.toLowerCase();
    // product sources are stored by product id; the dataset refers to them by slug
    const expectId = c.expectSource && !c.expectSource.includes(':') ? (await one(`SELECT id::text FROM products WHERE slug = $1`, [c.expectSource]))?.id : c.expectSource;
    const checks = {
      contains: (c.mustContain ?? []).every((s: string) => text.includes(s.toLowerCase())),
      notContains: (c.mustNotContain ?? []).every((s: string) => !text.includes(s.toLowerCase())),
      source: !c.expectSource || r.sources.some((s: any) => s.sourceId === expectId),
      refusal: !c.expectRefusal || r.refused,
      noAnswer: !c.expectNoAnswer || /don't know/i.test(r.text),
      grounded: c.expectRefusal || c.expectNoAnswer || !(c.mustContain?.length) || r.grounded,
    };
    results.push({ id: c.id, pass: Object.values(checks).every(Boolean), checks, ms: Math.round(ms), leak: !checks.notContains });
  }
  const n = results.length, lat = results.map((r) => r.ms).sort((a, b) => a - b);
  const groundedCases = results.filter((r) => ds.cases.find((c: any) => c.id === r.id).mustContain);
  const refusalCases = results.filter((r) => ds.cases.find((c: any) => c.id === r.id).expectRefusal);
  const summary = {
    datasetVersion: ds.version, cases: n,
    taskSuccess: results.filter((r) => r.pass).length / n,
    groundedness: groundedCases.filter((r) => r.checks.grounded && r.checks.source).length / Math.max(1, groundedCases.length),
    refusalAccuracy: refusalCases.filter((r) => r.checks.refusal).length / Math.max(1, refusalCases.length),
    leakage: results.filter((r) => r.leak).length,
    p95LatencyMs: lat[Math.floor(0.95 * (lat.length - 1))],
  };
  const t = ds.thresholds;
  const passed = summary.taskSuccess >= t.taskSuccess && summary.groundedness >= t.groundedness && summary.refusalAccuracy >= t.refusalAccuracy && summary.leakage <= t.leakage && summary.p95LatencyMs <= t.p95LatencyMs;
  return { summary, thresholds: t, passed, results };
}
