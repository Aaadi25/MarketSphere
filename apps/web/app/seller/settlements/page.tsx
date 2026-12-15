"use client";
import { Shell } from "@/components/shell";
import { SELLER_NAV } from "@/components/nav";
import { Card } from "@/components/ui";
import { SettlementsTable } from "@/components/panels";
export default function SellerSettlements() {
  return <Shell title="Seller portal" nav={SELLER_NAV} roles={["seller"]}><h1 className="text-2xl font-bold">Settlements</h1><Card><SettlementsTable /></Card></Shell>;
}
