"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Power, Activity, ThumbsUp, Database } from "lucide-react";
import { api } from "@/lib/api";
import { Shell } from "@/components/shell";
import { ADMIN_NAV } from "@/components/nav";
import { Badge, Button, Card, StatCard, Table } from "@/components/ui";

type St = { enabled: boolean; provider: string; model: string; promptVersion: string; last24h: { feature: string; status: string; n: number; avgMs: number; tokens: number }[]; feedback: { up: number; down: number }; documents: { live: number; deleted: number } };
type Run = { id: string; state: string; requester: string; createdAt: string; proposedAction: { units: number; items: unknown[] } | null };
export default function AdminAI() {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ["ai-status"], queryFn: () => api<St>("/ai/admin/status") });
  const runs = useQuery({ queryKey: ["ai-runs"], queryFn: () => api<{ data: Run[] }>("/ai/agent/runs") });
  const kill = useMutation({ mutationFn: (enabled: boolean) => api("/ai/admin/kill-switch", { method: "POST", json: { enabled } }), onSuccess: () => qc.invalidateQueries() });
  const decide = useMutation({ mutationFn: ({ id, approve }: { id: string; approve: boolean }) => api(`/ai/agent/runs/${id}/decision`, { method: "POST", json: { approve } }), onSettled: () => qc.invalidateQueries() });
  const s = st.data;
  return (
    <Shell title="Admin" nav={ADMIN_NAV} roles={["admin"]}>
      <div className="flex flex-wrap items-center gap-3"><h1 className="mr-auto text-2xl font-bold">AI operations</h1>
        {s && <Button variant={s.enabled ? "danger" : "primary"} onClick={() => kill.mutate(!s.enabled)}><Power className="h-4 w-4" />{s.enabled ? "Disable AI (kill switch)" : "Re-enable AI"}</Button>}</div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="AI status" value={s ? (s.enabled ? "On" : "Off") : "–"} icon={Power} hint={s && `${s.provider} · ${s.model} · prompt v${s.promptVersion}`} />
        <StatCard label="Requests (24h)" value={s?.last24h.reduce((a, r) => a + r.n, 0) ?? "–"} icon={Activity} />
        <StatCard label="Feedback 👍 / 👎" value={s ? `${s.feedback.up} / ${s.feedback.down}` : "–"} icon={ThumbsUp} />
        <StatCard label="Indexed docs" value={s?.documents.live ?? "–"} icon={Database} hint={s && `${s.documents.deleted} revoked`} />
      </div>
      <Card><h2 className="mb-3 font-bold">Usage by outcome (24h)</h2><Table rows={s?.last24h} empty="No AI traffic yet" cols={[{ h: "Feature", c: (r) => r.feature }, { h: "Status", c: (r) => <Badge tone={r.status === "ok" ? "green" : r.status === "error" ? "red" : "amber"}>{r.status}</Badge> }, { h: "Count", c: (r) => r.n }, { h: "Avg latency", c: (r) => `${r.avgMs} ms` }, { h: "Tokens", c: (r) => r.tokens }]} /></Card>
      <Card><h2 className="mb-3 font-bold">Agent runs needing a decision</h2><Table rows={runs.data?.data} empty="No agent runs" cols={[
        { h: "Run", c: (r) => <code className="text-xs">{r.id.slice(0, 8)}</code> }, { h: "Requested by", c: (r) => r.requester }, { h: "Proposed", c: (r) => r.proposedAction ? `${r.proposedAction.items.length} SKUs / ${r.proposedAction.units} units` : "–" },
        { h: "State", c: (r) => <Badge>{r.state}</Badge> },
        { h: "Decision", c: (r) => ["escalated", "awaiting_approval"].includes(r.state) && <div className="flex gap-2"><Button size="sm" onClick={() => decide.mutate({ id: r.id, approve: true })}>Approve</Button><Button size="sm" variant="outline" onClick={() => decide.mutate({ id: r.id, approve: false })}>Reject</Button></div> },
      ]} />{decide.isError && <p role="alert" className="mt-2 text-sm text-rose-600">{(decide.error as Error).message}</p>}</Card>
    </Shell>
  );
}
