"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DollarSign, ShoppingCart, Users, Undo2 } from "lucide-react";
import { api, money } from "@/lib/api";
import { Shell } from "@/components/shell";
import { ADMIN_NAV } from "@/components/nav";
import { Badge, Button, Card, ErrorState, StatCard } from "@/components/ui";
import { BarChart, SettlementsTable } from "@/components/panels";

type Rep = { totals: { gmv: number; orders: number; refunds: number; customers: number }; byStatus: { status: string; n: number }[]; daily: { day: string; cents: number }[]; sellers: { name: string; cents: number }[] };
export default function Reports() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["reports"], queryFn: () => api<Rep>("/admin/reports") });
  const today = new Date().toISOString().slice(0, 10);
  const [period, setPeriod] = useState({ periodStart: today, periodEnd: today });
  const run = useMutation({ mutationFn: () => api<{ created: number; note?: string }>("/admin/settlements/run", { method: "POST", json: period }), onSuccess: () => qc.invalidateQueries({ queryKey: ["settlements"] }) });
  const r = q.data;
  return (
    <Shell title="Admin" nav={ADMIN_NAV} roles={["admin"]}>
      <h1 className="text-2xl font-bold">Marketplace reports</h1>
      {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="GMV" value={r ? money(r.totals.gmv) : "–"} icon={DollarSign} /><StatCard label="Orders" value={r?.totals.orders ?? "–"} icon={ShoppingCart} />
          <StatCard label="Refunded" value={r ? money(r.totals.refunds) : "–"} icon={Undo2} /><StatCard label="Customers" value={r?.totals.customers ?? "–"} icon={Users} />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2"><h2 className="mb-4 font-bold">Revenue, last 14 days</h2>{r ? <BarChart label="Daily revenue" data={r.daily.map((d) => ({ k: d.day, v: d.cents }))} /> : <div className="skeleton h-48" />}</Card>
          <Card><h2 className="mb-4 font-bold">Orders by status</h2><ul className="space-y-2">{r?.byStatus.map((s) => <li key={s.status} className="flex justify-between"><Badge>{s.status}</Badge><b>{s.n}</b></li>)}</ul>
            <h2 className="mb-2 mt-6 font-bold">Sales by seller</h2><ul className="space-y-2 text-sm">{r?.sellers.map((s) => <li key={s.name} className="flex justify-between"><span>{s.name}</span><b>{money(s.cents)}</b></li>)}</ul></Card>
        </div>
      </>}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto font-bold">Seller settlements</h2>
          <label className="text-sm">From <input type="date" className="input" value={period.periodStart} onChange={(e) => setPeriod({ ...period, periodStart: e.target.value })} /></label>
          <label className="text-sm">To <input type="date" className="input" value={period.periodEnd} onChange={(e) => setPeriod({ ...period, periodEnd: e.target.value })} /></label>
          <Button onClick={() => run.mutate()} loading={run.isPending}>Run settlement</Button>
        </div>
        {run.data && <p className="text-sm text-emerald-600">Created {run.data.created} settlement(s). {run.data.note}</p>}
        {run.isError && <p role="alert" className="text-sm text-rose-600">{(run.error as Error).message}</p>}
        <SettlementsTable />
      </Card>
    </Shell>
  );
}
