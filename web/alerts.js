(() => {
  let active = null;
  const make = (parent, type, text) => {
    const node = document.createElement(type);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  async function fingerprint(value) {
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(value),
    );
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  }
  async function closeAlerts() {
    const sw = await navigator.serviceWorker?.getRegistration("/");
    if (sw?.getNotifications) for (const alert of await sw.getNotifications()) alert.close();
  }
  function reset() {
    if (!active) return;
    closeAlerts().catch(() => {});
    active.dialog.remove();
    active.button.remove();
    clearInterval(active.timer);
    active = null;
  }
  window.mwAlerts = {
    reset,
    mount(role, token, anchor, open, trip) {
      if (!anchor || !token) return;
      if (active?.token === token) {
        if (active.button.nextElementSibling !== anchor)
          anchor.before(active.button);
        if (active.trip !== trip?.id + ":" + trip?.s || active.lastMessage!==trip?.messages?.at(-1)?.at) active.refresh();
        active.lastMessage=trip?.messages?.at(-1)?.at;
        active.trip = trip?.id + ":" + trip?.s;
        active.until = trip?.offerUntil;
        return;
      }
      reset();
      const dialog = make(document.body, "dialog", ""),
        button = document.createElement("button");
      dialog.className = "mw-inbox";
      dialog.setAttribute("aria-label", "Notifications");
      button.className = "mw-bell";
      button.type = "button";
      button.setAttribute("aria-haspopup","dialog");
      button.innerHTML = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7M10 20a2.5 2.5 0 0 0 4 0"/></svg>';
      const badge=make(button,"span",""), clock=make(button,"small","");
      badge.hidden=true;
      button.setAttribute("aria-label","Notifications");
      anchor.before(button);
      const state = (active = {
        role,
        token,
        button,
        dialog,
        trip: trip?.id + ":" + trip?.s,
        until: trip?.offerUntil,
      });
      let items = [],
        data = {},
        sequence = 0;
      async function api(op, fields = {}) {
        if (active !== state) throw Error("Account changed.");
        const response = await fetch(
          role === "admin" ? "/admin/placements" : "/api/pilot",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ op, role, ...fields }),
          },
        );
        const result = await response.json();
        if (!response.ok || active !== state)
          throw Error(result.error || "Refresh your session.");
        return result;
      }
      function tick() {
        const n = items.filter((a) => !a.seen).length;
        const seconds = Math.ceil((state.until - Date.now()) / 1000);
        badge.hidden=!n;
        badge.textContent=n>99?"99+":String(n);
        clock.textContent=seconds>0?seconds+"s":"";
        button.setAttribute("aria-label","Notifications, "+n+" unread"+(seconds>0?", "+seconds+" seconds left":""));
        for (const el of dialog.querySelectorAll("[data-until]")) {
          const left = Math.ceil((+el.dataset.until - Date.now()) / 1000);
          el.textContent = left > 0 ? left + " seconds left" : "Offer ended";
        }
      }
      let elapsed=0;
      state.timer = setInterval(()=>{
        if(state.until || dialog.open)tick();
        if(++elapsed%45===0 && !document.hidden && !dialog.open)refresh();
      },1000);
      async function choose(a, intent) {
        if (a.kind === "offer" && a.expires <= Date.now()) intent = "";
        if (
          intent &&
          !confirm(
            (intent === "accept" ? "Accept" : "Decline") +
              " this ride? " +
              a.body,
          )
        )
          return;
        await api("alertRead", { event: a.event });
        dialog.close();
        if(!["deviceCheck","partnerCheck"].includes(a.kind))await open(a, intent);else dialog.showModal();
        await refresh();
      }
      async function enable() {
        if (
          !("serviceWorker" in navigator) ||
          !("PushManager" in window) ||
          !("Notification" in window)
        )
          throw Error(
            "On iPhone, add MatiWheels to your Home Screen and open it there.",
          );
        if (!data.publicKey)
          throw Error(
            "Push is unavailable on this server. You can still check alert history.",
          );
        if(!confirm("Enable notifications for this account? This replaces any other account on this device. Titles may appear on your lock screen."))return;
        if ((await Notification.requestPermission()) !== "granted")
          throw Error("Enable notifications in your device settings.");
        await navigator.serviceWorker.register("/alert-worker.js", {
          scope: "/",
        });
        const sw = await navigator.serviceWorker.ready;
        const key = Uint8Array.from(
          atob(data.publicKey.replaceAll("-", "+").replaceAll("_", "/")),
          (c) => c.charCodeAt(0),
        );
        const subscription =
          (await sw.pushManager.getSubscription()) ||
          (await sw.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: key,
          }));
        const cache = await caches.open("mw-device-v1");
        const result = await api("alertRegister", { subscription });
        await closeAlerts();
        await cache.put("/.mw-device", new Response(result.secret));
        await cache.put("/.mw-account", new Response(await fingerprint(token)));
        await refresh();
      }
      function render() {
        dialog.replaceChildren();
        const head = make(dialog, "header", "");
        make(head, "strong", "Notifications");
        const info = make(dialog, "p", "");
        info.setAttribute("role", "status");
        const action = (parent, label, run) => {
          const b = make(parent, "button", label);
          b.type = "button";
          b.onclick = async () => {
            b.disabled = true;
            try {
              await run();
            } catch (e) {
              info.textContent = e.message;
            } finally {
              b.disabled = false;
            }
          };
        };
        action(head, "Close", () => dialog.close());
        info.textContent = data.registered ? "Phone notifications on" : "Get updates even when the app is closed.";
        if(role==="admin")info.textContent+=(data.pending?" · "+data.pending+" applications pending":"");
        if (data.deviceCheckEnabled && !data.registered) make(dialog,"p","On iPhone, add MatiWheels to your Home Screen and open it there. Tap Enable push and allow notifications.");
        if (data.delivery)
          make(
            dialog,
            "small",
            data.delivery.queued +
              " queued · " +
              Math.round(data.delivery.delay / 1000) +
              "s overdue · " +
              data.delivery.failures +
              " failed in 30 days",
          );
        const controls = make(dialog, "section", "");
        if (data.registered)
          action(controls, "Disable on device", async () => {
            await api("alertRemove");
            await caches.delete("mw-device-v1");
            await refresh();
          });
        else action(controls, "Enable push", enable);
        action(
          controls,
          data.muted ? "Unmute updates" : "Mute routine updates",
          async () => {
            await api("alertMute", { muted: !data.muted });
            await refresh();
          },
        );
        if(role==="passenger")action(controls,data.favorites?"Mute favorite drivers":"Notify when favorites go online",async()=>{
          await api("alertFavorites",{enabled:!data.favorites});
          await refresh();
        });
        if(data.partnerCheckEnabled) {
          make(dialog,"p","Private test · Only the paired passenger and driver can match. Test alerts create no booking or charge.");
          action(controls,role==="driver"?"Test passenger alert":"Test driver alert", async()=>{
            await api("alertPartnerCheck");
            info.textContent="Test queued. Ask your partner if it appeared on the locked phone.";
          });
        }
        if(data.deviceCheckEnabled && data.registered) {
          const c=data.deviceCheck;
          if(c){
            const when=ms=>new Date(ms).toLocaleTimeString();
            let result;
            if (c.local) {
              result = c.local.accepted
                ? "Phone accepted the notification at " + when(c.local.time) + ". Confirm whether you saw it while locked."
                : "Phone received the test but could not post a notification. Check notification settings.";
            } else if (c.fetched) {
              result = "Fetched at " + when(c.fetched) + ". No local display result yet.";
            } else if (c.expires < Date.now()) {
              result = "Expired without a device response. Check your connection and try again.";
            } else if (c.sent) {
              result = "Accepted by push service. Waiting for device.";
            } else if (c.state === "queued") {
              result = "Scheduled for " + when(c.due) + ". Close the app and lock your phone. Allow one extra minute.";
            } else result = "Delivery " + c.state + ". Enable push again and retry.";
            make(dialog,"p","Test "+c.checkId+" · "+result)
          }
          if(!c||Date.now()>c.due)action(controls,"Test in 5 minutes",async()=>{
            await api("alertDeviceCheck",{channel:"web"});await refresh()
          })
          action(controls,"Check result",refresh)
        }
        const tools=make(dialog,"section","");
        if(items.some(a=>!a.seen))action(tools, "Mark all read", async () => {
          await api("alertRead", { event: null });
          await refresh();
        });
        if(items.some(a=>a.seen))action(tools, "Delete read", async () => {
          if(!confirm("Delete all read notifications?"))return;
          await api("alertDeleteRead");
          await refresh();
        });
        if (!items.length) make(dialog, "p", "No notifications yet.");
        for (const a of items) {
          const row = make(dialog, "article", "");
          row.className=a.seen?"seen":"unread";
          if(["cancel","offer","safety","account","security"].includes(a.kind))row.classList.add("urgent");
          action(row,a.title, () => choose(a, ""));
          action(row,"Delete",async()=>{
            await api("alertClear",{event:a.event});
            await refresh();
          });
          row.lastChild.setAttribute("aria-label","Delete "+a.title);
          make(row, "p", a.body);
          make(row, "small", new Date(a.created).toLocaleString());
          if (a.kind === "offer")
            make(row, "small", "").dataset.until = a.expires;
        }
        tick();
      }
      async function refresh() {
        const id = ++sequence;
        try {
          const result = await api("alerts");
          if (id !== sequence) return;
          if (window.caches && window.crypto?.subtle) {
            const cache = await caches.open("mw-device-v1");
            const selector = await (await cache.match("/.mw-account"))?.text();
            const current = await fingerprint(token);
            if (id !== sequence || active !== state) return;
            if (selector && selector !== current) {
              await cache.delete("/.mw-device");
              await cache.delete("/.mw-account");
              await cache.delete("/.mw-test-result");
              await closeAlerts();
            }
            if (result.deviceCheck?.fetched && selector === current) {
              const receipt = await (await cache.match("/.mw-test-result"))?.json().catch(() => null);
              if (receipt && result.items.some(a => a.kind === "deviceCheck" &&
                  a.event === receipt.event && a.event.endsWith(result.deviceCheck.checkId)))
                result.deviceCheck.local = receipt;
            }
            result.registered =
              result.registered &&
              selector === current &&
              !!(await cache.match("/.mw-device")) &&
              window.Notification?.permission === "granted";
          }
          if (id !== sequence || active !== state) return;
          data = result;
          items = data.items.filter(a=>a.kind!=="deviceCheck"||a.created+300000<=Date.now());
          tick();
          if (dialog.open) render();
          const params = new URLSearchParams(location.hash.slice(1)),
            a = items.find((x) => x.event === params.get("alert"));
          if (a) {
            history.replaceState(null, "", location.pathname + location.search);
            const intent = params.get("intent");
            await choose(
              a,
              a.kind === "offer" && ["accept", "skip"].includes(intent)
                ? intent
                : "",
            );
          }
        } catch (e) {
          if (active === state) {
            button.setAttribute("aria-label","Notifications unavailable. Retry");
            if (dialog.open) dialog.querySelector("p").textContent = e.message;
          }
        }
      }
      state.refresh = refresh;
      button.onclick = () => {
        render();
        dialog.showModal();
        refresh();
      };
      refresh();
    },
  };
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data === "mw-alert") active?.refresh();
  });
  for (const name of ["online", "hashchange", "pageshow"])
    window.addEventListener(name, () => active?.refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) active?.refresh();
  });
})();
