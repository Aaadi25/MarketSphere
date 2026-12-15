"use client";
import Link from "next/link";
import { Star, PackageOpen, AlertTriangle, Loader2 } from "lucide-react";
import { money } from "@/lib/api";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "accent" | "ghost" | "outline" | "danger"; size?: "sm" | "md" | "lg"; loading?: boolean };
export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...p }: BtnProps) {
  const v = {
    primary: "bg-brand-600 text-white hover:bg-brand-700 shadow-soft",
    accent: "bg-accent-500 text-white hover:bg-accent-600 shadow-soft",
    ghost: "hover:bg-brand-100/60 dark:hover:bg-ink-700",
    outline: "border border-slate-200 bg-white hover:border-brand-300 hover:bg-brand-50 dark:border-ink-700 dark:bg-ink-800 dark:hover:bg-ink-700",
    danger: "bg-rose-600 text-white hover:bg-rose-700",
  }[variant];
  const s = { sm: "px-3 py-1.5 text-xs", md: "px-4 py-2.5 text-sm", lg: "px-6 py-3 text-base" }[size];
  return (
    <button {...p} disabled={disabled || loading} className={cx("inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50", v, s, className)}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => (
  <div {...p} className={cx("rounded-2xl border border-slate-200/70 bg-white p-5 shadow-soft dark:border-ink-700 dark:bg-ink-800", className)} />
);

const TONES: Record<string, string> = {
  green: "bg-emerald-100 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300",
  amber: "bg-amber-100 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300",
  red: "bg-rose-100 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300",
  blue: "bg-sky-100 text-sky-700 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300",
  violet: "bg-brand-100 text-brand-700 ring-brand-600/20 dark:bg-brand-500/15 dark:text-brand-200",
  gray: "bg-slate-100 text-slate-700 ring-slate-500/20 dark:bg-slate-500/15 dark:text-slate-300",
};
const STATUS_TONE: Record<string, string> = {
  approved: "green", paid: "green", delivered: "green", succeeded: "green", active: "green", fulfilled: "green", refunded: "violet", committed: "green",
  pending: "amber", pending_payment: "amber", requested: "amber", label_created: "amber", draft: "gray", partially_fulfilled: "blue", in_transit: "blue", shipped: "blue",
  suspended: "red", cancelled: "red", expired: "red", failed: "red", rejected: "red", archived: "gray", partially_refunded: "violet", released: "gray",
};
export function Badge({ children, tone }: { children: React.ReactNode; tone?: string }) {
  const t = tone ?? STATUS_TONE[String(children)] ?? "gray";
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset capitalize", TONES[t])}>{String(children).replace(/_/g, " ")}</span>;
}

export function StatCard({ label, value, icon: Icon, hint }: { label: string; value: React.ReactNode; icon: React.ElementType; hint?: string }) {
  return (
    <Card className="flex items-center gap-4">
      <div className="grid h-12 w-12 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-soft"><Icon className="h-6 w-6" aria-hidden /></div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        <p className="text-2xl font-bold">{value}</p>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
    </Card>
  );
}

export function Table<T>({ rows, cols, empty = "Nothing here yet" }: { rows: T[] | undefined; cols: { h: string; c: (r: T) => React.ReactNode; className?: string }[]; empty?: string }) {
  if (!rows) return <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-10" />)}</div>;
  if (!rows.length) return <Empty title={empty} />;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200/70 dark:border-ink-700">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-ink-700/50"><tr>{cols.map((c) => <th key={c.h} scope="col" className="px-4 py-3 font-semibold">{c.h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-ink-700">
          {rows.map((r, i) => <tr key={i} className="transition hover:bg-brand-50/50 dark:hover:bg-ink-700/40">{cols.map((c) => <td key={c.h} className={cx("px-4 py-3", c.className)}>{c.c(r)}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) => (
  <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-300 p-10 text-center dark:border-ink-700">
    <PackageOpen className="h-10 w-10 text-brand-400" aria-hidden /><p className="font-semibold">{title}</p>{hint && <p className="text-sm text-slate-500">{hint}</p>}{action}
  </div>
);
export const ErrorState = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-8 text-center dark:border-rose-900 dark:bg-rose-950/30">
    <AlertTriangle className="h-8 w-8 text-rose-500" aria-hidden />
    <p className="font-semibold">Oops, something went wrong</p>
    <p className="text-sm text-slate-600 dark:text-slate-300">{(error as Error)?.message ?? "Unknown error"}</p>
    {retry && <Button variant="outline" size="sm" onClick={retry}>Try again</Button>}
  </div>
);

/** Generated gradient "product image" (no copyrighted assets). */
export function ProductArt({ hue, title, className }: { hue: number; title: string; className?: string }) {
  const initials = title.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <div role="img" aria-label={`${title} illustration`} className={cx("relative grid place-items-center overflow-hidden", className)}
      style={{ background: `radial-gradient(circle at 30% 20%, hsl(${hue} 90% 75%), transparent 55%), linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 50) % 360} 75% 45%))` }}>
      <div className="absolute -right-6 -bottom-6 h-28 w-28 rounded-full bg-white/15 blur-sm" />
      <div className="absolute left-4 top-4 h-10 w-10 rounded-full bg-white/20" />
      <span className="text-4xl font-extrabold tracking-tight text-white/90 drop-shadow">{initials}</span>
    </div>
  );
}

export const Stars = ({ value, count }: { value: number; count?: number }) => (
  <span className="inline-flex items-center gap-1 text-xs text-slate-500" aria-label={`Rated ${value.toFixed(1)} of 5`}>
    <Star className="h-3.5 w-3.5 fill-accent-400 text-accent-400" aria-hidden />
    <span className="font-semibold text-slate-700 dark:text-slate-200">{value.toFixed(1)}</span>{count !== undefined && <span>({count})</span>}
  </span>
);

export type ProductSummary = { id: string; title: string; slug: string; category: string; brand: string; hue: number; rating: number; ratingCount: number; priceCents: number; compareAtCents: number | null; sellerName: string };
export function ProductCard({ p }: { p: ProductSummary }) {
  return (
    <Link href={`/products/${p.slug}`} className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-soft dark:border-ink-700 dark:bg-ink-800">
      <div className="relative">
        <ProductArt hue={p.hue} title={p.title} className="aspect-[4/3] transition duration-500 group-hover:scale-105" />
        {p.compareAtCents && <span className="absolute left-3 top-3 rounded-full bg-accent-500 px-2.5 py-1 text-xs font-bold text-white shadow">Sale</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <p className="text-xs font-medium text-brand-600 dark:text-brand-300">{p.sellerName}</p>
        <h3 className="line-clamp-2 font-semibold leading-snug">{p.title}</h3>
        <Stars value={p.rating} count={p.ratingCount} />
        <div className="mt-auto flex items-baseline gap-2 pt-2">
          <span className="text-lg font-bold">{money(p.priceCents)}</span>
          {p.compareAtCents && <span className="text-sm text-slate-400 line-through">{money(p.compareAtCents)}</span>}
        </div>
      </div>
    </Link>
  );
}
export const ProductCardSkeleton = () => <div className="overflow-hidden rounded-2xl border border-slate-200/70 bg-white dark:border-ink-700 dark:bg-ink-800"><div className="skeleton aspect-[4/3] rounded-none" /><div className="space-y-2 p-4"><div className="skeleton h-3 w-1/3" /><div className="skeleton h-4 w-3/4" /><div className="skeleton h-5 w-1/4" /></div></div>;

export function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {error && <span role="alert" className="block text-xs font-medium text-rose-600">{error}</span>}
    </label>
  );
}
