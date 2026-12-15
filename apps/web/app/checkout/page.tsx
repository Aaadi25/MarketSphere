"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Lock, Tag } from "lucide-react";
import { api, money, ApiError } from "@/lib/api";
import { Header } from "@/components/header";
import { useCart } from "@/components/cart";
import { useAuth } from "@/components/providers";
import { Button, Card, Empty, Field, ProductArt } from "@/components/ui";

const Address = z.object({
  name: z.string().trim().min(2, "Enter your full name"), line1: z.string().trim().min(3, "Enter a street address"),
  city: z.string().trim().min(2, "Enter a city"), postcode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,10}$/, "3–10 letters/digits"),
  country: z.string().trim().length(2, "2-letter code, e.g. US"),
});

export default function Checkout() {
  const { user } = useAuth();
  const cart = useCart();
  const router = useRouter();
  const qc = useQueryClient();
  const [addr, setAddr] = useState({ name: "", line1: "", city: "", postcode: "", country: "US" });
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // one key per checkout attempt: double-clicks / retries return the same order
  const [idemKey] = useState(() => crypto.randomUUID());

  async function place(e: React.FormEvent) {
    e.preventDefault();
    const v = Address.safeParse(addr);
    if (!v.success) return setErrors(Object.fromEntries(v.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({}); setBusy(true);
    try {
      const r = await api<{ order: { id: string } }>("/checkout", { method: "POST", idempotencyKey: idemKey, json: { shippingAddress: v.data, ...(code && { discountCode: code }) } });
      qc.invalidateQueries({ queryKey: ["cart"] });
      router.push(`/orders/${r.order.id}?pay=1`);
    } catch (err) {
      const e = err as ApiError;
      setErrors(e.details ? Object.fromEntries(e.details.map((d) => [d.path.split(".").pop()!, d.message])) : { form: e.message });
    } finally { setBusy(false); }
  }

  const items = cart.data?.items ?? [];
  const f = (k: keyof typeof addr, label: string, ac: string) => (
    <Field label={label} error={errors[k]}><input className="input" autoComplete={ac} aria-invalid={!!errors[k]} value={addr[k]} onChange={(e) => setAddr({ ...addr, [k]: e.target.value })} /></Field>
  );
  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="mb-6 text-3xl font-extrabold">Checkout</h1>
        {user?.role !== "customer" ? <Empty title="Sign in as a customer to check out" /> : cart.data && !items.length ? <Empty title="Your cart is empty" /> : (
          <form onSubmit={place} noValidate className="grid gap-6 md:grid-cols-[1fr_360px]">
            <Card className="space-y-4">
              <h2 className="font-bold">Shipping address</h2>
              {f("name", "Full name", "name")}{f("line1", "Address", "address-line1")}
              <div className="grid grid-cols-3 gap-3">{f("city", "City", "address-level2")}{f("postcode", "Postcode", "postal-code")}{f("country", "Country", "country")}</div>
              <Field label="Discount code" error={errors.discountCode}>
                <div className="relative"><Tag className="absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden /><input className="input pl-9 uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="WELCOME10" /></div>
              </Field>
            </Card>
            <Card className="h-fit space-y-4">
              <h2 className="font-bold">Order summary</h2>
              {items.map((i) => (
                <div key={i.skuId} className="flex items-center gap-3 text-sm">
                  <ProductArt hue={i.hue} title={i.title} className="h-12 w-12 shrink-0 rounded-lg [&_span]:text-sm" />
                  <span className="flex-1">{i.title} <span className="text-slate-500">× {i.qty}</span></span><span className="font-semibold">{money(i.qty * i.unitPriceCents)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-3 text-lg font-bold dark:border-ink-700"><span>Subtotal</span><span>{money(cart.data?.subtotalCents ?? 0)}</span></div>
              <p className="text-xs text-slate-500">Discounts and final total are calculated by the server. Stock is held for 15 minutes after you place the order.</p>
              {errors.form && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{errors.form}</p>}
              <Button type="submit" variant="accent" size="lg" className="w-full" loading={busy}><Lock className="h-4 w-4" aria-hidden />Place order</Button>
            </Card>
          </form>
        )}
      </main>
    </>
  );
}
