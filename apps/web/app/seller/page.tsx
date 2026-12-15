"use client";
import { useQuery } from "@tanstack/react-query";
import { Package, Boxes, AlertTriangle } from "lucide-react";
import { api, money } from "@/lib/api";
import { Shell } from "@/components/shell";
import { SELLER_NAV } from "@/components/nav";
import { Badge, Card, ErrorState, StatCard, Table } from "@/components/ui";

type Sku = { id: string; code: string; attrs: Record<string, string>; priceCents: number; onHand: number; reserved: number };
type P = { id: string; title: string; category: string; status: string; skus: Sku[] };

export default function SellerHome() {
  const q = useQuery({ queryKey: ["seller-products"], queryFn: () => api<{ data: P[] }>("/seller/products?limit=100") });
  const skus = q.data?.data.flatMap((p) => p.skus.map((s) => ({ ...s, title: p.title, status: p.status }))) ?? [];
  const low = skus.filter((s) => s.onHand - s.reserved <= 3);
  return (
    <Shell title="Seller portal" nav={SELLER_NAV} roles={["seller", "admin"]}>
      <h1 className="text-2xl font-bold">Catalog & inventory</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Products" value={q.data?.data.length ?? "–"} icon={Package} />
        <StatCard label="Units on hand" value={skus.reduce((a, s) => a + Number(s.onHand), 0) || "–"} icon={Boxes} />
        <StatCard label="Low stock SKUs" value={q.data ? low.length : "–"} icon={AlertTriangle} hint="≤ 3 available" />
      </div>
      <Card>
        {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> :
          <Table rows={q.data ? skus : undefined} empty="No products yet" cols={[
            { h: "Product", c: (s) => <span className="font-medium">{s.title}</span> },
            { h: "SKU", c: (s) => <code className="text-xs">{s.code}</code> },
            { h: "Variant", c: (s) => Object.values(s.attrs).join(" / ") },
            { h: "Price", c: (s) => money(s.priceCents) },
            { h: "On hand", c: (s) => s.onHand },
            { h: "Reserved", c: (s) => s.reserved },
            { h: "Status", c: (s) => <Badge>{s.status}</Badge> },
          ]} />}
      </Card>
    </Shell>
  );
}
