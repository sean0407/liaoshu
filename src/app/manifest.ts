import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/** 加到手機主畫面後，直接打開後台 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND.description,
    lang: "zh-Hant-TW",
    start_url: "/app/inbox",
    scope: "/",
    display: "standalone",
    background_color: "#f6f4e9",
    theme_color: "#163e2b",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
