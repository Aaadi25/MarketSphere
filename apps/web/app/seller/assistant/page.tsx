"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bot, Check, X, Wand2 } from "lucide-react";
import { api } from "@/lib/api";
import { Shell } from "@/components/shell";
import { SELLER_NAV } from "@/components/nav";
import { Badge, Button, Card, Field, Table } from "@/components/ui";

type Run = { id: string; state: string; plan: { skuId: string; code?: string; qty: number }[]; log: string[] };
type Cls = { category: string | null; confidence: number; needsReview: boolean; evidence: string[]; mode: string; message?: string };

export default function SellerAssistant() {
  const qc = useQueryClient();
  const [run, setRun] = useState<Run>();
  const start = useMutation({ mutationFn: () => api<Run>("/ai/agent/restock", { method: "POST", idempotencyKey: crypto.randomUUID(), json: { threshold: 10 } }), onSuccess: setRun });
  const decide = useMutation({ mutationFn: (approve: boolean) => api<Run>(`/ai/agent/runs/${run!.id}/decision`, { method: "POST", json: { approve } }), onSuccess: (r) => { setRun(r); qc.invalidateQueries(); } });
  const runs = useQuery({ queryKey: ["runs", run?.state], queryFn: () => api<{ data: { id: string; state: string; createdAt: string }[] }>("/ai/agent/runs") });
  const [listing, setListing] = useState({ title: "", description: "" });
  const cls = useMutation({ mutationFn: () => api<Cls>("/ai/classify", { method: "POST", json: listing }) });
  return (
    <Shell title="Seller portal" nav={SELLER_NAV} roles={["seller"]}>
      <h1 className="text-2xl font-bold">AI assistant</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4">
          <div className="flex items-center gap-2"><Bot className="h-5 w-5 text-brand-600" aria-hidden /><h2 className="font-bold">Restock agent</h2><Badge tone="violet">needs your approval</Badge></div>
          <p className="text-sm text-slate-500">The agent checks your low-stock SKUs and drafts a restock. Nothing changes until you approve. Large plans are escalated to an admin.</p>
          <Button onClick={() => start.mutate()} loading={start.isPending}>Analyse my stock</Button>
          {(start.isError || decide.isError) && <p role="alert" className="text-sm text-rose-600">{((start.error ?? decide.error) as Error).message}</p>}
          {run && (
            <div className="space-y-3 rounded-xl bg-slate-50 p-4 dark:bg-ink-700/50">
              <p className="text-sm">State: <Badge>{run.state}</Badge></p>
              <ol className="list-decimal pl-5 text-xs text-slate-500">{run.log.map((l, i) => <li key={i}>{l}</li>)}</ol>
              {!!run.plan.length && <Table rows={run.plan} cols={[{ h: "SKU", c: (p) => <code className="text-xs">{p.code ?? p.skuId.slice(0, 8)}</code> }, { h: "Add units", c: (p) => `+${p.qty}` }]} />}
              {run.state === "awaiting_approval" && <div className="flex gap-2"><Button onClick={() => decide.mutate(true)} loading={decide.isPending}><Check className="h-4 w-4" />Approve & restock</Button><Button variant="outline" onClick={() => decide.mutate(false)}><X className="h-4 w-4" />Reject</Button></div>}
            </div>
          )}
          <h3 className="pt-2 text-sm font-semibold">Recent runs</h3>
          <Table rows={runs.data?.data.slice(0, 5)} empty="No runs yet" cols={[{ h: "Run", c: (r) => <code className="text-xs">{r.id.slice(0, 8)}</code> }, { h: "When", c: (r) => new Date(r.createdAt).toLocaleString() }, { h: "State", c: (r) => <Badge>{r.state}</Badge> }]} />
        </Card>
        <Card className="space-y-4">
          <div className="flex items-center gap-2"><Wand2 className="h-5 w-5 text-accent-500" aria-hidden /><h2 className="font-bold">Listing category helper</h2></div>
          <Field label="Product title"><input className="input" value={listing.title} onChange={(e) => setListing({ ...listing, title: e.target.value })} placeholder="e.g. Noise cancelling earbuds" /></Field>
          <Field label="Description"><textarea className="input" rows={3} value={listing.description} onChange={(e) => setListing({ ...listing, description: e.target.value })} /></Field>
          <Button variant="accent" onClick={() => cls.mutate()} disabled={listing.title.trim().length < 2} loading={cls.isPending}>Suggest category</Button>
          {cls.data && (cls.data.category ? (
            <div className="rounded-xl bg-slate-50 p-4 text-sm dark:bg-ink-700/50">
              <p>Suggestion: <b>{cls.data.category}</b> · confidence {Math.round(cls.data.confidence * 100)}% {cls.data.needsReview && <Badge tone="amber">please review</Badge>}</p>
              <p className="text-xs text-slate-500">Evidence words: {cls.data.evidence.join(", ") || "none"} · {cls.data.mode} · AI suggestion, not verified</p>
            </div>) : <p className="text-sm text-slate-500">{cls.data.message}</p>)}
        </Card>
      </div>
    </Shell>
  );
}
