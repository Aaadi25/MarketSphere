"use client";
import { useRef, useState } from "react";
import { Bot, Send, Square, ThumbsUp, ThumbsDown, X, FileText } from "lucide-react";
import { API_URL, session } from "@/lib/api";
import { useAuth } from "./providers";
import { Button, cx } from "./ui";

type Source = { n: number; title: string; sourceType: string; score: number };
type Turn = { role: "user" | "assistant"; content: string; sources?: Source[]; requestId?: string; grounded?: boolean; error?: boolean; feedback?: "up" | "down" };

/**
 * AI shopping assistant: streaming (SSE over fetch), cancel, history, sources, feedback + correction.
 * Optional by design: every task it helps with is also possible via normal search/orders pages.
 */
export function Assistant() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [correcting, setCorrecting] = useState<number>();
  const abort = useRef<AbortController | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = input.trim();
    if (!message || busy) return;
    const history = turns.filter((t) => !t.error).map(({ role, content }) => ({ role, content }));
    setTurns((t) => [...t, { role: "user", content: message }, { role: "assistant", content: "" }]);
    setInput(""); setBusy(true);
    const ac = new AbortController(); abort.current = ac;
    const patch = (fn: (t: Turn) => Turn) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? fn(t) : t)));
    try {
      const r = await fetch(`${API_URL}/api/v1/ai/assistant`, { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.get()?.accessToken}` }, body: JSON.stringify({ message, history }) });
      if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); throw new Error(j?.error?.message ?? "Assistant unavailable"); }
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n"); buf = parts.pop() ?? "";
        for (const p of parts) {
          const ev = p.match(/^event: (.+)$/m)?.[1]; const data = JSON.parse(p.match(/^data: (.+)$/m)?.[1] ?? "null");
          if (ev === "meta") patch((t) => ({ ...t, sources: data.sources, requestId: data.requestId, grounded: data.grounded }));
          if (ev === "token") patch((t) => ({ ...t, content: t.content + data }));
        }
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") patch((t) => ({ ...t, content: t.content + " …(stopped)" }));
      else patch((t) => ({ ...t, error: true, content: `${(err as Error).message}. You can still use search and your orders page.` }));
    } finally { setBusy(false); abort.current = null; }
  }

  async function feedback(i: number, helpful: boolean, correction?: string) {
    const t = turns[i]; if (!t.requestId) return;
    await fetch(`${API_URL}/api/v1/ai/feedback`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.get()?.accessToken}` }, body: JSON.stringify({ requestId: t.requestId, helpful, ...(correction && { correction }) }) }).catch(() => {});
    setTurns((ts) => ts.map((x, j) => (j === i ? { ...x, feedback: helpful ? "up" : "down" } : x)));
    setCorrecting(helpful ? undefined : i);
  }

  if (!user) return null;
  return (
    <>
      {!open && <button onClick={() => setOpen(true)} aria-label="Open AI assistant" className="fixed bottom-5 right-5 z-40 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-brand-600 to-accent-500 text-white shadow-soft transition hover:scale-105"><Bot className="h-6 w-6" /></button>}
      {open && (
        <section aria-label="AI assistant" className="fixed bottom-5 right-5 z-40 flex h-[32rem] w-[min(24rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-ink-700 dark:bg-ink-800">
          <header className="flex items-center gap-2 bg-gradient-to-r from-brand-700 to-brand-500 px-4 py-3 text-white">
            <Bot className="h-5 w-5" aria-hidden /><div className="flex-1"><p className="text-sm font-bold">Shopping assistant</p><p className="text-[11px] opacity-80">AI-generated · answers cite MarketSphere records</p></div>
            <button onClick={() => setOpen(false)} aria-label="Close assistant"><X className="h-5 w-5" /></button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm" aria-live="polite">
            {!turns.length && <p className="text-slate-500">Ask about shipping, returns, payments or products. Try: <i>&quot;How many days do I have to return an item?&quot;</i></p>}
            {turns.map((t, i) => (
              <div key={i} className={cx("max-w-[90%] rounded-2xl px-3 py-2", t.role === "user" ? "ml-auto bg-brand-600 text-white" : t.error ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40" : "bg-slate-100 dark:bg-ink-700")}>
                {/* rendered as plain text only: model output is never injected as HTML */}
                <p className="whitespace-pre-wrap">{t.content || (busy && i === turns.length - 1 ? <span className="inline-block h-3 w-16 animate-pulse rounded bg-slate-300" /> : "")}</p>
                {!!t.sources?.length && <ul className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-500 dark:border-ink-800">{t.sources.map((s) => <li key={s.n} className="flex items-center gap-1"><FileText className="h-3 w-3" aria-hidden />[{s.n}] {s.title} <span className="opacity-60">({s.sourceType}, sim {s.score})</span></li>)}</ul>}
                {t.role === "assistant" && t.requestId && !busy && (
                  <div className="mt-1 flex items-center gap-1">
                    <button aria-label="Helpful" onClick={() => feedback(i, true)} className={cx("rounded p-1 hover:bg-white/60", t.feedback === "up" && "text-emerald-600")}><ThumbsUp className="h-3.5 w-3.5" /></button>
                    <button aria-label="Not helpful, correct it" onClick={() => feedback(i, false)} className={cx("rounded p-1 hover:bg-white/60", t.feedback === "down" && "text-rose-600")}><ThumbsDown className="h-3.5 w-3.5" /></button>
                  </div>
                )}
                {correcting === i && (
                  <form className="mt-2 flex gap-1" onSubmit={(e) => { e.preventDefault(); const c = new FormData(e.currentTarget).get("c") as string; feedback(i, false, c); setCorrecting(undefined); }}>
                    <label htmlFor={`c-${i}`} className="sr-only">Correct the answer</label>
                    <input id={`c-${i}`} name="c" className="input py-1 text-xs" placeholder="What should it have said?" /><Button size="sm">Send</Button>
                  </form>
                )}
              </div>
            ))}
          </div>
          <form onSubmit={send} className="flex gap-2 border-t border-slate-200 p-3 dark:border-ink-700">
            <label htmlFor="ai-input" className="sr-only">Message</label>
            <input id="ai-input" className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask a question…" maxLength={1000} />
            {busy ? <Button type="button" variant="outline" onClick={() => abort.current?.abort()} aria-label="Stop generating"><Square className="h-4 w-4" /></Button>
              : <Button type="submit" aria-label="Send" disabled={!input.trim()}><Send className="h-4 w-4" /></Button>}
          </form>
        </section>
      )}
    </>
  );
}
