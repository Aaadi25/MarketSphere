"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { X, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { api, money, ApiError } from "@/lib/api";
import { useAuth, useUi } from "./providers";
import { Button, Empty, ProductArt } from "./ui";

export type CartItem = { skuId: string; qty: number; unitPriceCents: number; attrs: Record<string, string>; title: string; slug: string; hue: number; available: number };
export type Cart = { items: CartItem[]; subtotalCents: number };

export function useCart() {
  const { user } = useAuth();
  return useQuery({ queryKey: ["cart"], queryFn: () => api<Cart>("/cart"), enabled: user?.role === "customer" });
}
export function useSetQty() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ skuId, qty }: { skuId: string; qty: number }) => api<Cart>(`/cart/items/${skuId}`, { method: "PUT", json: { qty } }), onSuccess: (c) => qc.setQueryData(["cart"], c) });
}

export function AddToCart({ skuId, disabled }: { skuId: string; disabled?: boolean }) {
  const { user } = useAuth();
  const { setCartOpen } = useUi();
  const router = useRouter();
  const cart = useCart();
  const set = useSetQty();
  const [msg, setMsg] = useState<string>();
  const current = cart.data?.items.find((i) => i.skuId === skuId)?.qty ?? 0;
  const add = () => {
    if (!user) return router.push("/login?next=" + encodeURIComponent(location.pathname));
    if (user.role !== "customer") return setMsg("Sign in as a customer to shop.");
    set.mutate({ skuId, qty: current + 1 }, { onSuccess: () => { setMsg(undefined); setCartOpen(true); }, onError: (e) => setMsg((e as ApiError).message) });
  };
  return (
    <div className="space-y-2">
      <Button variant="accent" size="lg" className="w-full sm:w-auto" onClick={add} loading={set.isPending} disabled={disabled}><ShoppingBag className="h-5 w-5" aria-hidden />Add to cart</Button>
      {msg && <p role="alert" className="text-sm text-rose-600">{msg}</p>}
    </div>
  );
}

export function CartDrawer() {
  const { cartOpen, setCartOpen } = useUi();
  const { user } = useAuth();
  const cart = useCart();
  const set = useSetQty();
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && setCartOpen(false); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [setCartOpen]);
  if (!cartOpen) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Shopping cart">
      <div className="absolute inset-0 bg-ink-900/50 backdrop-blur-sm" onClick={() => setCartOpen(false)} />
      <div className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col bg-white shadow-2xl dark:bg-ink-800">
        <div className="flex items-center justify-between border-b border-slate-200 p-5 dark:border-ink-700">
          <h2 className="text-lg font-bold">Your cart</h2>
          <Button variant="ghost" size="sm" onClick={() => setCartOpen(false)} aria-label="Close cart" autoFocus><X className="h-5 w-5" /></Button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {user?.role !== "customer" ? <Empty title="Sign in to shop" hint="Use a customer demo account." action={<Link href="/login" onClick={() => setCartOpen(false)}><Button size="sm">Sign in</Button></Link>} /> :
            !cart.data ? [0, 1].map((i) => <div key={i} className="skeleton h-20" />) :
            !cart.data.items.length ? <Empty title="Your cart is empty" hint="Find something you love." /> :
            cart.data.items.map((i) => (
              <div key={i.skuId} className="flex gap-3 rounded-xl border border-slate-200 p-3 dark:border-ink-700">
                <ProductArt hue={i.hue} title={i.title} className="h-16 w-16 shrink-0 rounded-lg [&_span]:text-lg" />
                <div className="flex-1 space-y-1">
                  <p className="text-sm font-semibold leading-tight">{i.title}</p>
                  <p className="text-xs text-slate-500">{Object.values(i.attrs).join(" / ")}</p>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" aria-label="Decrease" onClick={() => set.mutate({ skuId: i.skuId, qty: i.qty - 1 })}><Minus className="h-3 w-3" /></Button>
                    <span className="w-6 text-center text-sm font-semibold" aria-live="polite">{i.qty}</span>
                    <Button variant="outline" size="sm" aria-label="Increase" disabled={i.qty >= i.available} onClick={() => set.mutate({ skuId: i.skuId, qty: i.qty + 1 })}><Plus className="h-3 w-3" /></Button>
                    <Button variant="ghost" size="sm" aria-label="Remove" onClick={() => set.mutate({ skuId: i.skuId, qty: 0 })}><Trash2 className="h-4 w-4 text-rose-500" /></Button>
                  </div>
                </div>
                <p className="text-sm font-bold">{money(i.qty * i.unitPriceCents)}</p>
              </div>
            ))}
          {set.isError && <p role="alert" className="text-sm text-rose-600">{(set.error as Error).message}</p>}
        </div>
        {!!cart.data?.items.length && (
          <div className="space-y-3 border-t border-slate-200 p-5 dark:border-ink-700">
            <div className="flex justify-between text-lg font-bold"><span>Subtotal</span><span>{money(cart.data.subtotalCents)}</span></div>
            <Link href="/checkout" onClick={() => setCartOpen(false)}><Button variant="accent" size="lg" className="w-full">Checkout</Button></Link>
          </div>
        )}
      </div>
    </div>
  );
}
