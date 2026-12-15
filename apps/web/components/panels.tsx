"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, money } from "@/lib/api";
import { Badge, Button, Card, ErrorState, Table } from "./ui";

type R = { id: string; orderId: string; title: string; qty: number; reason: string; status: string; unitPriceCents: number };
/** Returns queue shared by seller portal and support/admin ops. Server enforces who may decide. */
export function ReturnsPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["returns"], queryFn: () => api<{ data: R[] }>("/returns") });
  const m = useMutation({ mutationFn: ({ id, decision }: { id: string; decision: string }) => api(`/returns/${id}/decision`, { method: "POST", json: { decision } }), onSettled: () => qc.invalidateQueries({ queryKey: ["returns"] }) });
  return (
    <Card>
      {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <Table rows={q.data?.data} empty="No return requests" cols={[
        { h: "Order", c: (r) => <code className="text-xs">#{r.orderId.slice(0, 8)}</code> },
        { h: "Item", c: (r) => r.title }, { h: "Qty", c: (r) => r.qty }, { h: "Value", c: (r) => money(r.unitPriceCents * r.qty) },
        { h: "Reason", c: (r) => <span className="text-slate-500">{r.reason}</span> }, { h: "Status", c: (r) => <Badge>{r.status}</Badge> },
        { h: "Decision", c: (r) => r.status === "requested" && <div className="flex gap-2"><Button size="sm" onClick={() => m.mutate({ id: r.id, decision: "approve" })}>Approve & refund</Button><Button size="sm" variant="outline" onClick={() => m.mutate({ id: r.id, decision: "reject" })}>Reject</Button></div> },
      ]} />}
      {m.isError && <p role="alert" className="mt-2 text-sm text-rose-600">{(m.error as Error).message}</p>}
    </Card>
  );
}

type S = { id: string; seller: string; periodStart: string; periodEnd: string; grossCents: number; commissionCents: number; refundsCents: number; netCents: number; status: string };
export function SettlementsTable() {
  const q = useQuery({ queryKey: ["settlements"], queryFn: () => api<{ data: S[] }>("/settlements") });
  return q.isError ? <ErrorState error={q.error} /> : <Table rows={q.data?.data} empty="No settlements yet. Admin runs them per period." cols={[
    { h: "Seller", c: (s) => s.seller }, { h: "Period", c: (s) => `${s.periodStart.slice(0, 10)} → ${s.periodEnd.slice(0, 10)}` },
    { h: "Gross", c: (s) => money(s.grossCents) }, { h: "Commission", c: (s) => <span className="text-rose-600">−{money(s.commissionCents)}</span> },
    { h: "Refunds", c: (s) => <span className="text-rose-600">−{money(s.refundsCents)}</span> }, { h: "Net payout", c: (s) => <b>{money(s.netCents)}</b> }, { h: "Status", c: (s) => <Badge>{s.status}</Badge> },
  ]} />;
}

/** Tiny dependency-free bar chart. */
export function BarChart({ data, label }: { data: { k: string; v: number }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.v));
  return (
    <figure aria-label={label}>
      <div className="flex h-48 items-end gap-1.5">
        {data.map((d) => (
          <div key={d.k} className="group flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[10px] font-semibold text-slate-500 opacity-0 transition group-hover:opacity-100">{money(d.v)}</span>
            <div className="w-full rounded-t-lg bg-gradient-to-t from-brand-600 to-brand-400 transition group-hover:from-accent-500 group-hover:to-accent-400" style={{ height: `${Math.max(2, (d.v / max) * 100)}%` }} title={`${d.k}: ${money(d.v)}`} />
            <span className="text-[10px] text-slate-500">{d.k}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}
