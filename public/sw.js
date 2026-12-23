// 收通知用的服務程式。不快取任何頁面，網站更新後不會看到舊畫面。
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data.json();
  } catch {
    // 內容讀不出來也要顯示一則，否則瀏覽器會收回通知權限
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "聊熟", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/badge.png",
      // 同一段對話只留一則，但有新的時候照樣響
      tag: data.tag,
      renotify: Boolean(data.tag),
      data: { url: data.url || "/app/inbox" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // 只打開自己網站的後台
  const url = new URL(event.notification.data.url, self.location.origin);
  const target = url.origin === self.location.origin && url.pathname.startsWith("/app") ? url.href : `${self.location.origin}/app/inbox`;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).pathname.startsWith("/app"));
      if (open) {
        await open.focus().catch(() => {});
        const moved = await open.navigate(target).catch(() => null);
        if (moved) return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
