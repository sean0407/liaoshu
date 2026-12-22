"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 還有事情在背景進行時，每隔幾秒更新畫面，最多看五分鐘 */
export function RefreshWhile({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    let left = 60;
    const timer = setInterval(() => {
      if (left-- <= 0) return clearInterval(timer);
      if (document.visibilityState === "visible") router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
