import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const isProd = process.env.NODE_ENV === "production";
const root = fileURLToPath(new URL(".", import.meta.url));

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    const security = { source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "X-Frame-Options", value: "DENY" }] };
    // Long-lived immutable caching only in production; in dev it breaks hot reload / client navigation.
    return isProd ? [{ source: "/_next/static/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }, security] : [security];
  },
  turbopack: {
    root,
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
};

export default nextConfig;
