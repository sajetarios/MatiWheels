const MW_SW_VERSION = "0.60";
const MW_KEEP_CACHES = new Set(["mw-device-v1", "mw-official-device-v1"]);
self.addEventListener("install", (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !MW_KEEP_CACHES.has(k)).map((k) => caches.delete(k))))
      .catch(() => {})
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("push", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open("mw-device-v1");
      const secret = await (await cache.match("/.mw-device"))?.text();
      if (!secret) return;
      const { ticket } = event.data.json();
      let a;
      for(let attempt=0;attempt<2;attempt++){
        try{
          const response=await fetch("/api/pilot",{
            method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({op:"resolveTicket",ticket,secret}),
            cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000)
          });
          if(response.ok){a=await response.json();break}
          if(response.status<500 && ![408,429].includes(response.status))return;
        }catch{ /* A phone may still be reconnecting after waking. */ }
        if(!attempt)await new Promise(resolve=>setTimeout(resolve,500));
        if((await (await cache.match("/.mw-device"))?.text())!==secret)return;
      }
      if(!a || (await (await cache.match("/.mw-device"))?.text())!==secret)return;
      if (a.expires <= Date.now()) return;
      const offer = a.kind === "offer";
      const url =
        (a.role === "admin"
          ? "/admin/"
          : a.role === "driver"
            ? "/driver/"
            : "/") +
        "#alert=" +
        encodeURIComponent(a.event);
      const recordTest = async (accepted) => {
        if (a.kind !== "deviceCheck") return;
        try {
          if ((await (await cache.match("/.mw-device"))?.text()) !== secret) return;
          await cache.put("/.mw-test-result", Response.json({
            event: a.event, time: Date.now(), accepted,
          }));
        } catch { /* Display takes priority over local diagnostics. */ }
      };
      const options = {
        body: a.body + (a.location ? " · " + a.location : ""),
        icon: "/passenger/passenger-192.png",
        tag: ["near","message"].includes(a.kind) ? a.kind+"-"+a.target : a.event,
        requireInteraction: ["offer","safety","cancel"].includes(a.kind),
        data: { url, expires: a.expires },
        vibrate: [200, 100, 200],
        actions: offer
          ? [
              { action: "accept", title: "Accept" },
              { action: "skip", title: "Decline" },
            ]
          : [],
      };
      try {
        await self.registration.showNotification(a.title, options);
      } catch (error) {
        await recordTest(false);
        throw error;
      }
      await recordTest(true);
      for (const client of await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      }))
        client.postMessage("mw-alert");
    })(),
  ),
);
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url, expires } = event.notification.data;
  const action =
    expires > Date.now() && ["accept", "skip"].includes(event.action)
      ? "&intent=" + event.action
      : "";
  event.waitUntil(self.clients.openWindow(url + action));
});
