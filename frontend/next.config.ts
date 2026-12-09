import type { NextConfig } from "next";

const apiOrigin = process.env.CONEXUS_API_INTERNAL_URL ?? "http://127.0.0.1:8010";

const nextConfig: NextConfig = {
  // A separate build directory lets the isolated E2E stack (scripts/e2e.mjs) build while `next dev` runs.
  distDir: process.env.CONEXUS_NEXT_DIST_DIR || ".next",
  output: "standalone",
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  // The browser only ever talks to the web origin; API calls are proxied so the session cookie stays
  // first-party and no CORS surface is exposed.
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/healthz", destination: `${apiOrigin}/healthz` },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
