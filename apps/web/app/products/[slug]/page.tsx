"use client";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ShoppingBag, Store, Check } from "lucide-react";
import { api, money } from "@/lib/api";
import { Header } from "@/components/header";
import { Badge, Button, Card, ErrorState, ProductArt, Stars, cx } from "@/components/ui";
import { AddToCart } from "@/components/cart";

type Sku = { id: string; code: string; attrs: Record<string, string>; priceCents: number; compareAtCents: number | null; available: number };
type Product = { id: string; title: string; description: string; category: string; brand: string; hue: number; rating: number; ratingCount: number; sellerName: string; skus: Sku[]; reviews: { id: string; rating: number; body: string; author: string }[] };

export default function ProductPage() {
  const { slug } = useParams<{ slug: string }>();
  const q = useQuery({ queryKey: ["product", slug], queryFn: () => api<Product>(`/products/${slug}`) });
  const [skuId, setSkuId] = useState<string>();
  useEffect(() => { if (q.data && !skuId) setSkuId(q.data.skus.find((s) => s.available > 0)?.id ?? q.data.skus[0]?.id); }, [q.data, skuId]);
  const p = q.data;
  const sku = p?.skus.find((s) => s.id === skuId);
  return (
    <>
      <Header />
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Link href="/" className="mb-6 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline dark:text-brand-300"><ChevronLeft className="h-4 w-4" aria-hidden />Back to shop</Link>
        {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : !p ? (
          <div className="grid gap-8 md:grid-cols-2"><div className="skeleton aspect-square" /><div className="space-y-4"><div className="skeleton h-8 w-3/4" /><div className="skeleton h-5 w-1/3" /><div className="skeleton h-24" /></div></div>
        ) : (
          <div className="grid gap-10 md:grid-cols-2">
            <ProductArt hue={p.hue} title={p.title} className="aspect-square rounded-3xl shadow-soft" />
            <div className="space-y-5">
              <div className="flex items-center gap-2"><Badge tone="violet">{p.category}</Badge><span className="flex items-center gap-1 text-sm text-slate-500"><Store className="h-4 w-4" aria-hidden />{p.sellerName}</span></div>
              <h1 className="text-3xl font-extrabold tracking-tight">{p.title}</h1>
              <Stars value={p.rating} count={p.ratingCount} />
              {sku && <div className="flex items-baseline gap-3"><span className="text-3xl font-bold text-brand-700 dark:text-brand-300">{money(sku.priceCents)}</span>{sku.compareAtCents && <span className="text-lg text-slate-400 line-through">{money(sku.compareAtCents)}</span>}</div>}
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">Choose variant</legend>
                <div className="flex flex-wrap gap-2">
                  {p.skus.map((s) => (
                    <button key={s.id} onClick={() => setSkuId(s.id)} aria-pressed={s.id === skuId} disabled={s.available <= 0}
                      className={cx("flex items-center gap-1.5 rounded-xl border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40", s.id === skuId ? "border-brand-600 bg-brand-50 text-brand-700 ring-4 ring-brand-100 dark:bg-brand-900/40 dark:text-brand-200 dark:ring-brand-900" : "border-slate-200 hover:border-brand-300 dark:border-ink-700")}>
                      {s.id === skuId && <Check className="h-4 w-4" aria-hidden />}{Object.values(s.attrs).join(" / ") || s.code}
                    </button>
                  ))}
                </div>
              </fieldset>
              {sku && <p className={cx("text-sm font-medium", sku.available > 5 ? "text-emerald-600" : sku.available > 0 ? "text-accent-600" : "text-rose-600")}>{sku.available > 5 ? "In stock" : sku.available > 0 ? `Only ${sku.available} left` : "Out of stock"}</p>}
              {sku && <AddToCart skuId={sku.id} disabled={sku.available <= 0} />}
              <Card><h2 className="mb-2 font-semibold">About this item</h2><p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">{p.description}</p></Card>
              <section aria-labelledby="reviews"><h2 id="reviews" className="mb-3 font-semibold">Reviews</h2>
                {p.reviews.length ? p.reviews.map((r) => <Card key={r.id} className="mb-2 p-4"><Stars value={r.rating} /><p className="mt-1 text-sm">{r.body}</p><p className="mt-1 text-xs text-slate-500">— {r.author}</p></Card>) : <p className="text-sm text-slate-500">No reviews yet. Buy it and be the first!</p>}
              </section>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
