import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components 先不開：Cloudflare 的轉接器還沒完整支援，頁面可能卡住（opennextjs-cloudflare#1318）。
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
