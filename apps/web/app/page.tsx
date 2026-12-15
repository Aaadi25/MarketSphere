"use client";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Search, SlidersHorizontal, Truck, ShieldCheck, RotateCcw, ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/providers";
import { api } from "@/lib/api";
import { Header } from "@/components/header";
import { Button, ProductCard, ProductCardSkeleton, Empty, ErrorState, cx, type ProductSummary } from "@/components/ui";

type Filters = { q: string; category: string; maxPrice: string; sort: string; page: number };

export default function Home() {
  const [f, setF] = useState<Filters>({ q: "", category: "", maxPrice: "", sort: "relevance", page: 1 });
  const [qInput, setQInput] = useState("");
  useEffect(() => { const t = setTimeout(() => setF((x) => ({ ...x, q: qInput, page: 1 })), 300); return () => clearTimeout(t); }, [qInput]);
  const params = new URLSearchParams({ limit: "12", page: String(f.page), sort: f.sort, ...(f.q && { q: f.q }), ...(f.category && { category: f.category }), ...(f.maxPrice && { maxPrice: String(Number(f.maxPrice) * 100) }) });
  const products = useQuery({ queryKey: ["products", params.toString()], queryFn: () => api<{ data: ProductSummary[]; total: number }>(`/products?${params}`), placeholderData: keepPreviousData });
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<{ data: { name: string; count: number }[] }>("/categories") });
  const pages = Math.max(1, Math.ceil((products.data?.total ?? 0) / 12));
  const { user } = useAuth();
  const recs = useQuery({ queryKey: ["recs", user?.id], queryFn: () => api<{ strategy: string; explanation: string; items: { slug: string; title: string; reason: string }[] }>("/recommendations") });

  return (
    <>
      <Header />
      <section className="relative overflow-hidden bg-gradient-to-br from-brand-900 via-brand-700 to-brand-500 text-white">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-accent-500/40 blur-3xl" aria-hidden />
        <div className="absolute -bottom-32 left-1/3 h-80 w-80 rounded-full bg-brand-300/30 blur-3xl" aria-hidden />
        <div className="relative mx-auto grid max-w-7xl gap-8 px-4 py-14 md:grid-cols-2 md:py-20">
          <div className="space-y-5">
            <span className="inline-flex rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">Winter drop · 3 independent sellers</span>
            <h1 className="text-4xl font-extrabold leading-tight tracking-tight md:text-5xl">Everything you love,<br /><span className="text-accent-400">from makers you trust.</span></h1>
            <p className="max-w-md text-brand-100">Discover electronics, fashion and home goods from vetted sellers. Fast shipping, easy returns, secure sandbox checkout.</p>
            <form role="search" onSubmit={(e) => e.preventDefault()} className="flex max-w-md items-center gap-2 rounded-2xl bg-white p-1.5 shadow-soft">
              <Search className="ml-2 h-5 w-5 text-slate-400" aria-hidden />
              <label htmlFor="q" className="sr-only">Search products</label>
              <input id="q" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search headphones, mugs, sneakers…" className="flex-1 bg-transparent py-2 text-sm text-slate-900 outline-none" />
              <Button variant="accent" size="sm" type="submit">Search</Button>
            </form>
          </div>
          <div className="hidden grid-cols-3 gap-3 self-center md:grid">
            {[{ i: Truck, t: "2-day shipping" }, { i: ShieldCheck, t: "Secure checkout" }, { i: RotateCcw, t: "30-day returns" }].map(({ i: I, t }) => (
              <div key={t} className="rounded-2xl bg-white/10 p-5 text-center backdrop-blur transition hover:bg-white/20"><I className="mx-auto mb-2 h-7 w-7 text-accent-400" aria-hidden /><p className="text-sm font-semibold">{t}</p></div>
            ))}
          </div>
        </div>
      </section>

      <main className="mx-auto grid max-w-7xl gap-8 px-4 py-10 lg:grid-cols-[240px_1fr]">
        <aside aria-label="Filters" className="space-y-6">
          <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-500"><SlidersHorizontal className="h-4 w-4" aria-hidden />Filters</h2>
          <div className="flex flex-wrap gap-2 lg:flex-col">
            {[{ name: "", count: undefined as number | undefined }, ...(cats.data?.data ?? [])].map((c) => (
              <button key={c.name || "all"} onClick={() => setF((x) => ({ ...x, category: c.name, page: 1 }))} aria-pressed={f.category === c.name}
                className={cx("flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium transition", f.category === c.name ? "bg-brand-600 text-white shadow-soft" : "bg-white hover:bg-brand-50 dark:bg-ink-800 dark:hover:bg-ink-700")}>
                {c.name || "All categories"}{c.count !== undefined && <span className="text-xs opacity-70">{c.count}</span>}
              </button>
            ))}
          </div>
          <label className="block space-y-1.5 text-sm"><span className="font-medium">Max price ($)</span>
            <input type="number" min={0} className="input" value={f.maxPrice} onChange={(e) => setF((x) => ({ ...x, maxPrice: e.target.value, page: 1 }))} placeholder="Any" /></label>
          <label className="block space-y-1.5 text-sm"><span className="font-medium">Sort by</span>
            <select className="input" value={f.sort} onChange={(e) => setF((x) => ({ ...x, sort: e.target.value, page: 1 }))}>
              <option value="relevance">Recommended</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="rating">Top rated</option><option value="newest">Newest</option>
            </select></label>
        </aside>

        <section aria-live="polite" className="space-y-6">
          {!!recs.data?.items.length && (
            <div className="rounded-2xl border border-brand-200 bg-gradient-to-r from-brand-50 to-white p-4 dark:border-ink-700 dark:from-ink-800 dark:to-ink-800">
              <h2 className="flex items-center gap-2 font-bold"><Sparkles className="h-4 w-4 text-accent-500" aria-hidden />Recommended for you</h2>
              <p className="mb-3 text-xs text-slate-500">{recs.data.explanation}</p>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{recs.data.items.map((r) => <Link key={r.slug} href={`/products/${r.slug}`} className="rounded-xl bg-white p-3 text-sm shadow-sm transition hover:shadow-soft dark:bg-ink-700"><p className="font-semibold">{r.title}</p><p className="text-xs text-brand-600 dark:text-brand-300">{r.reason}</p></Link>)}</div>
            </div>
          )}
          <div className="flex items-end justify-between">
            <div><h2 className="text-2xl font-bold">{f.category || "Trending now"}</h2><p className="text-sm text-slate-500">{products.data ? `${products.data.total} products` : "Loading…"}</p></div>
          </div>
          {products.isError ? <ErrorState error={products.error} retry={() => products.refetch()} /> :
            products.data && !products.data.data.length ? <Empty title="No products match" hint="Try a different search or clear filters." action={<Button variant="outline" size="sm" onClick={() => { setQInput(""); setF({ q: "", category: "", maxPrice: "", sort: "relevance", page: 1 }); }}>Clear filters</Button>} /> : (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
              {products.data ? products.data.data.map((p) => <ProductCard key={p.id} p={p} />) : Array.from({ length: 8 }, (_, i) => <ProductCardSkeleton key={i} />)}
            </div>
          )}
          {pages > 1 && (
            <nav className="flex items-center justify-center gap-3" aria-label="Pagination">
              <Button variant="outline" size="sm" disabled={f.page <= 1} onClick={() => setF((x) => ({ ...x, page: x.page - 1 }))}><ChevronLeft className="h-4 w-4" />Prev</Button>
              <span className="text-sm">Page {f.page} of {pages}</span>
              <Button variant="outline" size="sm" disabled={f.page >= pages} onClick={() => setF((x) => ({ ...x, page: x.page + 1 }))}>Next<ChevronRight className="h-4 w-4" /></Button>
            </nav>
          )}
        </section>
      </main>
      <footer className="border-t border-slate-200 py-8 text-center text-xs text-slate-500 dark:border-ink-700">MarketSphere demo · synthetic data · payments, shipping and email are sandbox mocks</footer>
    </>
  );
}
