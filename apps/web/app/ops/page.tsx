"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Boxes, Timer, Webhook, RefreshCw, Scale } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/providers";
import { Shell } from "@/components/shell";
import { ADMIN_NAV, OPS_NAV } from "@/components/nav";
import { Badge, Button, Card, ErrorState, StatCard, Table } from "@/components/ui";

type Inv = { skuId: string; code: string; title: string; warehouse: string; onHand: number; reserved: number; available: number };
type Ev = { id: number; provider: string; eventId: string; type: string; receivedAt: string; processedAt: string | null; error: string | null };
export default function Ops() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const canInv = user?.role !== "support";
  const inv = useQuery({ queryKey: ["inventory"], queryFn: () => api<{ data: Inv[] }>("/inventory"), enabled: !!user && canInv });
  const ev = useQuery({ queryKey: ["webhooks"], queryFn: () => api<{ data: Ev[] }>("/ops/webhooks"), enabled: !!user });
  const act = useMutation({ mutationFn: (path: string) => api(path, { method: "POST" }), onSettled: () => qc.invalidateQueries() });
  const low = inv.data?.data.filter((i) => i.available <= 3) ?? [];
  return (
    <Shell title="Operations" nav={user?.role === "admin" ? ADMIN_NAV : OPS_NAV} roles={["warehouse", "support", "admin"]}>
      <h1 className="text-2xl font-bold">Inventory & incident console</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Tracked SKUs" value={inv.data?.data.length ?? "–"} icon={Boxes} />
        <StatCard label="Low stock" value={inv.data ? low.length : "–"} icon={AlertTriangle} hint="≤ 3 available" />
        <StatCard label="Unprocessed webhooks" value={ev.data?.data.filter((e) => !e.processedAt).length ?? "–"} icon={Webhook} />
      </div>
      <Card className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => act.mutate("/ops/reservations/expire")}><Timer className="h-4 w-4" />Expire stale reservations</Button>
        {user?.role !== "support" && <Button variant="outline" onClick={() => act.mutate("/ops/webhooks/replay")}><RefreshCw className="h-4 w-4" />Replay failed carrier callbacks</Button>}
        {user?.role !== "support" && <Button variant="outline" onClick={() => act.mutate("/ops/inventory/reconcile")}><Scale className="h-4 w-4" />Reconcile reserved stock</Button>}
        {act.data != null && <pre className="w-full overflow-x-auto rounded-xl bg-slate-50 p-3 text-xs dark:bg-ink-700">{JSON.stringify(act.data, null, 2)}</pre>}
        {act.isError && <p role="alert" className="text-sm text-rose-600">{(act.error as Error).message}</p>}
      </Card>
      {canInv && <Card><h2 className="mb-3 font-bold">Stock by warehouse (lowest first)</h2>{inv.isError ? <ErrorState error={inv.error} /> : <Table rows={inv.data?.data.slice(0, 25)} cols={[
        { h: "SKU", c: (i) => <code className="text-xs">{i.code}</code> }, { h: "Product", c: (i) => i.title }, { h: "Warehouse", c: (i) => i.warehouse },
        { h: "On hand", c: (i) => i.onHand }, { h: "Reserved", c: (i) => i.reserved }, { h: "Available", c: (i) => <Badge tone={i.available <= 0 ? "red" : i.available <= 3 ? "amber" : "green"}>{String(i.available)}</Badge> },
      ]} />}</Card>}
      <Card><h2 className="mb-3 font-bold">Webhook log</h2>{ev.isError ? <ErrorState error={ev.error} /> : <Table rows={ev.data?.data} empty="No webhook events yet" cols={[
        { h: "Provider", c: (e) => e.provider }, { h: "Event", c: (e) => <code className="text-xs">{e.eventId}</code> }, { h: "Type", c: (e) => e.type },
        { h: "Received", c: (e) => new Date(e.receivedAt).toLocaleTimeString() }, { h: "State", c: (e) => <Badge tone={e.processedAt ? "green" : "red"}>{e.processedAt ? "processed" : e.error ?? "pending"}</Badge> },
      ]} />}</Card>
    </Shell>
  );
}
