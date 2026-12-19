const DAY = 86400000,
  offset = 8 * 3600000,
  PAGE_SIZE = 10;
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
export function mount(host, request, el, button, options = {}) {
  let start = date(Date.now()).slice(0, 8) + "01",
    end = date(Date.now()),
    page = 0,
    offerPage = 0,
    rowPage = 0,
    campaignPage = 0,
    driverPage = 0,
    driverSearch = "",
    tab = ["Summary", "Rates & credits", "Partners & codes", "Ledger"].includes(
      options.tab,
    )
      ? options.tab
      : "Summary",
    busy = false;
  const openPanels = new Set();
  const notice = el(host, "p", "");
  notice.role = "status";
  notice.setAttribute("aria-live", "polite");
  const retry = button(host, "Retry report", () => load());
  retry.hidden = true;
  const body = el(host, "div", "");
  const day = (s) => Date.parse(s + "T00:00:00+08:00");
  const box = (title, disclosure = false) => {
    const b = el(
      body,
      disclosure ? "details" : "article",
      "",
      "revBox" + (disclosure ? " revDisclosure" : ""),
    );
    el(b, disclosure ? "summary" : "h3", title);
    if (disclosure) {
      b.open = openPanels.has(title);
      b.addEventListener("toggle", () => {
        if (!b.isConnected) return;
        if (b.open) openPanels.add(title);
        else openPanels.delete(title);
      });
    }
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
        x.inputMode = "decimal";
      }
    }
    return x;
  }
  function move(b, i, hasMore, change) {
    if (!i && !hasMore) return;
    const bar = el(b, "div", "", "revBar");
    button(bar, "Previous", () => change(i - 1)).disabled = !i;
    el(bar, "span", "Page " + (i + 1)).setAttribute("aria-live", "polite");
    button(bar, "Next", () => change(i + 1)).disabled = !hasMore;
  }
  const cents = (value, signed = false) => {
    const input = String(value).trim();
    const unsigned = signed && input.startsWith("-") ? input.slice(1) : input;
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(unsigned)) return null;
    const valueInCents = Math.round(Number(input) * 100);
    return Number.isSafeInteger(valueInCents) ? valueInCents : null;
  };
  const amount = (x) => cents(x.value);
  const validAmount = (value) =>
    value !== null && value > 0 && value <= 100000000;
  const validRef = (value) => /^[a-z0-9][a-z0-9._/-]{3,63}$/i.test(value);
  async function load(change) {
    if (busy || !host.isConnected) return false;
    busy = true;
    host.setAttribute("aria-busy", "true");
    retry.hidden = true;
    const controls = [...host.querySelectorAll("button,input,select")].map(
      (control) => [control, control.disabled],
    );
    for (const [control] of controls) control.disabled = true;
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
      return true;
    } catch (e) {
      if (!host.isConnected) return false;
      const timedOut = e.name === "TimeoutError" || e.name === "AbortError";
      const message = timedOut
        ? change && !saved
          ? "The connection took too long. Retry the report to check whether your change was saved before sending it again."
          : "The report took too long to load. Retry the report."
        : e.message || "Could not load the report. Please retry.";
      notice.textContent =
        (saved ? "Saved. Retry the report to see the latest values. " : "") +
        message;
      retry.hidden = false;
      return false;
    } finally {
      busy = false;
      host.setAttribute("aria-busy", "false");
      for (const [control, disabled] of controls) control.disabled = disabled;
    }
  }
  function draw(d) {
    body.replaceChildren();
    const head = el(body, "div", "", "revBar revHead");
    el(head, "h2", "Revenue & Monetization");
    el(
      head,
      "strong",
      d.enabled ? "Charges on" : "Pilot · charges off",
      "revFlag",
    );
    const tabs = el(body, "div", "", "revBar revTabs");
    tabs.setAttribute("aria-label", "Revenue sections");
    for (const name of [
      "Summary",
      "Rates & credits",
      "Partners & codes",
      "Ledger",
    ]) {
      const item = button(
        tabs,
        name,
        () => {
          tab = name;
          draw(d);
        },
        name === tab,
      );
      item.setAttribute("aria-pressed", String(name === tab));
    }
    if (["Summary", "Ledger"].includes(tab)) {
      const bar = el(body, "div", "", "revBar revDates");
      const from = field(bar, "From · PHT", "date", start),
        to = field(bar, "Through", "date", end);
      button(bar, "Apply dates", async () => {
        if (
          !from.value ||
          !to.value ||
          from.value > to.value ||
          day(to.value) - day(from.value) >= 366 * DAY
        ) {
          notice.textContent =
            "Choose a start date before the end date, up to 366 days apart.";
          return;
        }
        const previous = { start, end, page, rowPage };
        start = from.value;
        end = to.value;
        page = 0;
        rowPage = 0;
        if (!(await load())) ({ start, end, page, rowPage } = previous);
      });
    }
    const total = (k) => d.summary.reduce((s, r) => s + r[k], 0);
    const names = new Map(
      d.drivers.map((r) => [r.id, r.name + " · " + r.id.slice(-6)]),
    );
    if (tab === "Summary") {
      const grid = el(body, "div", "", "revGrid revMetrics");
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
      if (!d.enabled)
        note(
          body,
          "Charges are off. Pilot test credits are excluded from this money report.",
        );
      const b = box("Income and costs");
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
      const help = el(b, "details", "", "revHelp");
      el(help, "summary", "What do these figures mean?");
      note(
        help,
        "Revenue is earned from commissions, subscriptions and paid advertising. Top-ups add driver credits and are not revenue by themselves.",
      );
      note(
        help,
        "Operating profit is revenue minus recorded costs, before tax. Net cash is money received minus money paid out.",
      );
      const c = box("Payments to check");
      note(
        c,
        total("unmatched") +
          " payments need matching to a statement. " +
          d.discrepancies.length +
          " driver balances need checking across all dates.",
      );
      for (const r of d.discrepancies) note(c, names.get(r.id));
      button(c, "Review ledger", () => {
        tab = "Ledger";
        draw(d);
      });
    } else if (tab === "Rates & credits") {
      const b = box("Charges and prices");
      note(
        b,
        "Commission: " +
          d.rate +
          "% · 30-day pass: " +
          (d.pass ? php(d.pass) : "Not offered"),
      );
      note(
        b,
        "Changes apply to new bookings. Existing rides keep their booked prices.",
      );
      note(
        b,
        d.ready
          ? d.enabled
            ? "The GCash and Maya connection is configured. Real charges are on."
            : "The GCash and Maya connection is configured. Real charges stay off until you enable them."
          : "Online payments need setup. GCash and Maya are unavailable until the production payment connection is configured.",
      );
      const edit = el(b, "details", "", "revHelp");
      el(edit, "summary", "Edit commission, discount & pass price");
      note(
        edit,
        "A pass removes commission for 30 days. Set its price to zero to stop offering new passes.",
      );
      const bar = el(edit, "div", "", "revBar");
      note(b, "Group Ride discount: " + (d.groupPercent ?? 5) + "% · Funded by MatiWheels for 2 or more cars.");
      note(edit, "Set the Group Ride discount to 0 to disable it. Driver earnings stay the same.");
      const discount = field(bar, "Group Ride discount (%)", "number", d.groupPercent ?? 5);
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
          amount(pass) === null ||
          amount(pass) < 0 ||
          amount(pass) > 10000000
        ) {
          notice.textContent =
            "Enter whole commission and discount percentages from 0–100%, and a pass price from ₱0–₱100,000 with at most two decimal places.";
          return;
        }
        if (
          confirm(
            (enabled ? "Apply real charges" : "Use test credits") +
              " for new bookings at " +
              rate.value +
              "% commission, " + discount.value + "% Group Ride discount and " +
              php(amount(pass)) +
              " per 30-day pass?",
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
      rate.step = "1";
      rate.max = "100";
      discount.step = "1";
      discount.max = "100";
      pass.max = "100000";
      button(bar, "Save prices", () => save(d.enabled));
      const actions = el(b, "div", "", "revBar revToolbar");
      button(
        actions,
        d.enabled ? "Disable monetization" : "Enable monetization",
        () => save(!d.enabled),
        true,
      ).disabled = !d.enabled && !d.ready;
      const c = box("Driver service credits");
      note(
        c,
        d.enabled
          ? "Drivers can add credits in Wallet using GCash or Maya. Passes expire without automatic renewal."
          : "These are prepaid service balances. Pilot test credits are shown separately in Wallet and Drivers.",
      );
      const search = field(c, "Find a driver", "search", driverSearch);
      const list = el(c, "div", "", "revDriverList");
      function driverRows() {
        list.replaceChildren();
        const matching = d.drivers.filter((r) =>
          (r.name + " " + r.id)
            .toLowerCase()
            .includes(driverSearch.toLowerCase()),
        );
        driverPage = Math.min(
          driverPage,
          Math.max(0, Math.ceil(matching.length / PAGE_SIZE) - 1),
        );
        if (!matching.length) note(list, "No drivers match this search.");
        for (const r of matching.slice(
          driverPage * PAGE_SIZE,
          (driverPage + 1) * PAGE_SIZE,
        )) {
          const row = el(list, "div", "", "revRow");
          el(row, "strong", names.get(r.id));
          note(
            row,
            php(r.balance) +
              (r.until > Date.now()
                ? " · Pass until " + date(r.until)
                : " · Commission per ride"),
          );
        }
        move(
          list,
          driverPage,
          (driverPage + 1) * PAGE_SIZE < matching.length,
          (n) => {
            driverPage = n;
            driverRows();
          },
        );
      }
      search.oninput = () => {
        driverSearch = search.value;
        driverPage = 0;
        driverRows();
      };
      driverRows();
    } else if (tab === "Partners & codes") {
      const b = box("Create a campaign or code", true);
      note(
        b,
        "Choose paid advertising, a driver promo, or a driver referral reward.",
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
      kind.onchange = () => {
        owner.parentNode.hidden = kind.value !== "Referral";
        price.parentNode.firstChild.textContent =
          kind.value === "Partner"
            ? "Advertising price (₱)"
            : "Credit reward (₱)";
        quota.parentNode.firstChild.textContent =
          kind.value === "Partner" ? "Payment limit" : "Redemption limit";
      };
      kind.onchange();
      quota.min = "1";
      quota.max = "10000";
      quota.step = "1";
      code.maxLength = 24;
      code.placeholder = "e.g. MATI10";
      label.maxLength = 70;
      button(
        bar,
        "Create",
        () => {
          if (!/^[A-Z0-9_-]{3,24}$/.test(code.value.trim().toUpperCase())) {
            notice.textContent =
              "Use 3–24 letters, numbers, underscores or hyphens for the code.";
            return;
          }
          if (
            label.value.trim().length < 2 ||
            label.value.length > 70 ||
            !validAmount(amount(price)) ||
            !Number.isInteger(+quota.value) ||
            +quota.value < 1 ||
            +quota.value > 10000 ||
            !ends.value ||
            !Number.isFinite(day(ends.value)) ||
            day(ends.value) + DAY <= Date.now() ||
            day(ends.value) + DAY > Date.now() + 366 * DAY ||
            (kind.value === "Referral" && !owner.value)
          ) {
            notice.textContent =
              "Enter an offer name, an amount from ₱0.01–₱1,000,000, a whole use limit, and an end date within the next year. Referrals also need a driver.";
            return;
          }
          load({
            action: "offer",
            kind: kind.value,
            code: code.value.trim().toUpperCase(),
            label: label.value,
            cents: amount(price),
            quota: +quota.value,
            ends: day(ends.value) + DAY,
            owner: owner.value,
          });
        },
        true,
      );
      const help = el(b, "details", "", "revHelp");
      el(help, "summary", "How campaigns and rewards work");
      note(
        help,
        "Paid partner names appear in Passenger History until paused or expired. Driver promos require a paid top-up. A referral rewards both drivers once for each referred driver.",
      );
      const c = box("Campaigns and codes");
      body.insertBefore(c, b);
      if (!d.offers.length) note(c, "No campaigns or codes on this page.");
      for (const o of d.offers.slice(
        campaignPage * PAGE_SIZE,
        (campaignPage + 1) * PAGE_SIZE,
      )) {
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
              "Receipt reference (4–64 characters) for " +
                php(o.amount) +
                " received from " +
                o.label,
            );
            if (ref) {
              if (!validRef(ref.trim())) {
                notice.textContent =
                  "Use a receipt reference with 4–64 letters, numbers, dots, slashes, underscores or hyphens.";
                return;
              }
              load({
                action: "ad",
                ref: ref.trim(),
                code: o.code,
                cents: o.amount,
              });
            }
          });
      }
      move(
        c,
        offerPage * 10 + campaignPage,
        (campaignPage + 1) * PAGE_SIZE < d.offers.length ||
          d.offers.length === 100,
        async (n) => {
          const previous = { offerPage, campaignPage };
          offerPage = Math.floor(n / 10);
          campaignPage = n % 10;
          if (offerPage === previous.offerPage) draw(d);
          else if (!(await load())) ({ offerPage, campaignPage } = previous);
        },
      );
    } else {
      const b = box("Transactions");
      const visibleRows = d.rows.slice(
        rowPage * PAGE_SIZE,
        (rowPage + 1) * PAGE_SIZE,
      );
      if (visibleRows.length)
        button(b, "Export this page · CSV in centavos", () => csv(visibleRows));
      else note(b, "No entries on this page.");
      for (const r of visibleRows) {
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
            const ref = prompt(
              "Unique reference from the payment statement (4–64 characters)",
            );
            if (!ref) return;
            if (!validRef(ref.trim())) {
              notice.textContent =
                "Use a statement reference with 4–64 letters, numbers, dots, slashes, underscores or hyphens.";
              return;
            }
            const value = prompt(
              "Amount on the statement in pesos. Use a minus sign for money paid out.",
            );
            if (value) {
              if (
                cents(value, true) === null ||
                cents(value, true) !== r.cash
              ) {
                notice.textContent =
                  "The statement amount must match this entry's net cash: " +
                  php(r.cash) +
                  ".";
                return;
              }
              load({
                action: "match",
                ref: ref.trim(),
                event: r.event,
                cents: cents(value, true),
              });
            }
          });
      }
      move(
        b,
        page * 10 + rowPage,
        page * 100 + (rowPage + 1) * PAGE_SIZE < total("n"),
        async (n) => {
          const previous = { page, rowPage };
          page = Math.floor(n / 10);
          rowPage = n % 10;
          if (page === previous.page) draw(d);
          else if (!(await load())) ({ page, rowPage } = previous);
        },
      );
      if (d.rows.length) {
        const help = el(b, "details", "", "revHelp");
        el(help, "summary", "How to check a payment");
        note(
          help,
          "Compare this entry's net cash with your payment statement, then enter the statement's unique reference. CSV amounts are in centavos: 100 centavos = ₱1.",
        );
      }
      const c = box(
        "Payments awaiting confirmation (" + d.pending.length + ")",
        true,
      );
      if (!d.pending.length)
        note(c, "No payments are awaiting confirmation for these dates.");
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
        const f = box("Record an expense", true),
          bar = el(f, "div", "", "revBar");
        const code = field(bar, "Purpose"),
          ref = field(bar, "Receipt reference"),
          value = field(bar, "Paid (₱)", "number");
        button(bar, "Record expense", () => {
          if (
            code.value.trim().length < 2 ||
            code.value.length > 70 ||
            !validRef(ref.value.trim()) ||
            !validAmount(amount(value))
          ) {
            notice.textContent =
              "Enter a purpose, a receipt reference with 4–64 characters, and an amount from ₱0.01–₱1,000,000 with at most two decimal places.";
            return;
          }
          if (confirm("Record " + php(amount(value)) + " paid?"))
            load({
              action: "expense",
              code: code.value.trim(),
              ref: ref.value.trim(),
              cents: amount(value),
            });
        });
      }
    }
  }
  load();
  return { refresh: () => load() };
}
