"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { api, money } from "@/lib/api";
import { Shell } from "@/components/shell";
import { SELLER_NAV } from "@/components/nav";
import { Badge, Button, Card, ErrorState, Table } from "@/components/ui";

type I = { itemId: string; orderId: string; title: string; qty: number; unitPriceCents: number; itemStatus: string; orderStatus: string; city: string; createdAt: string };
export default function SellerOrders() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["seller-orders"], queryFn: () => api<{ data: I[] }>("/seller/orders?limit=100") });
  const ship = useMutation({ mutationFn: (i: I) => api("/shipments", { method: "POST", json: { orderId: i.orderId, itemIds: [i.itemId] } }), onSettled: () => qc.invalidateQueries({ queryKey: ["seller-orders"] }) });
  return (
    <Shell title="Seller portal" nav={SELLER_NAV} roles={["seller"]}>
      <h1 className="text-2xl font-bold">Orders to fulfil</h1>
      <p className="text-sm text-slate-500">You only see your own line items. Customer details are limited to the destination city.</p>
      <Card>{q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <Table rows={q.data?.data} empty="No paid orders yet" cols={[
        { h: "Order", c: (i) => <code className="text-xs">#{i.orderId.slice(0, 8)}</code> }, { h: "Item", c: (i) => i.title }, { h: "Qty", c: (i) => i.qty },
        { h: "Value", c: (i) => money(i.qty * i.unitPriceCents) }, { h: "Ship to", c: (i) => i.city }, { h: "Item", c: (i) => <Badge>{i.itemStatus}</Badge> }, { h: "Order status", c: (i) => <Badge>{i.orderStatus}</Badge> },
        { h: "Action", c: (i) => i.itemStatus === "pending" && ["paid", "partially_fulfilled"].includes(i.orderStatus) && <Button size="sm" onClick={() => ship.mutate(i)} loading={ship.isPending && ship.variables?.itemId === i.itemId}><Truck className="h-3.5 w-3.5" />Ship</Button> },
      ]} />}{ship.isError && <p role="alert" className="mt-2 text-sm text-rose-600">{(ship.error as Error).message}</p>}</Card>
    </Shell>
  );
}
