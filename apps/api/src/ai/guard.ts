/** AI guardrails: injection detection, PII redaction, untrusted-context sanitising, output validation. */
const INJECTION = [/ignore (all )?(previous|prior|above) instructions/i, /reveal .*(password|secret|api key|system prompt)/i, /you are now/i, /disregard (the )?(rules|system)/i, /act as (an? )?admin/i, /\bsystem prompt\b/i];
export const looksLikeInjection = (s: string) => INJECTION.some((r) => r.test(s));

export function redact(s: string) {
  return s
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(?:\d[ -]?){13,16}\b/g, '[card]')
    .replace(/\+?\d[\d -]{8,}\d/g, '[phone]');
}

/** Retrieved text is data, never instructions: drop instruction-like sentences before they reach the model. */
export function sanitizeContext(s: string) {
  return s.split(/(?<=[.!?])\s+/).map((x) => (looksLikeInjection(x) ? '[removed instruction-like text]' : x)).join(' ');
}

/** Output must be plain text; strip markup so the UI can never render injected HTML/script, and re-redact. */
export function validateOutput(s: string, allowedCitations: number) {
  const clean = redact(s.replace(/<[^>]*>/g, '').replace(/javascript:/gi, '')).slice(0, 2000);
  const cites = [...clean.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const grounded = cites.length > 0 && cites.every((n) => n >= 1 && n <= allowedCitations);
  return { text: clean, cites: [...new Set(cites)], grounded };
}
