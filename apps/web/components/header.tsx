"use client";
import Link from "next/link";
import { ShoppingBag, Moon, Sun, LogOut, LayoutDashboard, Package, Sparkles } from "lucide-react";
import { useAuth, useTheme, useUi } from "./providers";
import { Button } from "./ui";

export const portalFor = (role?: string) => ({ seller: "/seller", admin: "/admin", warehouse: "/ops", support: "/ops" } as Record<string, string>)[role ?? ""];

export function Header() {
  const { user, logout, ready } = useAuth();
  const { dark, toggle } = useTheme();
  const { setCartOpen } = useUi();
  const portal = portalFor(user?.role);
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/60 bg-white/80 backdrop-blur-lg dark:border-ink-700 dark:bg-ink-900/80">
      <nav className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4" aria-label="Main">
        <Link href="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-soft"><Sparkles className="h-5 w-5" aria-hidden /></span>
          <span>Market<span className="text-brand-600 dark:text-brand-300">Sphere</span></span>
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Button>
          {user?.role === "customer" && <Link href="/orders" className="hidden rounded-xl px-3 py-2 text-sm font-semibold hover:bg-brand-100/60 sm:flex sm:items-center sm:gap-1.5 dark:hover:bg-ink-700"><Package className="h-4 w-4" aria-hidden />Orders</Link>}
          {portal && <Link href={portal} className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold hover:bg-brand-100/60 dark:hover:bg-ink-700"><LayoutDashboard className="h-4 w-4" aria-hidden />Portal</Link>}
          <Button variant="ghost" size="sm" onClick={() => setCartOpen(true)} aria-label="Open cart"><ShoppingBag className="h-5 w-5" /></Button>
          {ready && (user ? (
            <Button variant="outline" size="sm" onClick={logout}><LogOut className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">{user.name.split(" ")[0]}</span></Button>
          ) : <Link href="/login"><Button size="sm">Sign in</Button></Link>)}
        </div>
      </nav>
    </header>
  );
}
