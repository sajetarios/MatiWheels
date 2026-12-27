import { check, integer, id } from "./security.js";
const DAY = 86400000;
const method = { GCash: "gcash", Maya: "paymaya" };
const validAmount = (n) => integer(n, 1, 100000000);
const validRef = (s) =>
  typeof s === "string" && /^[a-z0-9][a-z0-9._/-]{3,63}$/i.test(s);
const ready = (env) =>
  env.MW_PRODUCTION_MODE === "true" &&
  /^sk_live_/.test(env.PAYMONGO_SECRET_KEY || "") &&
  env.PAYMONGO_WEBHOOK_SECRET?.length >= 16;
export function entry(
  p,
  kind,
  subject,
  {
    event = id(),
    credit = 0,
    income = 0,
    cost = 0,
    cash = 0,
    reference = null,
  } = {},
) {
  p.add(
    "INSERT INTO revenue_entries(event,at,kind,subject,credit,income,cost,cash,reference) VALUES(?,?,?,?,?,?,?,?,?)",
    event,
    Date.now(),
    kind,
    subject,
    credit,
    income,
    cost,
    cash,
    reference,
  );
}
function adjust(p, d, delta) {
  d.serviceCents = (d.serviceCents || 0) + delta;
  check(integer(d.serviceCents, 0, 100000000), "Check your service balance.");
  p.save(d);
}
export function serviceFee(p, d, t, fee) {
  const subsidy=t.discountCents||0;
  adjust(p, d, subsidy-fee);
  if(subsidy) entry(p,"Group Ride discount",d.id,{credit:subsidy,cost:subsidy,reference:"group-"+t.id});
  entry(p, "Commission", d.id, { event: t.id, credit: -fee, income: fee });
}
function guardEnabled(p) {
  check(p.enabled, "Monetization is off.");
  p.guard("SELECT 1 FROM revenue_config WHERE enabled=1 AND id=1");
}
async function paymongo(env, path, attributes) {
  check(
    /^sk_live_/.test(env.PAYMONGO_SECRET_KEY || ""),
    "Payment verification unavailable.",
    503,
  );
  const res = await fetch(
    "https://api.paymongo.com/v1/checkout_sessions" + path,
    {
      method: attributes ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(9000),
      headers: {
        Authorization: "Basic " + btoa(env.PAYMONGO_SECRET_KEY + ":"),
        "Content-Type": "application/json",
      },
      body: attributes ? JSON.stringify({ data: { attributes } }) : undefined,
    },
  );
  check(
    res.ok,
    "PayMongo could not process this request. Retry verification before paying again.",
    502,
  );
  return (await res.json()).data;
}
// The browser redirect and webhook are notifications only. Re-read the saved
// session from the merchant account and post a paid order exactly once.
export async function verifyOrder(p, session, driver) {
  check(
    typeof session === "string" && /^cs_[A-Za-z0-9_-]{4,100}$/.test(session),
  );
  const o = await p.first(
    "SELECT * FROM revenue_orders WHERE session=?",
    session,
  );
  check(o && (!driver || o.driver === driver), "Unknown checkout.");
  if (o.payment) return { duplicate: true };
  const data = await paymongo(p.env, "/" + session);
  const a = data?.attributes;
  const payment = a?.payments?.find((x) => x.attributes?.status === "paid");
  const m = payment?.attributes;
  check(
    data?.id === session &&
      a?.livemode === true &&
      m?.livemode === true &&
      m.currency === "PHP" &&
      m.amount === o.cents &&
      m.source?.type === method[o.method] &&
      integer(m.fee, 0, o.cents) &&
      /^pay_[a-zA-Z0-9_-]+$/.test(payment.id) &&
      !m.refunds?.length,
    "Payment pending or mismatched. Check the merchant statement.",
  );
  const d = await p.user(o.driver);
  p.guard(
    "SELECT 1 FROM revenue_orders WHERE session=? AND payment IS NULL",
    session,
  );
  p.add(
    "UPDATE revenue_orders SET payment=? WHERE session=?",
    payment.id,
    session,
  );
  adjust(p, d, o.cents);
  entry(p, o.method, d.id, {
    event: session,
    reference: payment.id,
    credit: o.cents,
    cash: o.cents - m.fee,
    cost: m.fee,
  });
  p.audit("serviceTopUp", session, { payment: payment.id });
  await p.commit();
  return { paid: true };
}
export async function driverRevenue(p, d, q) {
  check(d.role === "driver", "Drivers only.", 403);
  if (q.op === "verifyCredit") return verifyOrder(p, q.session, d.id);
  guardEnabled(p);
  const now = Date.now();
  if (q.op === "buyCredit") {
    check(
      ready(p.env) &&
        Object.hasOwn(method, q.method) &&
        typeof q.method === "string" &&
        integer(q.cents, 10000, 500000),
      "Select GCash or Maya and ₱100–₱5,000.",
    );
    await p.throttle("checkout:" + d.id);
    const data = await paymongo(p.env, "", {
      payment_method_types: [method[q.method]],
      reference_number: "MW-" + id(),
      description: "MatiWheels service credits",
      line_items: [
        {
          name: "Driver service credits",
          currency: "PHP",
          amount: q.cents,
          quantity: 1,
        },
      ],
    });
    const url = data?.attributes?.checkout_url;
    check(
      data?.attributes?.livemode === true &&
        /^cs_[A-Za-z0-9_-]{4,100}$/.test(data.id) &&
        typeof url === "string" &&
        new URL(url).origin === "https://checkout.paymongo.com",
      "Checkout unavailable.",
    );
    p.add(
      "INSERT INTO revenue_orders(session,driver,cents,method,created) VALUES(?,?,?,?,?)",
      data.id,
      d.id,
      q.cents,
      q.method,
      now,
    );
    await p.commit();
    return { url, session: data.id };
  }
  if (q.op === "subscribe") {
    check(
      p.pass > 0 && q.cents === p.pass && !(d.passUntil > now),
      "Refresh the subscription terms.",
    );
    p.guard("SELECT 1 FROM revenue_config WHERE pass=?", p.pass);
    p.guard(
      "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
      d.id,
    );
    d.passUntil = now + 30 * DAY;
    adjust(p, d, -p.pass);
    entry(p, "Subscription", d.id, { income: p.pass, credit: -p.pass });
  } else {
    check(q.op === "redeem" && typeof q.code === "string");
    const o = await p.first(
      "SELECT * FROM revenue_offers WHERE code=?",
      q.code.trim().toUpperCase(),
    );
    check(o && o.kind !== "Partner" && o.owner !== d.id, "Invalid code.");
    check(
      await p.first(
        "SELECT 1 FROM revenue_orders WHERE driver=? AND payment IS NOT NULL",
        d.id,
      ),
      "Complete a paid top-up first.",
    );
    p.guard(
      "SELECT 1 FROM revenue_offers WHERE code=? AND active=1 AND used<quota AND ends>?",
      o.code,
      now,
    );
    p.add("UPDATE revenue_offers SET used=used+1 WHERE code=?", o.code);
    adjust(p, d, o.amount);
    // One referral per new recipient, one redemption per promotional code.
    entry(p, o.kind, d.id, {
      event: (o.owner ? "referral" : o.code) + ":" + d.id,
      credit: o.amount,
      cost: o.amount,
      reference: "reward:" + o.code + ":" + d.id,
    });
    if (o.owner) {
      const owner = await p.user(o.owner);
      check(!owner.disabled);
      adjust(p, owner, o.amount);
      entry(p, "Referral bonus", owner.id, {
        event: "bonus:" + d.id,
        credit: o.amount,
        cost: o.amount,
        reference: "bonus:" + o.code + ":" + d.id,
      });
    }
  }
  p.audit(q.op, d.id, { code: q.op === "redeem" ? q.code : null });
  await p.commit();
  return { ok: true };
}
export async function finance(p, q) {
  const { action, code, cents } = q;
  const now = Date.now();
  if (action === "verify") return verifyOrder(p, q.session);
  if (action === "report") {
    const start = q.start,
      end = q.end;
    check(
      integer(start, 0, 4102444800000) &&
        integer(end, start + 1, start + 366 * DAY) &&
        integer(q.page, 0, 1000000) &&
        integer(q.offerPage ?? 0, 0, 1000000) &&
        integer(q.driverPage ?? 0, 0, 1000000),
    );
    const where = " FROM revenue_entries WHERE at>=? AND at<?";
    const summary = await p.all(
      "SELECT kind,count(*) n,sum(income) income,sum(cost) cost,sum(cash) cash,sum(credit) credit,sum(CASE WHEN cash<>0 AND matched IS NULL THEN 1 ELSE 0 END) unmatched" +
        where +
        " GROUP BY kind",
      start,
      end,
    );
    const rows = await p.all(
      "SELECT *" + where + " ORDER BY at DESC,event LIMIT 100 OFFSET ?",
      start,
      end,
      q.page * 100,
    );
    const offers = await p.all(
      "SELECT * FROM revenue_offers ORDER BY ends DESC,code LIMIT 100 OFFSET ?",
      (q.offerPage || 0) * 100,
    );
    const pending = await p.all(
      "SELECT * FROM revenue_orders WHERE payment IS NULL AND created>=? AND created<? ORDER BY created DESC LIMIT 100",
      start,
      end,
    );
    const driverCountRow = await p.first(
      "SELECT count(*) AS n FROM accounts WHERE role='driver'",
    );
    const driverTotal = driverCountRow?.n || 0;
    const drivers = await p.all(
      "SELECT id,json_extract(profile,'$.name') name,coalesce(json_extract(profile,'$.serviceCents'),0) balance,json_extract(profile,'$.passUntil') until FROM accounts WHERE role='driver' ORDER BY name LIMIT 200 OFFSET ?",
      (q.driverPage || 0) * 200,
    );
    const discrepancies = await p.all(
      "SELECT a.id FROM accounts a LEFT JOIN revenue_entries e ON e.subject=a.id WHERE a.role='driver' GROUP BY a.id HAVING coalesce(sum(e.credit),0)<>coalesce(json_extract(a.profile,'$.serviceCents'),0) LIMIT 100",
    );
    return {
      summary,
      rows,
      offers,
      pending,
      drivers,
      driverTotal,
      discrepancies,
      enabled: p.enabled,
      ready: !!ready(p.env),
      pass: p.pass,
      rate: p.rate,
      groupPercent:p.groupPercent,
      rev: p.settingRev,
    };
  }
  if (action === "settings") {
    check(
      q.rev === p.settingRev &&
        typeof q.enabled === "boolean" &&
        (q.groupPercent===undefined || integer(q.groupPercent,0,100)) &&
        integer(q.rate, 0, 100) &&
        integer(q.pass, 0, 10000000),
    );
    check(
      !q.enabled || ready(p.env),
      "Configure production mode and live PayMongo secrets first.",
    );
    p.guard("SELECT 1 FROM settings WHERE rev=?", q.rev);
    if(q.groupPercent!==undefined)p.audit("groupDiscount","cars",{percent:q.groupPercent});
    p.add("UPDATE settings SET rate=?,rev=rev+1 WHERE id=1", q.rate);
    p.add(
      "INSERT INTO revenue_config VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,pass=excluded.pass",
      +q.enabled,
      q.pass,
    );
  } else if (action === "offer") {
    check(
      typeof code === "string" &&
        /^[A-Z0-9_-]{3,24}$/.test(code) &&
        ["Partner", "Promo", "Referral"].includes(q.kind) &&
        typeof q.label === "string" &&
        q.label.trim().length > 1 &&
        q.label.length <= 70 &&
        validAmount(cents) &&
        integer(q.ends, now + 1, now + 366 * DAY) &&
        integer(q.quota, 1, 10000),
    );
    const owner = q.kind === "Referral" ? q.owner : null;
    if (owner !== null)
      check(
        typeof owner === "string" &&
          (await p.first(
            "SELECT 1 FROM accounts WHERE id=? AND role='driver'",
            owner,
          )),
      );
    check(q.kind !== "Referral" || owner);
    p.add(
      "INSERT INTO revenue_offers(code,kind,label,owner,amount,ends,quota) VALUES(?,?,?,?,?,?,?)",
      code,
      q.kind,
      q.label.trim(),
      owner,
      cents,
      q.ends,
      q.quota,
    );
  } else if (action === "toggle") {
    check(typeof q.active === "boolean" && typeof code === "string");
    p.guard(
      "SELECT 1 FROM revenue_offers WHERE code=? AND active=?",
      code,
      +!q.active,
    );
    p.add("UPDATE revenue_offers SET active=? WHERE code=?", +q.active, code);
  } else if (action === "match") {
    check(
      validRef(q.ref) &&
        typeof q.event === "string" &&
        Number.isSafeInteger(cents) &&
        cents !== 0,
    );
    p.guard(
      "SELECT 1 FROM revenue_entries WHERE event=? AND cash=? AND matched IS NULL",
      q.event,
      cents,
    );
    p.add(
      "UPDATE revenue_entries SET matched=? WHERE event=?",
      q.ref.toUpperCase(),
      q.event,
    );
  } else if (action === "expense" || action === "ad") {
    guardEnabled(p);
    check(
      validRef(q.ref) &&
        validAmount(cents) &&
        typeof code === "string" &&
        code.trim().length >= 2 &&
        code.length <= 70,
    );
    if (action === "ad") {
      p.guard(
        "SELECT 1 FROM revenue_offers WHERE kind='Partner' AND code=? AND amount=? AND active=1 AND used<quota AND ends>?",
        code,
        cents,
        now,
      );
      p.add("UPDATE revenue_offers SET used=used+1 WHERE code=?", code);
      entry(p, "Advertising", code, {
        income: cents,
        cash: cents,
        reference: q.ref.toUpperCase(),
      });
    } else
      entry(p, "Expense", code.trim(), {
        cost: cents,
        cash: -cents,
        reference: q.ref.toUpperCase(),
      });
  } else check(false);
  p.audit("finance." + action, code || q.event || "settings", q);
  await p.commit();
  return { ok: true };
}
