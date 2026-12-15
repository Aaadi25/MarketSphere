"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Store, Users, LayoutDashboard } from "lucide-react";
import { api } from "@/lib/api";
import { Shell } from "@/components/shell";
import { ADMIN_NAV } from "@/components/nav";
import { Badge, Button, Card, ErrorState, StatCard, Table } from "@/components/ui";

type S = { id: string; name: string; slug: string; status: string; commission_bps: number; products: number };

export default function AdminHome() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-sellers"], queryFn: () => api<{ data: S[] }>("/admin/sellers") });
  const m = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api(`/admin/sellers/${id}`, { method: "PATCH", json: { status } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-sellers"] }) });
  const d = q.data?.data;
  return (
    <Shell title="Admin" nav={ADMIN_NAV} roles={["admin"]}>
      <h1 className="text-2xl font-bold">Seller management</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Sellers" value={d?.length ?? "–"} icon={Users} />
        <StatCard label="Approved" value={d?.filter((s) => s.status === "approved").length ?? "–"} icon={Store} />
        <StatCard label="Pending review" value={d?.filter((s) => s.status === "pending").length ?? "–"} icon={LayoutDashboard} />
      </div>
      <Card>
        {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> :
          <Table rows={d} cols={[
            { h: "Seller", c: (s) => <span className="font-medium">{s.name}</span> },
            { h: "Products", c: (s) => s.products },
            { h: "Commission", c: (s) => `${s.commission_bps / 100}%` },
            { h: "Status", c: (s) => <Badge>{s.status}</Badge> },
            { h: "Action", c: (s) => s.status === "approved"
              ? <Button size="sm" variant="outline" onClick={() => m.mutate({ id: s.id, status: "suspended" })}>Suspend</Button>
              : <Button size="sm" onClick={() => m.mutate({ id: s.id, status: "approved" })}>Approve</Button> },
          ]} />}
        {m.isError && <p role="alert" className="mt-2 text-sm text-rose-600">{(m.error as Error).message}</p>}
      </Card>
    </Shell>
  );
}
