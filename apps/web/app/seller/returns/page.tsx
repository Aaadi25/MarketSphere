"use client";
import { Shell } from "@/components/shell";
import { SELLER_NAV } from "@/components/nav";
import { ReturnsPanel } from "@/components/panels";
export default function SellerReturns() {
  return <Shell title="Seller portal" nav={SELLER_NAV} roles={["seller"]}><h1 className="text-2xl font-bold">Returns</h1><ReturnsPanel /></Shell>;
}
