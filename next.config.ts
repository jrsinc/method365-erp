import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // scripts/update.sh builds into a separate folder (NEXT_DIST_DIR) while the live site keeps running from .next,
  // then swaps the folders only if the build succeeded (same as the CRM).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // Dev only: extra host names that may reach "next dev", e.g. an ngrok tunnel for phone testing
  // (ALLOWED_DEV_ORIGINS="*.ngrok-free.app,*.ngrok-free.dev"). Empty by default.
  allowedDevOrigins: (process.env.ALLOWED_DEV_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  // Barcode rendering runs on the server only.
  serverExternalPackages: ["bwip-js"],
  // Uploads (CoA, photos, signed forms) go through Server Actions: allow up to 15 MB per file (plus form overhead).
  experimental: {
    serverActions: { bodySizeLimit: "16mb" },
    proxyClientMaxBodySize: "16mb",
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        ],
      },
      // The service worker must never be served stale, or an old app shell could stick on warehouse tablets.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
