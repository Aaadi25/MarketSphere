import type { Request, Response, NextFunction } from 'express';
/** Minimal Prometheus-style counters/histograms (no extra dependency). */
const counters = new Map<string, number>();
export const metrics = {
  inc(name: string, labels: Record<string, string | number> = {}, by = 1) {
    const k = `${name}{${Object.entries(labels).map(([a, b]) => `${a}="${b}"`).join(',')}}`;
    counters.set(k, (counters.get(k) ?? 0) + by);
  },
  render: () => [...counters].map(([k, v]) => `${k} ${v}`).join('\n') + '\n',
  snapshot: () => Object.fromEntries(counters),
};
export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const t = Date.now();
  res.on('finish', () => {
    metrics.inc('http_requests_total', { status: Math.floor(res.statusCode / 100) + 'xx' });
    metrics.inc('http_request_ms_sum', {}, Date.now() - t);
  });
  next();
}
