"use client";
import { Shell } from "@/components/shell";
import { OPS_NAV } from "@/components/nav";
import { ReturnsPanel } from "@/components/panels";
export default function OpsReturns() {
  return <Shell title="Operations" nav={OPS_NAV} roles={["support", "admin"]}><h1 className="text-2xl font-bold">Returns queue</h1><ReturnsPanel /></Shell>;
}
