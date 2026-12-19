const DAY = 86400000,
  offset = 8 * 3600000;
const date = (ms) => new Date(ms + offset).toISOString().slice(0, 10);
const php = (n) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(
    n / 100,
  );
function csv(rows) {
  const cell = (v) =>
    '"' +
    (/^[=+@-]/.test(v) && typeof v === "string" ? "'" : "") +
    String(v ?? "").replaceAll('"', '""') +
    '"';
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob(
      [
        [Object.keys(rows[0]), ...rows.map(Object.values)]
          .map((row) => row.map(cell).join(","))
          .join("\r\n"),
      ],
      { type: "text/csv" },
    ),
  );
  link.download = "matiwheels-centavos.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export function mount(host, request, el, button) {
  let start = date(Date.now()).slice(0, 8) + "01",
    end = date(Date.now()),
    page = 0,
    offerPage = 0,
    tab = "Summary",
    busy = false;
  const notice = el(host, "p", "");
  notice.role = "status";
  const body = el(host, "div", "");
  const day = (s) => Date.parse(s + "T00:00:00+08:00");
  const box = (title) => {
    const b = el(body, "article", "", "revBox");
    el(b, "h3", title);
    return b;
  };
  const note = (b, t) => el(b, "p", t);
  function field(b, label, type = "text", value = "") {
    const l = el(b, "label", label),
      x = el(l, Array.isArray(type) ? "select" : "input", "");
    if (Array.isArray(type)) {
      for (const option of type) el(x, "option", option).value = option;
    } else {
      x.type = type;
      x.value = value;
      if (type === "number") {
        x.min = 0;
        x.step = "0.01";
      }
    }
    return x;
  }
  function move(b, i, hasMore, change) {
    const bar = el(b, "div", "", "revBar");
    button(bar, "Previous", () => change(i - 1)).disabled = !i;
    el(bar, "span", "Page " + (i + 1));
    button(bar, "Next", () => change(i + 1)).disabled = !hasMore;
  }
  const amount = (x) => Math.round(Number(x.value) * 100);
  async function load(change) {
    if (busy || !host.isConnected) return;
    busy = true;
    notice.textContent = change ? "Saving…" : "Loading report…";
    let saved = false;
    try {
      if (change) {
        await request(change);
        saved = true;
      }
      const data = await request({
        action: "report",
        start: day(start),
        end: day(end) + DAY,
        page,
        offerPage,
      });
      if (host.isConnected) {
        draw(data);
        notice.textContent = saved ? "Saved." : "";
      }
    } catch (e) {
      notice.textContent =
        (saved ? "Saved. Refresh to see changes. " : "") + e.message;
    } finally {
      busy = false;
    }
  }
  function draw(d) {
    body.replaceChildren();
    const head = el(body, "div", "", "revBar");
    el(head, "h2", "Revenue & Monetization");
    el(
      head,
      "strong",
      d.enabled ? "Charges on" : "Pilot · charges off",
      "revFlag",
    );
    const tabs = el(body, "div", "", "revBar");
    for (const name of [
      "Summary",
      "Rates & credits",
      "Partners & codes",
      "Ledger",
    ])
      button(
        tabs,
        name,
        () => {
          tab = name;
          draw(d);
        },
        name === tab,
      );
    if (["Summary", "Ledger"].includes(tab)) {
      const bar = el(body, "div", "", "revBar");
      const from = field(bar, "From · PHT", "date", start),
        to = field(bar, "Through", "date", end);
      button(bar, "Apply dates", () => {
        if (
          !from.value ||
          !to.value ||
          from.value > to.value ||
          day(to.value) - day(from.value) >= 366 * DAY
        ) {
          notice.textContent = "Choose up to 366 days in order.";
          return;
        }
        start = from.value;
        end = to.value;
        page = 0;
        load();
      });
    }
    const total = (k) => d.summary.reduce((s, r) => s + r[k], 0);
    const names = new Map(
      d.drivers.map((r) => [r.id, r.name + " · " + r.id.slice(-6)]),
    );
    if (tab === "Summary") {
      const grid = el(body, "div", "", "revGrid");
      for (const [k, v] of [
        ["Revenue", total("income")],
        ["Recorded costs", total("cost")],
        ["Operating profit", total("income") - total("cost")],
        ["Net cash", total("cash")],
      ]) {
        const card = el(grid, "article", "", "revBox");
        el(card, "small", k);
        el(card, "strong", php(v), "revValue");
      }
      const b = box("Income and costs");
      note(
        b,
        "Top-ups fund service credits. Revenue includes commissions, subscriptions and ad receipts. Profit deducts recorded fees, rewards and expenses before tax.",
      );
      if (!d.summary.length) note(b, "No transactions for these dates.");
      for (const r of d.summary)
        note(
          b,
          r.kind +
            " × " +
            r.n +
            " · " +
            php(r.income) +
            " revenue · " +
            php(r.cost) +
            " cost",
        );
      const c = box("Reconciliation");
      note(
        c,
        total("unmatched") +
          " unmatched cash entries in this period. " +
          d.discrepancies.length +
          " driver balance differences across all dates.",
      );
      for (const r of d.discrepancies) note(c, names.get(r.id));
      button(c, "Review ledger", () => {
        tab = "Ledger";
        draw(d);
      });
    } else if (tab === "Rates & credits") {
      const b = box("New bookings");
      note(
        b,
        "Existing rides keep their booked terms. Pilot mode uses test credits. Set the pass price to zero to stop new subscriptions.",
      );
      note(
        b,
        d.ready
          ? "Live PayMongo credentials configured."
          : "To enable charges, configure production mode and the PayMongo live key and webhook secret.",
      );
      const bar = el(b, "div", "", "revBar");
      note(b,"MatiWheels funds the discount on 2 or more cars. Enter 0 to disable it. Driver earnings stay the same.");
      const discount=field(bar,"Group Ride discount (%)","number",d.groupPercent??5);
      const rate = field(bar, "Commission (%)", "number", d.rate),
        pass = field(
          bar,
          "30-day zero-commission pass (₱)",
          "number",
          d.pass / 100,
        );
      const save = (enabled) => {
        if (
          discount.value==="" || !Number.isInteger(+discount.value) || +discount.value<0 || +discount.value>100 ||
          rate.value === "" ||
          pass.value === "" ||
          !Number.isInteger(+rate.value) ||
          rate.value < 0 ||
          rate.value > 100 ||
          pass.value < 0
        ) {
          notice.textContent =
            "Enter a whole percentage from 0–100 and a nonnegative pass price.";
          return;
        }
        if (
          confirm(
            (enabled ? "Apply real charges" : "Use test credits") +
              " for new bookings at " +
              rate.value +
              "% commission and "+discount.value+"% Group Ride discount?",
          )
        )
          load({
            action: "settings",
            rev: d.rev,
            enabled,
            groupPercent:+discount.value,
            rate: +rate.value,
            pass: amount(pass),
          });
      };
      button(bar, "Save prices", () => save(d.enabled));
      button(
        bar,
        d.enabled ? "Disable monetization" : "Enable monetization",
        () => save(!d.enabled),
        true,
      ).disabled = !d.enabled && !d.ready;
      const c = box("Prepaid credits and subscriptions");
      note(
        c,
        "Drivers top up in Wallet with GCash or Maya. Passes expire automatically without renewal.",
      );
      for (const r of d.drivers)
        note(
          c,
          names.get(r.id) +
            " · " +
            php(r.balance) +
            (r.until > Date.now()
              ? " · Pass until " + date(r.until)
              : " · Per ride"),
        );
    } else if (tab === "Partners & codes") {
      const b = box("Create a campaign or code");
      note(
        b,
        "Paid partner names rotate in Passenger History until paused or expired. A paid top-up qualifies a driver for promo credits. Referrals reward both drivers once per referred driver.",
      );
      const bar = el(b, "div", "", "revBar");
      const kind = field(bar, "Type", ["Partner", "Promo", "Referral"]),
        code = field(bar, "Unique code"),
        label = field(bar, "Public business name or offer name"),
        price = field(bar, "Price or reward (₱)", "number"),
        quota = field(bar, "Receipt or use limit", "number", 1),
        ends = field(
          bar,
          "Last day · PHT",
          "date",
          date(Date.now() + 29 * DAY),
        ),
        owner = field(bar, "Referring driver", []);
      for (const [id, name] of names) el(owner, "option", name).value = id;
      kind.onchange = () =>
        (owner.parentNode.hidden = kind.value !== "Referral");
      kind.onchange();
      button(
        bar,
        "Create",
        () =>
          load({
            action: "offer",
            kind: kind.value,
            code: code.value.trim().toUpperCase(),
            label: label.value,
            cents: amount(price),
            quota: +quota.value,
            ends: day(ends.value) + DAY,
            owner: owner.value,
          }),
        true,
      );
      const c = box("Campaigns and codes");
      for (const o of d.offers) {
        const row = el(c, "div", "", "revRow");
        el(row, "strong", o.label + " · " + o.code);
        note(
          row,
          [
            o.kind,
            names.get(o.owner),
            php(o.amount),
            o.used + "/" + o.quota,
            "through " + date(o.ends - 1),
            o.ends <= Date.now() ? "Expired" : o.active ? "Active" : "Paused",
          ]
            .filter(Boolean)
            .join(" · "),
        );
        button(row, o.active ? "Pause" : "Resume", () =>
          load({ action: "toggle", code: o.code, active: !o.active }),
        ).disabled = o.ends <= Date.now();
        if (
          o.kind === "Partner" &&
          o.active &&
          d.enabled &&
          o.used < o.quota &&
          o.ends > Date.now()
        )
          button(row, "Record ad receipt", () => {
            const ref = prompt(
              "Receipt reference for " +
                php(o.amount) +
                " received from " +
                o.label,
            );
            if (ref) load({ action: "ad", ref, code: o.code, cents: o.amount });
          });
      }
      move(c, offerPage, d.offers.length === 100, (n) => {
        offerPage = n;
        load();
      });
    } else {
      const b = box("Transactions");
      note(
        b,
        "Match net cash against the statement amount and a unique statement line ID. Use 4–64 letters, digits, dots, slashes, underscores or hyphens for references.",
      );
      if (d.rows.length)
        button(b, "Export this page · CSV in centavos", () => csv(d.rows));
      else note(b, "No entries on this page.");
      for (const r of d.rows) {
        const row = el(b, "div", "", "revRow");
        el(row, "strong", r.kind + " · " + (names.get(r.subject) || r.subject));
        note(row, date(r.at) + " · " + (r.reference || r.event));
        note(
          row,
          "Revenue " +
            php(r.income) +
            " · Cost " +
            php(r.cost) +
            " · Credits " +
            php(r.credit) +
            " · Cash " +
            php(r.cash),
        );
        if (r.matched) note(row, "Matched · " + r.matched);
        else if (r.cash)
          button(row, "Match statement", () => {
            const ref = prompt("Statement line ID"),
              value = ref && prompt("Signed net amount in pesos");
            if (value)
              load({
                action: "match",
                ref,
                event: r.event,
                cents: Math.round(+value * 100),
              });
          });
      }
      move(b, page, (page + 1) * 100 < total("n"), (n) => {
        page = n;
        load();
      });
      const c = box("Unconfirmed checkouts · latest 100");
      if (!d.pending.length) note(c, "None for these dates.");
      for (const o of d.pending)
        button(
          c,
          "Verify " +
            o.method +
            " · " +
            names.get(o.driver) +
            " · " +
            php(o.cents) +
            " · " +
            o.session.slice(-8),
          () => load({ action: "verify", session: o.session }),
        );
      if (d.enabled) {
        const f = box("Record an expense"),
          bar = el(f, "div", "", "revBar");
        const code = field(bar, "Purpose"),
          ref = field(bar, "Receipt reference"),
          value = field(bar, "Paid (₱)", "number");
        button(bar, "Record expense", () => {
          if (confirm("Record " + php(amount(value)) + " paid?"))
            load({
              action: "expense",
              code: code.value,
              ref: ref.value,
              cents: amount(value),
            });
        });
      }
    }
  }
  load();
}
