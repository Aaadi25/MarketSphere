"use client";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CheckCircle2, Circle, CreditCard, Truck, XCircle, RotateCcw } from "lucide-react";
import { api, money } from "@/lib/api";
import { Header } from "@/components/header";
import { Badge, Button, Card, ErrorState, ProductArt, cx } from "@/components/ui";

type Order = { id: string; status: string; subtotalCents: number; discountCents: number; totalCents: number; createdAt: string;
  items: { id: string; title: string; qty: number; unitPriceCents: number; status: string; attrs: Record<string, string>; hue: number }[];
  events: { status: string; note: string | null; at: string }[]; shipments: { id: string; trackingNo: string; status: string; carrier: string }[];
  payment: { provider: string; status: string; providerRef: string } | null; returns: { orderItemId: string; status: string }[] };
const STEPS = ["pending_payment", "paid", "fulfilled", "delivered"];

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["order", id], queryFn: () => api<Order>(`/orders/${id}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["order", id] });
  const pay = useMutation({ mutationFn: (outcome: string) => api("/payments/mock/pay", { method: "POST", json: { orderId: id, outcome } }), onSuccess: refresh });
  const cancel = useMutation({ mutationFn: () => api(`/orders/${id}/cancel`, { method: "POST" }), onSuccess: refresh });
  const [returning, setReturning] = useState<string>();
  const ret = useMutation({ mutationFn: (v: { orderItemId: string; reason: string }) => api("/returns", { method: "POST", json: { ...v, qty: 1 } }), onSuccess: () => { setReturning(undefined); refresh(); } });
  const o = q.data;
  const reached = (s: string) => o && o.events.some((e) => e.status === s || (s === "fulfilled" && e.status === "partially_fulfilled"));

  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-10">
        {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : !o ? <div className="skeleton h-64" /> : (<>
          <div className="flex flex-wrap items-center gap-3"><h1 className="text-3xl font-extrabold">Order #{o.id.slice(0, 8)}</h1><Badge>{o.status}</Badge></div>
          {o.status === "pending_payment" && (
            <Card className="flex flex-wrap items-center gap-3 border-accent-400/50 bg-accent-400/10">
              <CreditCard className="h-6 w-6 text-accent-600" aria-hidden />
              <p className="flex-1 text-sm"><b>Complete payment.</b> Sandbox MockPay: no real money moves. Stock is reserved for you until it expires.</p>
              <Button variant="accent" loading={pay.isPending} onClick={() => pay.mutate("succeeded")}>Pay {money(o.totalCents)}</Button>
              <Button variant="outline" onClick={() => pay.mutate("failed")}>Simulate decline</Button>
              <Button variant="ghost" onClick={() => cancel.mutate()}><XCircle className="h-4 w-4" />Cancel</Button>
            </Card>
          )}
          {(pay.isError || cancel.isError) && <p role="alert" className="text-sm text-rose-600">{((pay.error ?? cancel.error) as Error).message}</p>}
          <Card>
            <h2 className="mb-5 font-bold">Tracking</h2>
            <ol className="grid gap-4 sm:grid-cols-4" aria-label="Order progress">
              {STEPS.map((s, i) => (
                <li key={s} className="relative flex items-center gap-3 sm:flex-col sm:text-center">
                  {i > 0 && <span className={cx("absolute right-1/2 top-4 hidden h-0.5 w-full sm:block", reached(s) ? "bg-brand-500" : "bg-slate-200 dark:bg-ink-700")} aria-hidden />}
                  <span className="relative z-10 rounded-full bg-white dark:bg-ink-800">{reached(s) ? <CheckCircle2 className="h-8 w-8 text-brand-600" /> : <Circle className="h-8 w-8 text-slate-300" />}</span>
                  <span className={cx("text-sm font-semibold capitalize", !reached(s) && "text-slate-400")}>{s.replace("_", " ")}</span>
                </li>
              ))}
            </ol>
            <ul className="mt-6 space-y-2 border-t pt-4 text-sm dark:border-ink-700">
              {o.events.map((e, i) => <li key={i} className="flex gap-3"><span className="w-40 shrink-0 text-slate-500">{new Date(e.at).toLocaleString()}</span><Badge>{e.status}</Badge><span className="text-slate-600 dark:text-slate-300">{e.note}</span></li>)}
            </ul>
            {!!o.shipments.length && <div className="mt-4 flex flex-wrap gap-2">{o.shipments.map((s) => <span key={s.id} className="inline-flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-1.5 text-xs dark:bg-ink-700"><Truck className="h-4 w-4" />{s.carrier} · {s.trackingNo} · <Badge>{s.status}</Badge></span>)}</div>}
          </Card>
          <Card className="space-y-3">
            <h2 className="font-bold">Items</h2>
            {o.items.map((it) => {
              const r = o.returns.find((x) => x.orderItemId === it.id);
              return (
                <div key={it.id} className="flex flex-wrap items-center gap-3 border-b pb-3 last:border-0 dark:border-ink-700">
                  <ProductArt hue={it.hue} title={it.title} className="h-14 w-14 rounded-lg [&_span]:text-base" />
                  <div className="flex-1"><p className="font-semibold">{it.title}</p><p className="text-xs text-slate-500">{Object.values(it.attrs).join(" / ")} · Qty {it.qty}</p></div>
                  <Badge>{it.status}</Badge><span className="w-20 text-right font-semibold">{money(it.unitPriceCents * it.qty)}</span>
                  {r ? <Badge>{`return ${r.status}`}</Badge> : ["shipped", "delivered"].includes(it.status) && (returning === it.id ? (
                    <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); const reason = new FormData(e.currentTarget).get("reason") as string; ret.mutate({ orderItemId: it.id, reason }); }}>
                      <label className="sr-only" htmlFor={`r-${it.id}`}>Return reason</label>
                      <input id={`r-${it.id}`} name="reason" required minLength={3} className="input" placeholder="Reason for return" />
                      <Button size="sm" loading={ret.isPending}>Submit</Button>
                    </form>
                  ) : <Button size="sm" variant="outline" onClick={() => setReturning(it.id)}><RotateCcw className="h-3.5 w-3.5" />Return</Button>)}
                </div>
              );
            })}
            {ret.isError && <p role="alert" className="text-sm text-rose-600">{(ret.error as Error).message}</p>}
            <div className="space-y-1 pt-2 text-right text-sm"><p>Subtotal {money(o.subtotalCents)}</p>{o.discountCents > 0 && <p className="text-emerald-600">Discount −{money(o.discountCents)}</p>}<p className="text-lg font-bold">Total {money(o.totalCents)}</p>{o.payment && <p className="text-xs text-slate-500">{o.payment.provider} (sandbox) · {o.payment.status}</p>}</div>
          </Card>
        </>)}
      </main>
    </>
  );
}
