import { config } from '../lib/config.js';
import { tokens } from './embed.js';

export type Msg = { role: 'system' | 'user' | 'assistant'; content: string };
export type Completion = { text: string; tokensIn: number; tokensOut: number; model: string; provider: string };
export interface Provider { name: string; model: string; complete(msgs: Msg[], opts: { maxTokens: number; signal?: AbortSignal }): Promise<Completion> }
export class ProviderError extends Error { constructor(public code: 'TIMEOUT' | 'RATE_LIMIT' | 'UPSTREAM' | 'DISABLED', msg: string) { super(msg); } }

/**
 * Deterministic MOCK provider (default). Extractive: picks the context sentences with the highest word overlap
 * with the question and cites them. Same input -> same output, so tests and evals are reproducible.
 */
export class MockProvider implements Provider {
  name = 'mock'; model = config.aiModel;
  failMode: null | 'timeout' | 'error' = null;
  async complete(msgs: Msg[], { maxTokens, signal }: { maxTokens: number; signal?: AbortSignal }): Promise<Completion> {
    if (signal?.aborted) throw new ProviderError('TIMEOUT', 'aborted');
    if (this.failMode === 'timeout') throw new ProviderError('TIMEOUT', 'mock timeout');
    if (this.failMode === 'error') throw new ProviderError('UPSTREAM', 'mock upstream 503');
    const user = msgs.filter((m) => m.role === 'user').at(-1)?.content ?? '';
    const q = new Set(tokens(user.split('QUESTION:').at(-1) ?? '').filter((t) => t.length > 2));
    const ctx = [...user.matchAll(/\[(\d+)\] ([^\n]+)/g)].map((m) => ({ n: m[1], text: m[2] }));
    const scored = ctx.flatMap((c) => c.text.split(/(?<=[.!?])\s+/).map((s) => ({ n: c.n, s, score: tokens(s).filter((t) => q.has(t)).length })))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.n.localeCompare(b.n)).slice(0, 2);
    const text = scored.length ? scored.map((x) => `${x.s.trim()} [${x.n}]`).join(' ') : "I don't know based on MarketSphere's records. Try the search bar or contact support.";
    const out = text.split(' ').slice(0, maxTokens).join(' ');
    return { text: out, tokensIn: tokens(msgs.map((m) => m.content).join(' ')).length, tokensOut: tokens(out).length, model: this.model, provider: this.name };
  }
}

/** Any OpenAI-compatible /chat/completions endpoint (hosted or local, e.g. Ollama/vLLM). Credentials stay server-side. */
export class OpenAICompatProvider implements Provider {
  name = 'openai-compatible'; model = config.aiModel;
  async complete(msgs: Msg[], { maxTokens, signal }: { maxTokens: number; signal?: AbortSignal }): Promise<Completion> {
    const r = await fetch(`${config.aiBaseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', ...(config.aiApiKey && { Authorization: `Bearer ${config.aiApiKey}` }) },
      body: JSON.stringify({ model: this.model, messages: msgs, max_tokens: maxTokens, temperature: 0 }),
    }).catch((e) => { throw new ProviderError(e?.name === 'AbortError' ? 'TIMEOUT' : 'UPSTREAM', 'provider unreachable'); });
    if (r.status === 429) throw new ProviderError('RATE_LIMIT', 'provider rate limited');
    if (!r.ok) throw new ProviderError('UPSTREAM', `provider ${r.status}`);
    const j: any = await r.json();
    return { text: String(j.choices?.[0]?.message?.content ?? ''), tokensIn: j.usage?.prompt_tokens ?? 0, tokensOut: j.usage?.completion_tokens ?? 0, model: this.model, provider: this.name };
  }
}

export const provider: Provider = config.aiProvider === 'openai-compatible' && config.aiBaseUrl ? new OpenAICompatProvider() : new MockProvider();

/** Timeout + bounded exponential backoff; retries only transient errors (timeout / 429 / 5xx). */
export async function completeWithRetry(msgs: Msg[], maxTokens: number, outer?: AbortSignal, attempts = 3) {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    if (outer?.aborted) throw new ProviderError('TIMEOUT', 'cancelled by client');
    const signal = AbortSignal.any([AbortSignal.timeout(config.aiTimeoutMs), ...(outer ? [outer] : [])]);
    try { return await provider.complete(msgs, { maxTokens, signal }); }
    catch (e) { last = e; if (!(e instanceof ProviderError) || e.code === 'DISABLED') throw e; await new Promise((r) => setTimeout(r, Math.min(100 * 2 ** i, 1000))); }
  }
  throw last;
}
