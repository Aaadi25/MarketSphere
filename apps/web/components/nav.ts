import { LayoutDashboard, ShoppingCart, Wallet, RotateCcw, Store, BarChart3, ShieldCheck, Boxes, Webhook, Bot } from "lucide-react";
import type { NavItem } from "./shell";

export const SELLER_NAV: NavItem[] = [
  { href: "/seller", label: "Catalog & stock", icon: LayoutDashboard },
  { href: "/seller/orders", label: "Orders", icon: ShoppingCart },
  { href: "/seller/returns", label: "Returns", icon: RotateCcw },
  { href: "/seller/settlements", label: "Settlements", icon: Wallet },
  { href: "/seller/assistant", label: "AI assistant", icon: Bot },
];
export const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "Sellers", icon: Store },
  { href: "/admin/reports", label: "Reports", icon: BarChart3 },
  { href: "/ops", label: "Operations", icon: Webhook },
  { href: "/admin/ai", label: "AI approvals", icon: ShieldCheck },
];
export const OPS_NAV: NavItem[] = [
  { href: "/ops", label: "Inventory & incidents", icon: Boxes },
  { href: "/ops/returns", label: "Returns", icon: RotateCcw },
];
