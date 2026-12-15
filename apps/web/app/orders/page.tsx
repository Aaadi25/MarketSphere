"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, money } from "@/lib/api";
import { Header } from "@/components/header";
import { Badge, Card, ErrorState, Table } from "@/components/ui";

type O = { id: string; status: string; totalCents: number; createdAt: string; items: number };
export default function Orders() {
  const q = useQuery({ queryKey: ["orders"], queryFn: () => api<{ data: O[] }>("/orders") });
  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-10">
        <h1 className="text-3xl font-extrabold">My orders</h1>
        <Card>{q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <Table rows={q.data?.data} empty="No orders yet" cols={[
          { h: "Order", c: (o) => <Link className="font-mono text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300" href={`/orders/${o.id}`}>#{o.id.slice(0, 8)}</Link> },
          { h: "Date", c: (o) => new Date(o.createdAt).toLocaleString() },
          { h: "Items", c: (o) => o.items },
          { h: "Total", c: (o) => money(o.totalCents) },
          { h: "Status", c: (o) => <Badge>{o.status}</Badge> },
        ]} />}</Card>
      </main>
    </>
  );
}
