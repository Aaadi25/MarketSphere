"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Sparkles, LogOut, Store } from "lucide-react";
import { useAuth } from "./providers";
import { cx } from "./ui";

export type NavItem = { href: string; label: string; icon: React.ElementType };

/** Dark-sidebar portal layout used by seller, admin and ops (warehouse/support) portals. Client guard is UX only; API enforces RBAC. */
export function Shell({ title, nav, roles, children }: { title: string; nav: NavItem[]; roles: string[]; children: React.ReactNode }) {
  const { user, ready, logout } = useAuth();
  const path = usePathname();
  const router = useRouter();
  useEffect(() => { if (ready && (!user || !roles.includes(user.role))) router.replace("/login?next=" + encodeURIComponent(path)); }, [ready, user, roles, path, router]);
  if (!ready || !user || !roles.includes(user.role)) return <div className="grid min-h-screen place-items-center"><div className="skeleton h-10 w-40" /></div>;
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col bg-gradient-to-b from-ink-900 via-brand-950 to-ink-900 text-slate-300 md:w-64">
        <Link href="/" className="flex items-center gap-2 px-6 py-5 text-lg font-extrabold text-white">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-accent-500"><Sparkles className="h-5 w-5" aria-hidden /></span>MarketSphere
        </Link>
        <p className="px-6 pb-2 text-xs font-semibold uppercase tracking-widest text-brand-300/70">{title}</p>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0" aria-label={`${title} navigation`}>
          {nav.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path === n.href ? "page" : undefined}
              className={cx("flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium transition hover:bg-white/10 hover:text-white", path === n.href && "bg-white/10 text-white shadow-inner")}>
              <n.icon className="h-4 w-4" aria-hidden />{n.label}
            </Link>
          ))}
          <Link href="/" className="flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-white/10 hover:text-white"><Store className="h-4 w-4" aria-hidden />Storefront</Link>
        </nav>
        <div className="mt-auto hidden border-t border-white/10 p-4 md:block">
          <p className="text-sm font-semibold text-white">{user.name}</p>
          <p className="text-xs capitalize text-slate-400">{user.role}</p>
          <button onClick={() => { logout(); router.push("/"); }} className="mt-3 flex items-center gap-2 text-xs hover:text-white"><LogOut className="h-3.5 w-3.5" aria-hidden />Sign out</button>
        </div>
      </aside>
      <main className="flex-1 space-y-6 p-4 md:p-8">{children}</main>
    </div>
  );
}
