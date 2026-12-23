import type { NextConfig } from "next";

// Next.js 會在頁面裡放行內 script，所以 script-src 需要 unsafe-inline；開發模式另外需要 eval。
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Cache Components 先不開：Cloudflare 的轉接器還沒完整支援，頁面可能卡住（opennextjs-cloudflare#1318）。
  poweredByHeader: false,
  // 正式網域。有設定才開放搜尋引擎收錄，見 src/lib/site.ts
  env: { OFFICIAL_URL: process.env.OFFICIAL_URL ?? "" },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
