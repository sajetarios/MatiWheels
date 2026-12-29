import {prepareDispatch} from "../cloud/dispatch.js";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHmac } from "node:crypto";
import { discoveryPolicy, monthlyPerformance, recordCompletedRating, organicChoices, sponsoredSelection } from "../cloud/discovery.js";

const DAY = 86400000;
const now = 1800000000000;
const timeline = (reviews) => reviews.map(([days, stars]) => [now - days * DAY, stars]);

test("Monthly recognition requires a full maintained month of verified ratings", () => {
  const qualified = timeline(Array.from({ length: 20 }, (_, i) => [57 - i * 3, 5]));
  const result = monthlyPerformance({ ratingTimeline: qualified }, now);
  assert.equal(result.monthlyTopRated, true);
  assert.equal(result.monthlyVotes, 10);
  assert.equal(result.monthlyRating, 5);
  assert.equal(result.monthlySince, now - 30 * DAY);
  // Lifetime totals, unknown legacy dates and a newly earned average prove no streak.
  for (const driver of [
    { votes: 300, sum: 1500 },
    { ratingTimeline: timeline([[2, 5], [1, 5], [0, 5]]) },
    { ratingTimeline: timeline([[40, 5], [38, 5], [35, 5]]) },
    { ratingTimeline: timeline([[40, 5], [38, 5], [35, 5], [20, 5], [10, 5], [5, 5]]) },
    { ratingTimeline: [...qualified, [now - 7 * DAY, 1]] },
    { ratingTimeline: [...qualified, [now + DAY, 5]] },
    { ratingTimeline: [...qualified, [now + DAY, 5]], ratingHistoryIncompleteUntil: now + DAY },
    { ratingTimeline: [...qualified, [now, 6]] },
  ]) assert.equal(monthlyPerformance(driver, now).monthlyTopRated, false);
  // A dip earlier in the month cannot be hidden by a recovered current average.
  const recovery = [...qualified, ...timeline([[25, 1],
    ...Array.from({ length: 20 }, (_, i) => [20 - i / 2, 5])])];
  assert.ok(monthlyPerformance({ ratingTimeline: recovery }, now).monthlyRating >= 4.8);
  assert.equal(monthlyPerformance({ ratingTimeline: recovery }, now).monthlyTopRated, false);
  // Expiry can cause a gap even if every submitted score is five stars.
  const gap = [...qualified.slice(0, 10), ...timeline(Array.from({ length: 10 }, (_, i) => [i / 10, 5]))];
  assert.equal(monthlyPerformance({ ratingTimeline: gap }, now).monthlyTopRated, false);
});

test("Organic matching ignores advertising and ratings while rotating nearby offers", () => {
  const choices = [
    { km: 0.02, d: { lastOfferedAt: 300 }, card: { ref: "close", sponsored: true, rating: 5 } },
    { km: 0.18, d: { lastOfferedAt: 100 }, card: { ref: "waiting", sponsored: false, rating: 4.2 } },
    { km: 0.2, d: {}, card: { ref: "new", sponsored: false, rating: 0 } },
    { km: 0.7, d: {}, card: { ref: "far", sponsored: true, rating: 5, monthlyTopRated: true } },
  ];
  const before = organicChoices(choices).map((x) => x.card.ref);
  assert.deepEqual(before, ["new", "waiting", "close", "far"]);
  for (const candidate of choices) {
    candidate.card.sponsored = !candidate.card.sponsored;
    candidate.card.rating = 5 - candidate.card.rating;
    candidate.card.monthlyTopRated = !candidate.card.monthlyTopRated;
  }
  assert.deepEqual(organicChoices(choices).map((x) => x.card.ref), before);
  choices[2].d.lastOfferedAt = 400;
  assert.equal(organicChoices(choices)[0].card.ref, "waiting");
});

test("One advertising slot is stable within a window and includes every eligible sponsor", () => {
  const cards = Array.from({ length: 12 }, (_, i) => ({ ref: "driver-" + i, sponsored: i !== 11 }));
  const start = Math.floor(now / 300000) * 300000;
  const chosen = sponsoredSelection(cards, "passenger-a", start);
  assert.equal(chosen.length, 1);
  assert.deepEqual(sponsoredSelection(cards.slice().reverse(), "passenger-a", start + 299999), chosen);
  const cycle = Array.from({ length: 11 }, (_, i) => sponsoredSelection(cards, "passenger-a", start + i * 300000)[0].ref);
  assert.equal(new Set(cycle).size, 11);
  assert(!cycle.includes("driver-11"));
  assert.deepEqual(sponsoredSelection([], "passenger-a", start), []);
  assert.deepEqual(sponsoredSelection(cards.map((c) => ({ ...c, sponsored: false })), "passenger-a", start), []);
});

test("Rating evidence is bounded and truncation cannot award a monthly badge", () => {
  const driver = { ratingTimeline: timeline([[70, 5], [40, 5]]) };
  recordCompletedRating(driver, 4, now);
  assert.deepEqual(driver.ratingTimeline, [[now - 40 * DAY, 5], [now, 4]]);
  assert.throws(() => recordCompletedRating(driver, 6, now));
  const busy = { ratingTimeline: Array.from({ length: 2048 }, (_, i) => [now - 40 * DAY + i, 5]) };
  recordCompletedRating(busy, 5, now);
  assert.equal(busy.ratingTimeline.length, 2048);
  assert.ok(busy.ratingHistoryIncompleteUntil > now);
  assert.equal(monthlyPerformance(busy, now).monthlyTopRated, false);
});

const random = () => randomBytes(32).toString("hex");
const bindings = {
  MW_ADMIN_KEY: random(),
  MW_PEPPER: random(),
  MW_MEDIA: random(),
};
const password = random(),
  driver = "driver",
  passenger = "passenger";
const route = { a: 0, b: 1, v: 0, n: 1, method: "Maya" };
const application = {
  first: "Mika",
  last: "Reyes",
  birth: "1990-02-01",
  phone: "0123",
  email: "m@example.test",
  address: "Test Street",
  contact: "Test",
  emergency: "0123",
  license: "ABC123",
  category: "Professional",
  expiry: "2099-02-28",
  type: "Car",
  make: "Toyota",
  model: "Vios",
  year: "2024",
  color: "Blue",
  number: "ABC 000",
  seats: "4",
  ownership: "Owned",
  receipt: "OR123",
  registration: "CR123",
  insurance: "AB123",
  insuredUntil: "2099-02-28",
};
test("Preview aliases cannot access the pilot database", async () => {
  const { default: worker } = await import("../out/pages/_worker.js");
  for (const path of ["/api/pilot", "/api/pilot/photo", "/admin/placements"]) {
    const request = new Request("https://preview.matiwheels-pilot.pages.dev" + path, {method:"POST"});
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 403);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
  }
});

// Each batch gets a fresh local database and synthetic identities.
const batches = process.env.MW_RELEASE_MATRIX === "1" ? 4 : 1;
for (let batch = 0; batch < batches; batch++) {
  test("Progressive dispatch on isolated D1 #" + (batch + 1), t => exercisePilot(t, true, batch));
}
test("Pages Worker and persistent D1", t=>exercisePilot(t,false));
async function exercisePilot(t,dispatchOnly,batch = 0) {
  const dir = await mkdtemp(join(tmpdir(), "mw-"));
  let mf, db, admin;
  async function start() {
    mf = new Miniflare({
      ...convertV4MiniflareOptions({
        cf: false,
        modules: true,
        scriptPath: "out/pages/_worker.js",
        compatibilityDate: "2026-06-01",
        d1Databases: ["DB"],
        bindings,
      }),
      resourcePersistencePath: dir,
    });
    db = await mf.getD1Database("DB");
  }
  t.after(async () => {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  await start();
  for (const file of (await readdir("cloud/migrations")).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile("cloud/migrations/" + file, "utf8");
    for (const query of sql.replace(/^--.*$/gm, "").split(";"))
      if (query.trim()) await db.prepare(query).run();
  }
  await prepareDispatch({db,first:sql=>db.prepare(sql).first()});
  await prepareDispatch({db,first:sql=>db.prepare(sql).first()});
  assert.equal((await db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'protect_assignment_%'").first()).n,2);
  async function api(token, role, op, fields = {}, status = 200) {
    const body = JSON.stringify({ role, op, ...fields });
    const path = role === "admin" ? "/admin/placements" : "/api/pilot";
    const res = await mf.dispatchFetch("https://example.test" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(body)),
        Authorization: "Bearer " + token,
      },
      body,
    });
    const data = await res.json();
    if (status === 0) return res.status;
    assert.equal(
      res.status,
      status,
      op + " " + JSON.stringify(data.error) + " " + res.status,
    );
    return data;
  }
  const owner = (...args) => api(admin, "admin", ...args);
  const signup = async (role, i) =>
    (
      await api("", role, "signup", {
        phone: "0900000000" + i,
        name: "Test " + i,
        password,
        v: 0,
      })
    ).token;
  const dk = await signup(driver, 1),
    pk = await signup(passenger, 2),
    other = await signup(passenger, 3);
  const d = (...args) => api(dk, driver, ...args);
  let driverId, target, ride, who;
  const p = (...args) => api(who, passenger, ...args);
  const race = async (jobs) => {
    const codes = await Promise.all(jobs);
    assert.deepEqual(codes.sort(), [200, ...jobs.slice(1).map(() => 409)]);
    return codes;
  };
  await t.test("car rentals check owner permissions and serialize overlapping approvals",async()=>{
    const jpg="/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDi6KKK+ZP3E//Z";
    const car={brand:"Make",year:2025,plate:"ABC1234",color:"Red",fuel:"Gasoline",mode:"Both",description:"Local car",features:"Air conditioning",policy:"Full tank",weekly:8500,monthly:30000,deposit:1000,extra:250,driverFee:500,photos:[jpg,jpg],model:"Test car",area:"Mati",seats:5,gearbox:"Automatic",rate:1500,windows:[["2099-01-01","2099-01-10"]]};
    await d("rentals",{action:"save",...car},409);
    const application={action:"apply",kind:"company",name:"Test Rentals",description:"Family cars",area:"Mati",publicConsent:true,revision:0};
    await d("rentals",{...application,publicConsent:false},409);
    await d("rentals",application);
    await d("rentals",{action:"save",...car},409);
    const reviewToken=(await api(bindings.MW_ADMIN_KEY,"admin","unlock")).token;
    const review=(op,fields,status)=>api(reviewToken,"admin",op,fields,status);
    const adminEvents=async kind=>(await review("alerts")).items.filter(a=>a.kind===kind);
    const ownerEvents=async kind=>(await d("alerts")).items.filter(a=>a.kind===kind);
    const {hosts:[host]}=await review("rentalHosts");
    assert.deepEqual((await adminEvents("rentalApplication")).map(a=>a.target),[host.owner]);
    assert.equal(host.state,"pending");
    const approveHost={owner:host.owner,revision:host.revision,from:"pending",state:"approved"};
    await review("rentalReview",approveHost);
    await review("rentalReview",approveHost,409);
    assert.equal((await ownerEvents("rentalProfile")).length,1);
    assert.equal((await ownerEvents("rentalProfile"))[0].title,"Rental profile approved");
    await d("rentals",{action:"save",...car});
    assert.equal((await api(pk,passenger,"rentals",{action:"list"})).cars.length,0);
    const {cars:[vehicle]}=await review("rentalHosts");
    assert.equal(vehicle.review,"pending");
    assert.deepEqual((await adminEvents("rentalVehicle")).map(a=>a.target),[vehicle.id]);
    await d("rentals",{action:"visibility",id:vehicle.id,revision:1,publish:true},409);
    await review("rentalReview",{car:vehicle.id,from:"pending",state:"approved",revision:1});
    assert.equal((await api(pk,passenger,"rentals",{action:"images",id:vehicle.id})).photos.length,2);
    assert.equal((await api(pk,passenger,"rentals",{action:"list"})).cars[0].hostName,"Test Rentals");
    assert.deepEqual((await ownerEvents("rentalListing")).map(a=>a.target),[vehicle.id]);
    await review("rentalReview",{owner:host.owner,revision:2,from:"approved",state:"suspended"});
    assert.equal((await api(pk,passenger,"rentals",{action:"list"})).cars.length,0);
    await d("rentals",{...application,revision:3},409);
    await review("rentalReview",{owner:host.owner,revision:3,from:"suspended",state:"approved"});
    await api(other,passenger,"rentals",{...application,kind:"individual",name:"Test individual"});
    await api(other,passenger,"rentals",{action:"save",...car},409);
    await review("lock");
    const {cars:[{id,revision}]}=await d("rentals",{action:"list"});
    const request={id,revision,action:"request",mode:"With driver",pickup:"09:00",drop:"17:00",start:"2099-01-02",end:"2099-01-04"};
    await d("rentals",request,409);
    await api(pk,passenger,"rentals",{...request,end:"2099-01-11"},409);
    await api(pk,passenger,"rentals",{action:"visibility",id,revision,publish:false},409);
    await api(pk,passenger,"rentals",request);
    await api(other,passenger,"rentals",{...request,start:request.end});
    const {bookings}=await d("rentals",{action:"list"});
    assert.equal(bookings.length,2);
    assert.equal(bookings.find(b=>b.start===request.start).terms.due,7250);
    const approve={action:"confirm",meeting:"Plaza at 9 AM"};
    await api(pk,passenger,"rentals",{...approve,id:bookings[0].id},409);
    await race(bookings.map(b=>d("rentals",{...approve,id:b.id},0)));
    const records=await Promise.all([pk,other].map(k=>api(k,passenger,"rentals",{action:"list"})));
    const winner=records.findIndex(r=>r.bookings[0].state==="confirmed");
    const confirmed=records[winner].bookings[0];
    for(const record of records) assert.deepEqual(record.cars[0].busy,[[confirmed.start,confirmed.end]]);
    assert.equal(records[winner].bookings[0].meeting,approve.meeting);
    assert.equal(records[1-winner].bookings[0].meeting,null);
    assert.equal(records[1-winner].bookings[0].state,"unavailable");
    await d("rentals",{action:"save",id,revision,windows:[["2099-01-07","2099-01-10"]]},409);
    await api([pk,other][winner],passenger,"rentals",{action:"cancel",id:records[winner].bookings[0].id});
    await d("rentals",{action:"save",id,revision,windows:[["2099-01-07","2099-01-10"]]});
    await d("rentals",{action:"visibility",id,revision,publish:false},409);
    const refreshed=await api(other,passenger,"rentals",{action:"list"});
    assert.deepEqual(refreshed.cars[0].busy,[]);
    assert.deepEqual(refreshed.cars[0].windows,[["2099-01-07","2099-01-10"]]);
    await api(pk,passenger,"rentals",{...request,start:"2099-01-07",end:"2099-01-08"},409);
    const pricing={action:"pricing",id,revision:refreshed.cars[0].revision,rate:2100,weekly:10000,monthly:35000,extra:0,deposit:500,driverFee:300};
    await api(pk,passenger,"rentals",pricing,409);
    await d("rentals",{...pricing,rate:0},409);
    await d("rentals",{...pricing,deposit:-1},409);
    const before=(await d("rentals",{action:"list"})).bookings;
    await d("rentals",pricing);
    await d("rentals",pricing,409);
    const after=await d("rentals",{action:"list"});
    assert.equal(after.cars[0].rate,2100);
    assert.equal(after.cars[0].info.weekly,10000);
    assert.equal(after.cars[0].info.images,2);
    assert.deepEqual(after.bookings.map(b=>b.terms),before.map(b=>b.terms));
    await api(pk,passenger,"rentals",{...request,revision:pricing.revision,start:"2099-01-07",end:"2099-01-08"},409);
    await d("rentals",{action:"visibility",id,revision:after.cars[0].revision,publish:false});
    assert.equal((await api(pk,passenger,"rentals",{action:"list"})).cars.length,0);
  });
  await t.test(
    "sessions, role separation, verification, corrections and stale approvals",
    async () => {
      await api("", passenger, "get", {}, 401);
      await api(dk, "admin", "list", {}, 403);
      await api(dk, passenger, "get", {}, 409);
      await api(
        "",
        passenger,
        "signin",
        { phone: "09000000002", password: random() },
        401,
      );
      const session = await api("", passenger, "signin", {
        phone: "+639000000002",
        password,
      });
      await api(session.token, passenger, "logout");
      await api(session.token, passenger, "get", {}, 401);
      admin = (await api(bindings.MW_ADMIN_KEY, "admin", "unlock")).token;
      await d("online", { zone: 0 }, 409);
      const submit = { step: 4, revision: 1, application, attest: true };
      await d("saveApplication", submit);
      await d("submitCheck", submit);
      const inbox=await owner("alerts");
      assert.equal(inbox.pending,1);
      assert.equal(inbox.items[0].kind,"application");
      assert.deepEqual((await api(pk,passenger,"alerts")).items.map(a=>a.kind),["security"]);
      driverId = (await owner("list")).drivers[0].id;
      await owner("correction", {
        id: driverId,
        revision: 2,
        note: "Please review",
      });
      await d("submitCheck", { ...submit, revision: 2 });
      await owner("verify", { id: driverId, revision: 2 }, 409);
      await owner("verify", { id: driverId, revision: 3 });
      assert.equal((await d("alerts")).items.filter(a=>a.kind==="decision").length,2);
      await d("vehiclePhoto", { revision: 3, share: true, jpeg: "bad" }, 409);
    },
  );
  await t.test("duplicate wallet and sponsorship decisions", async () => {
    const row = (await owner("list")).drivers[0];
    const credit = {
      id: row.id,
      rev: row.rev,
      amount: 100,
      balance: row.balance,
    };
    await race([owner("credit", credit, 0), owner("credit", credit, 0)]);
    await d("promote", { amount: 25 });
    const review = (await owner("list")).drivers[0];
    assert.equal(review.online, false);
    assert.equal(review.sponsorship.eligibility.canApprove, true);
    assert.deepEqual(review.sponsorship.eligibility.blockers, []);
    const placement = review.ad.id;
    const vote = { id: driverId, placement };
    await race([owner("approve", vote, 0), owner("approve", vote, 0)]);
    assert.equal((await d("get")).balance, 57500);
    await d("online", { zone: 0 });
    const featured = await api(pk, passenger, "preview", route);
    assert.equal(featured.sponsored.length, 1);
    assert.equal(featured.sponsored[0].badge, "");
    assert.equal(featured.sponsored[0].monthlyTopRated, false);
    assert.equal(featured.sponsored[0].status, "Online");
    assert.deepEqual(featured.discoveryPolicy, discoveryPolicy);
    await owner("revoke", vote);
    await d("online", { zone: 0 });
    assert.deepEqual((await d("get")).matchingPoint, [6.95012,126.21707]);
    assert.equal((await api(pk, passenger, "get", {})).matchingPoint, undefined);
  });
  if(dispatchOnly){
    const book=(op,data,status)=>api(pk,passenger,op,data,status);
    const request={...route,progressive:true,method:"Cash"};
    const fix=pos=>({pos,time:Date.now(),accuracy:8});
    const due=()=>db.prepare("UPDATE idempotency_keys SET response=json_set(response,'$.search.next',0) WHERE op='dispatch'").run();
    await t.test("Decline releases driver, excludes repeat offer and allows cancellation",async()=>{
      const {trip}=await book("request",request);
      assert.equal(trip.search.radius,1);
      assert.ok(trip.offerUntil-Date.now()<=20000);
      await d("skip",{id:trip.id});
      await due();
      const next=await book("get");
      assert.equal(next.trip.id,trip.id);
      assert.equal(next.trip.search.waiting,true);
      assert.ok(!(await d("get")).trip);
      await book("cancel",{id:trip.id,s:1});
      assert.ok(!(await book("get")).trip);
    });
    await t.test("A driver coming online during a search receives the offer",async()=>{
      await d("offline");
      const {trip}=await book("request",request);
      assert.ok(trip.search.waiting);
      await book("request",request,409);
      await d("online",{zone:0});
      await due();
      assert.equal((await book("get")).trip.search.waiting,false);
      assert.equal((await d("get")).trip.id,trip.id);
      await book("cancel",{id:trip.id,s:1});
    });
    const samples=JSON.parse(await readFile("tests/mati-points.json","utf8"));
    await t.test("Rural search reaches 8 km only at 90s and expires without a second offer",async()=>{
      const pin=samples.Bobon;
      await d("online",{zone:0,matchingFix:fix([6.9239,126.2726])});
      const {trip}=await book("request",{...request,pin});
      assert.ok(trip.search.waiting);
      for(const seconds of [20,40,60,90]){
        await db.prepare("UPDATE idempotency_keys SET response=json_set(response,'$.search.next',0,'$.search.started',?) WHERE op='dispatch'").bind(Date.now()-seconds*1000).run();
        const state=await book("get");
        assert.equal(state.trip.search.waiting,seconds<90);
      }
      await db.prepare("UPDATE rides SET data=json_set(data,'$.expires',0) WHERE id=?").bind(trip.id).run();
      assert.ok(!(await book("get")).trip);
      assert.ok(!(await d("get")).trip);
    });
    const ids = new Set();
    const offsets = [[0.001,0],[0,0.001],[-0.001,0],[0,-0.001]];
    const [lat, lon] = offsets[batch];
    assert.equal(Object.keys(samples).length, 26);
    for(const [name,pos] of Object.entries(samples)){
      await t.test(name+" GPS booking through settlement",async()=>{
        await d("online",{zone:0,matchingFix:fix(pos)});
        const {trip}=await book("request",{...request,pin:pos,destPin:[pos[0]+lat,pos[1]+lon]});
        const id=trip.id;
        assert.equal(trip.search.waiting,false);
        assert.equal((await d("get")).trip.confirmLocation,true);
        await d("accept",{id,matchingFix:{...fix(pos),accuracy:51}},409);
        await d("accept",{id,matchingFix:fix(pos)});
        for(const s of [2,3,4])await d("advance",{id,s});
        await book("offerPayment",{id});
        await d("confirmPayment",{id});
        const receipt=(await book("get")).history[0];
        assert.equal(receipt.s,6);
        assert.equal(receipt.fare,trip.fare);
        assert.equal(receipt.id,id);
        assert.ok(receipt.receipt && trip.fare > 0);
        assert.ok(!ids.has(id));
        ids.add(id);
        await d("confirmPayment",{id},409);
        const after = (await book("get")).history.filter(item => item.id === id);
        assert.deepEqual(after,[receipt]);
      });
    }
    return;
  }
  await t.test("Expanded locations use stable indices and compatible drivers", async () => {
    const {points,pin} = await import("../cloud/ride-rules.js");
    const count = points.length;
    assert.ok(count > 400 && points.every(pin));
    assert.equal(new Set(globalThis.matiLocations.map(row=>row[0])).size,count);
    assert.equal(await readFile("assets/locations.js","utf8"),await readFile("web/locations.js","utf8"));
    const trip = {...route, a:count-2, b:count-1};
    assert.equal((await api(pk,passenger,"preview",trip)).available,null);
    await d("online",{zone:trip.a,locationCount:count-1});
    assert.equal((await api(pk,passenger,"preview",trip)).available,null);
    await d("get",{locationCount:count});
    assert.deepEqual((await d("get")).matchingPoint,points[trip.a]);
    assert.ok((await api(pk,passenger,"preview",trip)).available);
    await d("get",{locationCount:count+1});
    assert.ok((await api(pk,passenger,"preview",trip)).available,"Invalid catalog claims must not replace the valid limit");
    await d("get",{locationCount:6});
    assert.equal((await api(pk,passenger,"preview",trip)).available,null,"An older client must not receive an unknown destination");
    await api(pk,passenger,"preview",{...trip,b:count},409);
    await d("online",{zone:0});
  });
  await t.test("Sponsorship diagnostics explain blockers and preserve pending credits", async () => {
    const original = (await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile;
    const base = JSON.parse(original);
    const placement = { id: random(), state:"pending", requestedAt:Date.now() };
    const pending = {...base, online:false, ad:placement};
    const put = async value => db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(JSON.stringify(value),driverId).run();
    const review = async () => (await owner("list")).drivers.find(row=>row.id===driverId).sponsorship;
    try {
      for (const [changes, blocker, message] of [
        [{disabled:true}, "accountEnabled", /account is disabled/],
        [{check:{...base.check,state:"pending"}}, "verificationApproved", /verification is not approved/],
        [{balance:2400}, "sufficientCredit", /at least ₱25/],
      ]) {
        await put({...pending,...changes});
        const result=await review();
        assert.equal(result.eligibility.canApprove,false);
        assert.ok(result.eligibility.blockers.includes(blocker));
        assert.equal(result.queuePosition,null);
        const denied=await owner("approve",{id:driverId,placement:placement.id},409);
        assert.match(denied.error,message);
        assert.match(denied.error,/no test credits were charged/);
        const state=JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile);
        assert.equal(state.ad.state,"pending");
        assert.equal(state.balance,changes.balance??base.balance);
      }
      await put({...pending,check:{...base.check,expires:Date.now()-1000}});
      const restored = await d("get");
      assert.equal(restored.approved,1);
      assert.equal(restored.check.state,"approved");
      assert.equal((await owner("list")).drivers.find(row=>row.id===driverId).check.state,"approved");
      assert.equal((await review()).eligibility.canApprove,true);
      await put(pending);
      // An unfinished offer blocks approval even for an approved offline driver.
      const now=Date.now(), requestId=random().slice(0,32);
      const passengerId=(await db.prepare("SELECT id FROM accounts WHERE role='passenger' LIMIT 1").first()).id;
      await db.prepare("INSERT INTO rides(id,p,d,stage,stamp,data) VALUES(?,?,?,1,?,?)")
        .bind(requestId,passengerId,driverId,now,JSON.stringify({expires:now-1000,fare:100,rate:10})).run();
      try {
        const result=await review();
        assert.equal(result.eligibility.checks.noUnfinishedRide,false);
        assert.equal(result.eligibility.canApprove,false);
        const denied=await owner("approve",{id:driverId,placement:placement.id},409);
        assert.match(denied.error,/unfinished ride/);
        const offer=(await owner("list")).rides.find(r=>r.id===requestId);
        assert.equal(offer.expires,now-1000);
        await owner("releaseExpiredOffer",{id:requestId,rev:offer.rev+1},409);
        await db.prepare("UPDATE rides SET data=? WHERE id=?")
          .bind(JSON.stringify({expires:now+60000,fare:100,rate:10}),requestId).run();
        await owner("releaseExpiredOffer",{id:requestId,rev:offer.rev},409);
        await db.prepare("UPDATE rides SET stage=2,data=? WHERE id=?")
          .bind(JSON.stringify({expires:now-1000,fare:100,rate:10}),requestId).run();
        await owner("releaseExpiredOffer",{id:requestId,rev:offer.rev},409);
        await db.prepare("UPDATE rides SET stage=1 WHERE id=?").bind(requestId).run();
        await owner("releaseExpiredOffer",{id:requestId,rev:offer.rev});
        assert.equal((await db.prepare("SELECT stage FROM rides WHERE id=?").bind(requestId).first()).stage,7);
        assert.equal((await review()).eligibility.canApprove,true);
      } finally {await db.prepare("DELETE FROM rides WHERE id=?").bind(requestId).run();}
      assert.equal((await review()).eligibility.canApprove,true);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM wallet WHERE event=?").bind(placement.id).first()).n,0);
    } finally {await put(JSON.parse(original));}
  });
  await t.test("Bobon GPS and coverage are independent of driver distance",async()=>{
    const pos=[6.8667,126.3251], fix=()=>({pos,accuracy:9,time:Date.now()});
    const {serviceArea:area}=await owner("list");
    assert.equal(area.barangays.length,26);
    assert.deepEqual(area.paused,[]);
    const paused=[area.barangays.find(b=>b.name==="Bobon").id];
    await d("online",{zone:0,matchingFix:fix()});
    assert.ok((await api(pk,passenger,"preview",{...route,pin:pos})).available);
    assert.ok(!(await api(pk,passenger,"preview",route)).available);
    await owner("coverage",{rev:area.rev,paused:[0]},409);
    await api(pk,"admin","coverage",{rev:area.rev,paused},403);
    const saved=await owner("coverage",{rev:area.rev,paused});
    assert.deepEqual(saved.serviceArea.paused,paused);
    await owner("coverage",{rev:area.rev,paused:[]},409);
    await api(pk,passenger,"preview",{...route,pin:pos},409);
    await d("online",{zone:0,matchingFix:fix()},409);
    assert.equal((await d("get")).coveragePaused,true);
    await owner("coverage",{rev:saved.serviceArea.rev,paused:[]});
    await d("online",{zone:0});
  });
  await t.test("GPS matching retains the confirmed point for one hour without fabricating GPS freshness", async () => {
    const point = [6.951, 126.216], now = Date.now();
    const fix = { pos: point, accuracy: 12, time: now };
    await d("online", { zone: 4, matchingFix: { ...fix, accuracy: 500 } }, 409);
    await d("online", { zone: 4, matchingFix: { ...fix, time: now - 120000 } }, 409);
    let state = await d("online", { zone: 4, matchingFix: fix });
    assert.deepEqual(state.matchingPoint, point);
    assert.equal(state.matchingSource, "gps");
    assert.equal(state.matchingReady, true);
    const available = await api(pk, passenger, "preview", route);
    assert.ok(available.available);
    assert.equal(available.available.matchingPoint, undefined);
    assert.equal(available.available.matchingAt, undefined);
    const passengerState = await api(pk, passenger, "get", {matchingFix:fix});
    assert.equal(passengerState.matchingPoint, undefined);
    const old = JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile);
    try {
      const stale = {...old, matchingAt: Date.now()-61000, matchingWrittenAt:Date.now()-61000, seen:Date.now()};
      await db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(JSON.stringify(stale),driverId).run();
      const retained=await d("get");
      assert.equal(retained.matchingReady,true);
      assert.equal(retained.matchingAt,stale.matchingAt);
      assert.equal((await api(pk, passenger, "preview", route)).available.stationary,true);
      state=await d("get",{matchingFix:{pos:[6.952,126.215],accuracy:10,time:Date.now()}});
      assert.equal(state.matchingReady,true);
      assert.deepEqual(state.matchingPoint,[6.952,126.215]);
      const unchanged=await d("get",{matchingFix:{pos:[6.93,126.28],accuracy:10,time:Date.now()-20000}});
      assert.deepEqual(unchanged.matchingPoint,[6.952,126.215]);
    }finally{await d("offline");await d("online",{zone:0});}
    assert.equal((await d("get")).matchingSource,"manual");
  });
  await t.test("Closing the driver browser expires discovery after one hour and foreground confirmation restores it", async () => {
    const parked = async () => {
      const ago = Date.now() - 3600000;
      await db.prepare("UPDATE accounts SET profile=json_set(profile,'$.seen',?,'$.matchingAt',?,'$.matchingWrittenAt',?,'$.availableUntil',?,'$.shiftUntil',?) WHERE id=?")
        .bind(ago,ago,ago,Date.now()-1,Date.now()-1,driverId).run();
      const admin = (await owner("list")).drivers.find(row => row.id === driverId);
      assert.equal(admin.online,true);
      assert.equal(admin.reachable,false);
      assert.equal((await api(pk,passenger,"preview",route)).available,null);
    };
    try {
      await d("online",{zone:0,matchingFix:{pos:[6.951,126.216],accuracy:12,time:Date.now()}});
      await parked();
      const reopened = await d("get");
      assert.equal(reopened.online,true);
      assert.equal(reopened.matchingSource,"gps");
      assert.equal(reopened.matchingReady,false);
      assert.equal((await api(pk,passenger,"preview",route)).available,null);
      const restored = await d("get",{foreground:true,push:false,matchingFix:{pos:[6.952,126.215],accuracy:10,time:Date.now()}});
      assert.equal(restored.matchingReady,true);
      assert.ok((await api(pk,passenger,"preview",route)).available);
      await d("offline");
      assert.equal((await d("get")).online,false);
      await d("online",{zone:0});
      await parked();
      const fixed = await d("get",{foreground:true,push:false});
      assert.equal(fixed.online,true);
      assert.equal(fixed.matchingSource,"manual");
      assert.equal(fixed.matchingReady,true);
      assert.ok((await api(pk,passenger,"preview",route)).available);
    } finally { await d("offline"); await d("online",{zone:0}); }
  });
  await t.test("a retained fixed-location driver explicitly confirms the waiting point before accepting",async()=>{
    const {points}=await import("../cloud/ride-rules.js");
    await d("online",{zone:0,foreground:true,push:false});
    const waiting=(await d("get")).matchingPoint;
    const ago=Date.now()-180000;
    await db.prepare("UPDATE accounts SET profile=json_set(profile,'$.seen',?,'$.matchingConfirmedAt',?) WHERE id=?")
      .bind(ago,ago,driverId).run();
    const offered=(await api(pk,passenger,"request",route)).trip;
    try{
      const pending=await d("get");
      assert.equal(pending.trip.confirmLocation,true);
      assert.deepEqual(pending.matchingPoint,waiting);
      await d("accept",{id:offered.id},409);
      await d("accept",{id:offered.id,confirmWaitingPoint:points[4]},409);
      const accepted=await d("accept",{id:offered.id,confirmWaitingPoint:waiting});
      assert.equal(accepted.trip.s,2);
    }finally{
      const current=(await api(pk,passenger,"get")).trip;
      if(current)await api(pk,passenger,"cancel",{id:current.id,s:current.s});
      await d("online",{zone:0});
    }
  });
  await t.test("Discovery groups enforce month evidence, ad expiry and booking eligibility", async () => {
    const original = (await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile;
    const profile = JSON.parse(original);
    const at = Date.now();
    const reviews = Array.from({ length: 20 }, (_, i) => [at - (57 - i * 3) * DAY, 5]);
    const put = async (changes) => db.prepare("UPDATE accounts SET profile=? WHERE id=?")
      .bind(JSON.stringify({ ...profile, votes: 100, sum: 500, seen: Date.now(), ...changes }), driverId).run();
    try {
      await put({});
      let data = await api(pk, passenger, "discover", route);
      assert.equal(data.choices.length, 1);
      assert.equal(data.monthlyTopRated.length, 0);
      assert.equal(data.available.badge, "");
      await put({ ratingTimeline: reviews });
      data = await api(pk, passenger, "preview", route);
      assert.equal(data.monthlyTopRated.length, 1);
      assert.equal(data.available.monthlyTopRated, true);
      assert.equal(data.available.badge, "Top rated · 30 days");
      assert.equal(data.sponsored.length, 0);
      assert.equal(data.available.ratingTimeline, undefined);
      assert.equal(data.available.ratingHistoryIncompleteUntil, undefined);
      await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "active", ends: at + DAY } });
      data = await api(pk, passenger, "preview", route);
      assert.equal(data.sponsored.length, 1);
      assert.equal(data.monthlyTopRated.length, 1);
      assert.equal(data.available.badge, "Top rated · 30 days");
      assert.equal(data.available.monthlyTopRated, true);
      await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "active", ends: at - 1 } });
      assert.equal((await api(pk, passenger, "preview", route)).sponsored.length, 0);
      await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "pending" } });
      assert.equal((await api(pk, passenger, "preview", route)).sponsored.length, 0);
      for (const changes of [
        { online: false }, { seen: at - 3600001,availableUntil:at-1,shiftUntil:at-1 }, { balance: 0 }, { disabled: true },
        { vehicle: 1 }, { zone: 4 },
        { check: { ...profile.check, state: "suspended" } },
        { check: { ...profile.check, state: "pending" } },
      ]) {
        await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "active", ends: at + DAY }, ...changes });
        data = await api(pk, passenger, "preview", route);
        assert.equal(data.available, null, JSON.stringify(changes));
        assert.deepEqual(data.sponsored, []);
        assert.deepEqual(data.monthlyTopRated, []);
      }
      await put({ check: { ...profile.check, vehicle: { ...profile.check.vehicle, seats: 1 } } });
      assert.equal((await api(pk, passenger, "preview", { ...route, n: 2 })).available, null);
    } finally {
      await db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(original, driverId).run();
    }
  });
  await t.test("Many sponsors cannot buy organic visibility, an automatic match, or a retry", async () => {
    const original = (await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile;
    const base = JSON.parse(original), at = Date.now();
    const reviews = Array.from({ length: 20 }, (_, i) => [at - (57 - i * 3) * DAY, 5]);
    const fixtures = Array.from({ length: 7 }, (_, i) => ({
      id: random().slice(0, 32),
      profile: { ...base, name: "Fair driver " + i, ref: random().slice(0, 32),
        seen: at, online: true, zone: 0, pin: null, lastOfferedAt: 200 + i,
        votes: i === 0 ? 0 : 100, sum: i === 0 ? 0 : 500,
        ratingTimeline: i === 1 ? [...reviews, [at - DAY, 5]] : [],
        ad: i === 0 ? undefined : { id: random(), state: "active", ends: at + DAY },
      },
    }));
    const rides = [];
    const put = (id, profile) => db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(JSON.stringify(profile), id).run();
    const cancel = async (ride) => { rides.push(ride.id); await api(pk, passenger, "cancel", { id: ride.id, s: 1 }); };
    try {
      for (const fixture of fixtures) {
        fixture.profile.shiftSession=random();
        await db.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,'driver',?,?,?,?)")
          .bind(fixture.id, "synthetic-" + fixture.id, random(), random(), JSON.stringify(fixture.profile)).run();
        await db.prepare("INSERT INTO sessions VALUES(?,?,?)").bind(fixture.profile.shiftSession,fixture.id,at+DAY).run();
      }
      await put(driverId, { ...base, lastOfferedAt: 100, seen: at, ratingTimeline: reviews });
      const first = await api(pk, passenger, "preview", route);
      assert.equal(first.available.ref, base.ref);
      assert.equal(first.choices.length, 8);
      assert.equal(first.sponsored.length, 1);
      assert.deepEqual(new Set(first.monthlyTopRated.map((c) => c.ref)), new Set([base.ref, fixtures[1].profile.ref]));
      assert.equal(first.monthlyTopRated[0].ref, fixtures[1].profile.ref);
      const ordered = first.choices.map((c) => c.ref);
      // Flip every paid flag without changing suitability or offer history.
      for (const fixture of fixtures) await put(fixture.id, { ...fixture.profile, ad: undefined });
      await put(driverId, { ...base, lastOfferedAt: 100, seen: at, ratingTimeline: reviews,
        ad: { id: random(), state: "active", ends: at + DAY } });
      const flipped = await api(pk, passenger, "preview", route);
      assert.deepEqual(flipped.choices.map((c) => c.ref), ordered);
      assert.equal(flipped.available.ref, first.available.ref);
      assert.equal(flipped.available.badge, "Top rated · 30 days");
      assert.deepEqual(flipped.monthlyTopRated.map((c) => c.ref), first.monthlyTopRated.map((c) => c.ref));
      for (const fixture of fixtures) await put(fixture.id, fixture.profile);
      await put(driverId, { ...base, lastOfferedAt: 100, seen: at, ratingTimeline: reviews });

      let requested = (await api(pk, passenger, "request", route)).trip;
      assert.equal(requested.partner, base.name);
      const offered = JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile);
      assert.ok(offered.lastOfferedAt >= at);
      // The next longest-waiting nearby driver is new and unsponsored.
      await d("skip", { id: requested.id });
      requested = (await api(pk, passenger, "get")).trip;
      assert.equal(requested.partner, fixtures[0].profile.name);
      await cancel(requested);
      requested = (await api(pk, passenger, "request", route)).trip;
      assert.equal(requested.partner, fixtures[1].profile.name);
      await cancel(requested);
      // An explicit passenger choice continues to override ordinary matching.
      requested = (await api(pk, passenger, "request", { ...route, target: fixtures[6].profile.ref })).trip;
      assert.equal(requested.partner, fixtures[6].profile.name);
      assert.equal(requested.direct, true);
      await cancel(requested);
    } finally {
      for (const id of rides) await db.prepare("DELETE FROM rides WHERE id=?").bind(id).run();
      for (const fixture of fixtures) {
        await db.prepare("DELETE FROM rides WHERE d=?").bind(fixture.id).run();
        await db.prepare("DELETE FROM sessions WHERE owner=?").bind(fixture.id).run();
        await db.prepare("DELETE FROM accounts WHERE id=?").bind(fixture.id).run();
      }
      await put(driverId, JSON.parse(original));
    }
  });
  await t.test("Sponsorship capacity and the eligible queue are atomic and never charge waiting requests", async () => {
    const base = JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile);
    const at = Date.now(), fixtures = [];
    const seed = async (state, requestedAt, vehicle = 0) => {
      const row = { id: random().slice(0, 32), profile: { ...base, balance: 50000, vehicle,
        check: { ...base.check, vehicle: { ...base.check.vehicle, type: vehicle ? "Motorcycle" : "Car", seats: vehicle ? 1 : 4 } },
        name: "Capacity driver", ref: random().slice(0, 32), seen: at,
        ad: { id: random(), state, requestedAt, ...(state === "active" ? { ends: at + DAY } : {}) },
      } };
      fixtures.push(row);
      await db.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,'driver',?,?,?,?)")
        .bind(row.id, "synthetic-" + row.id, random(), random(), JSON.stringify(row.profile)).run();
      return row;
    };
    const decide = (row, status = 200) => owner("approve", { id: row.id, placement: row.profile.ad.id }, status);
    const read = async (row) => JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(row.id).first()).profile);
    try {
      const active = [];
      for (let i = 0; i < 4; i++) active.push(await seed("active", at - 10000 - i));
      const first = await seed("pending", at - 2000), second = await seed("pending", at - 1000);
      let report = await owner("list");
      assert.equal(report.drivers.find((row) => row.id === first.id).sponsorship.queuePosition, 1);
      assert.equal(report.drivers.find((row) => row.id === second.id).sponsorship.queuePosition, 2);
      assert.ok(report.drivers.find((row) => row.id === second.id).sponsorship.eligibility.blockers.includes("firstInQueue"));
      assert.equal(report.sponsorshipCapacity[0].activeCount, 4);
      await decide(second, 409);
      assert.equal((await read(second)).balance, 50000);
      const codes = await Promise.all([decide(first, 0), decide(first, 0), decide(second, 0)]);
      assert.deepEqual(codes.sort(), [200, 409, 409]);
      assert.equal((await read(first)).balance, 47500);
      assert.equal((await read(second)).balance, 50000);
      assert.equal((await read(second)).ad.state, "pending");
      report = await owner("list");
      assert.equal(report.sponsorshipCapacity[0].activeCount, 5);
      assert.equal(report.sponsorshipCapacity[0].capacityAvailable, false);
      assert.equal(report.drivers.find((row) => row.id === second.id).sponsorship.queuePosition, 1);
      assert.ok(report.drivers.find((row) => row.id === second.id).sponsorship.eligibility.blockers.includes("capacityAvailable"));
      assert.equal((await db.prepare("SELECT count(*) AS n FROM wallet WHERE event=?").bind(first.profile.ad.id).first()).n, 1);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM wallet WHERE event=?").bind(second.profile.ad.id).first()).n, 0);
      // The cap is per vehicle type, rather than one shared cap for all drivers.
      const motorcycle = await seed("pending", at - 1000, 1);
      await decide(motorcycle);
      assert.equal((await read(motorcycle)).balance, 47500);
      // Existing active placements above a new cap are preserved, never erased.
      const legacy = await seed("active", at - 20000);
      await decide(second, 409);
      assert.equal((await read(legacy)).ad.state, "active");
      assert.equal((await owner("list")).sponsorshipCapacity[0].activeCount, 6);
      for (const row of active.slice(0, 2)) {
        row.profile.ad.ends = at - 1;
        await db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(JSON.stringify(row.profile), row.id).run();
      }
      await decide(second);
      assert.equal((await read(second)).balance, 47500);
      assert.equal((await owner("list")).sponsorshipCapacity[0].activeCount, 5);
    } finally {
      for (const row of fixtures) {
        await db.prepare("DELETE FROM wallet WHERE driver=?").bind(row.id).run();
        await db.prepare("DELETE FROM accounts WHERE id=?").bind(row.id).run();
      }
    }
  });
  await t.test("Vehicle category changes cannot transfer a reserved ad slot or jump its queue", async () => {
    const original = (await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile;
    const base = JSON.parse(original), at = Date.now(), fixtures = [];
    const motorcycle = { ...application, type: "Motorcycle", make: "Honda", model: "Click", seats: "1" };
    const put = (profile) => db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(JSON.stringify(profile), driverId).run();
    const read = async () => db.prepare("SELECT profile,rev FROM accounts WHERE id=?").bind(driverId).first();
    const submit = (fields, status = 200) => d("submitCheck", {
      step: 4, revision: base.check.revision, application: fields, attest: true,
    }, status);
    try {
      // Reserve all motorcycle places and retain an earlier eligible request.
      for (let i = 0; i < 6; i++) {
        const row = { id: random().slice(0, 32), profile: { ...base, vehicle: 1, online: false,
          check: { ...base.check, vehicle: { ...base.check.vehicle, type: "Motorcycle", make: "Honda", model: "Click", seats: 1 } },
          ad: { id: random(), state: i < 5 ? "active" : "pending", requestedAt: at - 2 * DAY,
            ...(i < 5 ? { ends: at + DAY } : {}) },
        } };
        fixtures.push(row);
        await db.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,'driver',?,?,?,?)")
          .bind(row.id, "synthetic-" + row.id, random(), random(), JSON.stringify(row.profile)).run();
      }
      const active = { ...base, online: false, ad: { id: random(), state: "active", ends: at + DAY } };
      await put(active);
      const before = await read();
      const rejected = await submit(motorcycle, 409);
      assert.match(rejected.error, /active sponsorship.*current vehicle category/);
      assert.match(rejected.error, /expires.*Super Admin/);
      const unchanged = await read();
      assert.equal(unchanged.profile, before.profile);
      assert.equal(unchanged.rev, before.rev);
      assert.equal((await owner("list")).sponsorshipCapacity[1].activeCount, 5);

      // Document or vehicle updates inside the reserved category remain usable.
      let state = await submit({ ...application, model: "Yaris" });
      assert.equal(state.vehicle, 0);
      assert.equal(state.check.state, "pending");
      assert.equal(state.check.vehicle.model, "Yaris");
      assert.equal(state.ad.id, active.ad.id);
      assert.equal(state.ad.state, "active");
      assert.equal(state.balance, base.balance);

      await put({ ...base, online: false, ad: { id: random(), state: "active", ends: at - 1 } });
      state = await submit(motorcycle);
      assert.equal(state.vehicle, 1);
      assert.equal(state.balance, base.balance);
      assert.equal(state.ad, null);
      await owner("verify", { id: driverId, revision: state.check.revision });
      assert.equal((await owner("list")).sponsorshipCapacity[1].activeCount, 5);

      const pending = { id: random(), state: "pending", requestedAt: at - 5 * DAY };
      await put({ ...base, online: false, ad: pending });
      const submittedAt = Date.now();
      state = await submit(motorcycle);
      assert.equal(state.vehicle, 1);
      assert.equal(state.balance, base.balance);
      assert.equal(state.ad.id, pending.id);
      assert.equal(state.ad.state, "pending");
      assert.ok(state.ad.requestedAt >= submittedAt);
      assert.ok(state.ad.requestedAt > pending.requestedAt);
      await owner("verify", { id: driverId, revision: state.check.revision });
      state = await d("get");
      assert.equal(state.sponsorship.queuePosition, 2);
      assert.equal(state.sponsorship.capacityAvailable, false);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM wallet WHERE event=?").bind(pending.id).first()).n, 0);
    } finally {
      for (const row of fixtures) await db.prepare("DELETE FROM accounts WHERE id=?").bind(row.id).run();
      await put(JSON.parse(original));
    }
  });
  await t.test("one driver, eight racing requests, one ride", async () => {
    target = (await api(pk, passenger, "preview", route)).available.ref;
    await race(
      Array.from({ length: 8 }, (_, i) =>
        api(i % 2 ? pk : other, passenger, "request", { ...route, target }, 0),
      ),
    );
    who = (await api(pk, passenger, "get")).trip ? pk : other;
    ride = (await p("get")).trip.id;
    assert.equal((await owner("list")).active, 1);
    assert.equal((await d("get")).trip.a, undefined);
    await owner("rate", { rate: 12, rev: 0 });
    await d("message", { id: ride, text: "Too early" }, 409);
    const offers=(await d("alerts")).items.filter(a=>a.target===ride);
    assert.equal(offers.length,1);
    assert.match(offers[0].body,/₱/);
    assert.equal((await p("alerts")).items.some(a=>a.kind==="offer"),false);
    await d("accept", { id: ride });
    assert.equal((await p("alerts")).items[0].title,"Driver accepted");
  });
  await t.test("private ride chat and opt-in contact", async () => {
    const id = ride;
    await api(
      who === pk ? other : pk,
      passenger,
      "message",
      { id, text: "intruder" },
      409,
    );
    await p("message", { id, text: " " }, 409);
    await p("message", { id, text: "x".repeat(401) }, 409);
    await p("message", { id, text: " At the gate ", from: driver });
    const result = (await d("message", { id, text: "On my way" })).trip;
    assert.deepEqual(
      result.messages.map((m) => m.from),
      [passenger, driver],
    );
    assert.equal((await p("get")).trip.messages[0].text, "At the gate");
    const msg=(await p("alerts")).items.find(a=>a.kind==="message");
    assert.equal(msg.target,ride);
    assert.doesNotMatch(msg.body,/On my way/);
    await d("alertClear",{event:msg.event});
    assert.ok((await p("alerts")).items.some(a=>a.event===msg.event));
    await p("alertDeleteRead");
    assert.ok((await p("alerts")).items.some(a=>a.event===msg.event));
    await p("alertRead",{event:msg.event});
    await p("alertDeleteRead");
    assert.ok(!(await p("alerts")).items.some(a=>a.event===msg.event));
    assert.equal(result.contact, "");
    await d("shareNumber", { id, text: "09000000002" }, 409);
    await d("shareNumber", { id, text: "09000000001" });
    assert.equal((await p("get")).trip.contact, "+639000000001");
    assert.equal((await p("get")).trip.contacts, undefined);
    assert.doesNotMatch(
      JSON.stringify(await owner("list")),
      /At the gate|639000000001/,
    );
    await d("shareNumber", { id, text: "" });
    assert.equal((await p("get")).trip.contact, "");
    await d("shareNumber", { id, text: "09000000001" });
  });
  await t.test(
    "Worker restart, private SOS, fresh GPS only in safety console, none in general reports or closed records",
    async () => {
      await mf.dispose();
      await start();
      assert.equal((await p("get")).trip.rate, 10);
      assert.equal((await p("get")).trip.origin, undefined);
      assert.ok((await d("get")).trip.origin);
      const fix = { id: ride, sid: random().slice(0, 32) };
      await d("liveStart", fix);
      const update = {
        ...fix,
        pos: [6.95, 126.21],
        accuracy: 9,
        time: Date.now(),
      };
      assert.equal((await d("liveFix", update)).acceptedAt, update.time);
      const original = (await p("get")).trip.live;
      await d("liveStart", fix); // Lost start response retried with the same sharing session.
      assert.equal((await d("liveFix", update)).acceptedAt, update.time);
      assert.equal((await p("get")).trip.live.at, original.at);
      await d("liveFix", { ...update, time: update.time - 1 }, 409);
      await d("liveFix", { ...update, pos: [6.951, 126.21] }, 409);
      await api(who===pk?other:pk,passenger,"sos",{id:ride},403);
      await api(pk,"admin","safety",{},403);
      await p("sos",{id:ride});
      await p("sos",{id:ride});
      assert.equal((await d("get")).trip.safety,undefined);
      await d("sos",{id:ride});
      const incident=await owner("safety");
      assert.deepEqual(incident.rides.find(r=>r.id===ride).gps.pos,update.pos);
      assert.equal(incident.cases.length,2);
      assert.equal((await owner("alerts")).items.filter(a=>a.kind==="safety").length,2);
      for(const c of incident.cases){
        await owner("respond",{id:c.id,action:"ack"});
        await owner("respond",{id:c.id,action:"resolve",outcome:"Verified safe"});
      }
      assert.equal((await owner("safety")).cases.length,0);
      const report=await owner("compliance",{export:true});
      assert.equal(report.cases.length,2);
      assert.ok(!JSON.stringify(report).includes("126.21"));
      await db.prepare("INSERT INTO safety_cases(id,ride,source,opened) VALUES(?,?,?,?)")
        .bind("checkin",ride,"Long stop",Date.now()).run();
      assert.equal((await p("get")).trip.safety.caseId,"checkin");
      await d("safe",{id:ride,caseId:"checkin"},403);
      assert.equal((await owner("safetyCount")).count,0);
      await p("safe",{id:ride,caseId:"checkin"});
      assert.equal((await p("get")).trip.safety,undefined);
      await db.prepare("INSERT INTO safety_cases(id,ride,source,opened) VALUES(?,?,?,?)")
        .bind("overdue",ride,"Off route",Date.now()-61000).run();
      assert.equal((await owner("safetyCount")).count,1);
      await p("safe",{id:ride,caseId:"overdue"},409);
      await owner("respond",{id:"overdue",action:"ack"});
      await owner("respond",{id:"overdue",action:"resolve",outcome:"Verified safe"});
      assert.deepEqual((await p("get")).trip.live.pos, update.pos);
      const receivedAt = Date.now(), observedAt = receivedAt - 20000;
      await db.prepare("UPDATE rides SET data=json_set(data,'$.live.at',?,'$.live.time',?) WHERE id=?")
        .bind(receivedAt, observedAt, ride).run();
      const delayed = (await p("get")).trip.live;
      assert.equal(delayed.at, receivedAt);
      assert.equal(delayed.time, observedAt);
      assert.ok(delayed.remaining > 0 && delayed.remaining <= 10000);
      await db.prepare("UPDATE rides SET data=json_set(data,'$.live.at',?,'$.live.time',?) WHERE id=?")
        .bind(receivedAt, receivedAt - 31000, ride).run();
      assert.equal((await p("get")).trip.live, undefined);
      assert.equal((await db.prepare("SELECT json_extract(data,'$.live') AS live FROM rides WHERE id=?").bind(ride).first()).live, null);
      await d("liveFix", { ...update, time: Date.now() + 1 });
      assert.equal(
        (await api(who === pk ? other : pk, passenger, "get")).trip,
        undefined,
      );
      // Only the assigned driver can start provider work. With no provider
      // secret configured, the Worker remains usable and spends no allowance.
      const routeRequest = { id: ride, s: 2, consent: true, reason: "start" };
      await p("route", routeRequest, 403);
      await d("route", { ...routeRequest, s: 4 }, 403);
      const unavailable = await d("route", routeRequest);
      assert.equal(unavailable.routing.reason, "provider-not-configured");
      const usage = (await owner("routingUsage")).routingUsage;
      assert.equal(usage.storageReady, true);
      assert.equal(usage.primaryConfigured, false);
      assert.equal(usage.providers[0].dailyUsed, 0);
      const at = Date.now(), shared = { status: "ready", provider: "tomtom", tripId: ride, stage: 2,
        revision: "synthetic-shared-route", generatedAt: at, freshUntil: at + 90000, expiresAt: at + 600000,
        route: { code: "Ok", routes: [{ geometry: { coordinates: [[126.21,6.95],[126.21707,6.95012]] } }] } };
      await db.prepare("INSERT INTO routing_routes(ride,stage,sharing,generated_at,expires_at,data) VALUES(?,?,?,?,?,?)")
        .bind(ride, 2, fix.sid, at, shared.expiresAt, JSON.stringify(shared)).run();
      const driverRoute = (await d("get")).trip.routing,
        passengerRoute = (await p("get")).trip.routing;
      assert.equal(driverRoute.revision, passengerRoute.revision);
      assert.deepEqual(driverRoute.route, passengerRoute.route);
      assert(!JSON.stringify(passengerRoute).includes(fix.sid));
      assert(!JSON.stringify(await owner("list")).includes("126.21"));
      await d("liveStop", fix);
      const stopped = (await p("get")).trip;
      assert.equal(stopped.live, undefined);
      assert.equal(stopped.routing.route, null);
      assert.equal(stopped.routing.reason, "start-navigation");
      assert.equal((await db.prepare("SELECT count(*) AS n FROM routing_routes WHERE ride=?").bind(ride).first()).n, 0);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM routing_jobs WHERE ride=?").bind(ride).first()).n, 0);
      await d("liveStart", fix);
      await d("liveFix", { ...update, time: Date.now() + 1 });
      await db.prepare("INSERT INTO routing_routes(ride,stage,sharing,generated_at,expires_at,data) VALUES(?,?,?,?,?,?)")
        .bind(ride, 2, fix.sid, at, shared.expiresAt, JSON.stringify(shared)).run();
      await d("advance", { id: ride, s: 2 });
      assert.equal((await db.prepare("SELECT count(*) AS n FROM routing_routes WHERE ride=?").bind(ride).first()).n, 0);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM routing_jobs WHERE ride=?").bind(ride).first()).n, 0);
      for (const s of [3, 4]) await d("advance", { id: ride, s });
      const state = await p("get");
      assert(!state.trip.live && state.trip.qr.length === 33);
    },
  );
  await t.test(
    "payment and rating replay block, wallet reconciles",
    async () => {
      await d("confirmPayment", { id: ride }, 409);
      await p("offerPayment", { id: ride });
      await race(
        Array.from({ length: 6 }, () => d("confirmPayment", { id: ride }, 0)),
      );
      await race([
        p("reviewRide", { id: ride, stars: 5 }, 0),
        p("reviewRide", { id: ride, stars: 5 }, 0),
      ]);
      const report = await owner("list");
      const settled = (await p("get")).history[0];
      assert.equal(settled.receipt.passenger, who === pk ? "Test 2" : "Test 3");
      assert.equal(settled.receipt.driver, "Test 1");
      assert.equal(settled.receipt.vehicle.number, application.number);
      assert.equal((await d("get")).history[0].receipt, undefined);
      assert.equal(report.drivers[0].votes, 1);
      assert.ok(Number.isSafeInteger(settled.ratedAt));
      const evidence = JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile).ratingTimeline;
      assert.deepEqual(evidence, [[settled.ratedAt, 5]]);
      assert.equal(monthlyPerformance({ ratingTimeline: evidence }).monthlyTopRated, false);
      assert.equal(report.drivers[0].balance, 56500);
      assert.equal(
        report.wallet.reduce((n, r) => n + r.delta, 0),
        56500,
      );
      assert.deepEqual(report.totals, [1, 100, 1000]);
      const closedAt = report.recent.find(([ref]) => ref === ride.slice(0, 8))[7];
      const phtDate = (stamp) => new Date(stamp + 8 * 3600000).toISOString().slice(0, 10);
      assert.ok(Number.isSafeInteger(closedAt));
      assert.equal(report.rideActivity.length, 14);
      assert.equal(report.rideActivity.at(-1).date, phtDate(report.generatedAt));
      assert.equal(report.rideActivity.find(({ date }) => date === phtDate(closedAt)).settled, 1);
      assert(
        !JSON.stringify(
          (await db.prepare("SELECT * FROM rides").all()).results,
        ).includes("126.21"),
      );
    },
  );
  await t.test(
    "preferred driver, fee consent, admin cancellation, suspension and session lock",
    async () => {
      const link = (await p("previous")).drivers[0].link;
      await p("prefer", { id: link, on: true });
      await d("offline");
      await d("online", { zone: 0 });
      await d("favoriteRequests", { enabled: false });
      assert.equal((await p("preview", { ...route, target, favorite: true })).available, null);
      await d("favoriteRequests", { enabled: true });
      assert.equal((await p("preview", { ...route, target, favorite: true })).available.ref, target);
      const favoriteRequest = (await p("request", { ...route, target, favorite: true })).trip;
      assert.equal(favoriteRequest.favorite, true);
      assert.equal(favoriteRequest.fare, 100);
      const row = await db.prepare("SELECT data FROM rides WHERE id=?").bind(favoriteRequest.id).first();
      const saved = JSON.parse(row.data);
      assert.ok(saved.expires > Date.now() && saved.expires <= Date.now() + 30000);
      await d("proposePickup", { id: favoriteRequest.id, amount: 10 }, 409);
      await d("skip", { id: favoriteRequest.id });
      assert.equal((await p("get")).trip, undefined);
      await db.prepare("DELETE FROM rides WHERE id=?").bind(favoriteRequest.id).run();
      await d("offline");
      assert.equal((await p("previous")).drivers[0].status, "Offline");
      await d("online", { zone: 4 });
      assert.equal((await p("preview", { ...route, target, favorite: true })).available, null);
      await p("request", { ...route, target, favorite: true }, 409);
      await p("message", { id: ride, text: "Too late" }, 409);
      assert.doesNotMatch(
        JSON.stringify(await p("get")),
        /At the gate|639000000001/,
      );
      const id = (await p("request", { ...route, target })).trip.id;
      await d("proposePickup", { id, amount: 20 });
      await p("approvePickup", { id, amount: 21 }, 409);
      assert.equal((await p("get")).trip.fare, 100);
      await race([
        p("approvePickup", { id, amount: 20 }, 0),
        p("approvePickup", { id, amount: 20 }, 0),
      ]);
      const report = await owner("list");
      assert.equal(report.rides[0].fare, 120);
      await owner("cancelRide", { id, rev: 0, note: "Test" }, 409);
      await owner("cancelRide", { id, rev: report.rides[0].rev, note: "Test" });
      assert.equal((await d("get")).balance, 56500);
      await owner("suspend", {
        id: driverId,
        rev: report.drivers[0].rev,
        note: "Review",
      });
      await d("online", { zone: 0 }, 409);
      const account = (await owner("list")).accounts.find(
        (r) => r.name === "Test 2",
      );
      const disabled = await owner("disable", {
        id: account.id,
        rev: account.rev,
        note: "Account check",
      });
      await api(pk, passenger, "get", {}, 401);
      await api(
        "",
        passenger,
        "signin",
        { phone: "09000000002", password },
        401,
      );
      await owner("enable", {
        id: account.id,
        rev: disabled.accounts.find((x) => x.id === account.id).rev,
        note: "Verified",
      });
      await api("", passenger, "signin", { phone: "09000000002", password });
      await owner("lock");
      await owner("list", {}, 403);
      admin=(await api(bindings.MW_ADMIN_KEY,"admin","unlock")).token;
      const initial=await owner("list");
      const draft={vehicle:0,fuelCents:6500,basis:"trip",rounding:"prorate",effectiveAt:0,authority:"Synthetic authority",fuelSource:"Synthetic fuel reference",rev:initial.rev};
      await api(other,passenger,"tariffDraft",draft,409);
      await owner("tariffDraft",{...draft,fuelCents:4999},409);
      const savedPolicy=await owner("tariffDraft",draft);
      assert.equal(savedPolicy.tariffPolicies.active.length,0);
      const version=savedPolicy.tariffPolicies.drafts[0].version;
      await owner("tariffApprove",{id:version,rev:savedPolicy.rev,attest:false},409);
      const approvedPolicy=await owner("tariffApprove",{id:version,rev:savedPolicy.rev,attest:true});
      assert.equal(approvedPolicy.tariffPolicies.active[0].version,version);
      await owner("tariffApprove",{id:version,rev:approvedPolicy.rev,attest:true},409);
      const scheduled=await owner("tariffDraft",{...draft,rev:approvedPolicy.rev,fuelCents:8000,effectiveAt:Date.now()+86400000});
      const future=await owner("tariffApprove",{id:scheduled.tariffPolicies.drafts[0].version,rev:scheduled.rev,attest:true});
      assert.equal(future.tariffPolicies.active[0].fuelCents,6500);
      assert.equal(future.tariffPolicies.history[0].status,"scheduled");
      assert.equal((await api(other,passenger,"preview",route)).tariffVersion,version);
      await api(other,passenger,"request",route,409);
      await api(other,passenger,"fareQuote",{...route,consent:true},503);
      // Synthetic approved driver and server-signed route: real provider calls
      // are exercised separately with the shared quota adapter, never live.
      await db.prepare("UPDATE accounts SET profile=json_set(profile,'$.check.state','approved','$.check.expires',?,'$.online',1,'$.zone',0,'$.seen',?,'$.pin',NULL,'$.matchingSource','manual') WHERE id=?").bind(Date.now()+DAY,Date.now(),driverId).run();
      const hmac=value=>createHmac("sha256",bindings.MW_PEPPER).update(value).digest("hex");
      const session=hmac("session:"+other);
      const proof=(revision=future.rev,policyVersion=version)=>{
        const offer={version:policyVersion,rev:revision,meters:3505,minutes:8,expires:Date.now()+120000};
        offer.sig=hmac(JSON.stringify(["mw-fare-v1",session,route.a,route.b,route.v,route.n,null,offer.version,offer.rev,offer.meters,offer.minutes,offer.expires]));
        return offer;
      };
      const priceQuote=proof();
      await api(other,passenger,"request",{...route,priceQuote:{...priceQuote,meters:1000}},409);
      // Ensure the favorite link exists for the exact passenger/driver pair.
      const passengerId=(await db.prepare("SELECT owner FROM sessions WHERE digest=?").bind(session).first()).owner;
      await db.prepare("INSERT INTO links(p,d,link,preferred) VALUES(?,?,?,1) ON CONFLICT(p,d) DO UPDATE SET preferred=1").bind(passengerId,driverId,random()).run();
      const fav=await api(other,passenger,"request",{...route,target,favorite:true,priceQuote});
      assert.equal(fav.trip.fare,21.52);assert.equal(fav.trip.tariff.version,version);
      assert.equal(fav.trip.feeCents,258);assert.equal(fav.trip.favorite,true);
      await d("skip",{id:fav.trip.id});
      const auto=await api(other,passenger,"request",{...route,priceQuote});
      assert.equal(auto.trip.fare,21.52);assert.equal(auto.trip.feeCents,258);
      const newRev=(await owner("rate",{rate:15,rev:future.rev})).rev;
      assert.equal((await api(other,passenger,"get")).trip.feeCents,258);
      await d("accept",{id:auto.trip.id});
      for(const s of [2,3,4])await d("advance",{id:auto.trip.id,s});
      await api(other,passenger,"offerPayment",{id:auto.trip.id});
      await d("confirmPayment",{id:auto.trip.id});
      const receipt=(await api(other,passenger,"get")).history[0];
      assert.equal(receipt.fare,21.52);assert.equal(receipt.feeCents,258);assert.equal(receipt.tariff.version,version);
      await api(other,passenger,"request",{...route,priceQuote},409);
      // Evaluate the scheduled policy at an exact future time in the pure ledger
      // test; the live Worker uses the server/database clocks, not a client clock.
      assert.ok(newRev>future.rev);
    },
  );
  await t.test("automatic login, linked modes, rotation and trip lock", async () => {
    await db.prepare("DELETE FROM attempts").run();
    const phone = "09000000008";
    const credentials = { phone, password };
    const login = (extra={}, status=200) => api("", "auto", "signin", {...credentials,...extra}, status);
    await signup(passenger,8);
    await login({choice:driver},401);
    const one = await login({phone:"+63 900 000 0008"});
    assert.equal(one.role,passenger);
    assert.equal(one.proof,undefined);
    await login({password:random()},401);
    await signup(driver,8);
    assert.deepEqual(await login(),{chooseMode:true});
    const both = await login({choice:driver});
    assert.equal(both.role,driver);
    assert.ok(both.proof);
    await api(one.token,passenger,"switchMode",{proof:both.proof},409);
    const ride = "mode-lock";
    await db.prepare("INSERT INTO rides(id,p,d,stage,stamp,data) SELECT ?,p.id,d.id,5,?,'{}' FROM accounts p JOIN accounts d ON d.phone=p.phone WHERE p.role='passenger' AND d.role='driver' AND p.profile LIKE '%Test 8%'").bind(ride,Date.now()).run();
    assert.deepEqual(await login(),{chooseMode:true});
    assert.equal((await login({choice:passenger})).role,passenger);
    assert.equal((await login({choice:driver})).role,driver);
    assert.equal((await db.prepare("SELECT stage FROM rides WHERE id=?").bind(ride).first()).stage,5);
    await api(both.token,driver,"switchMode",{proof:both.proof},409);
    await db.prepare("DELETE FROM rides WHERE id=?").bind(ride).run();
    const switched = await api(both.token,driver,"switchMode",{proof:both.proof});
    assert.equal(switched.role,passenger);
    await api(both.token,driver,"get",{},401);
    const back = await api(switched.token,passenger,"switchMode",{proof:switched.proof});
    assert.equal(back.role,driver);
    assert.equal((await api(back.token,driver,"get")).approved,0);
    await db.prepare("DELETE FROM attempts").run();
    const otherPassword=random();
    await signup(passenger,9);
    await api("",driver,"signup",{phone:"09000000009",name:"Second",password:otherPassword,v:1});
    const separate=await login({phone:"09000000009"});
    assert.equal(separate.role,passenger);
    assert.equal(separate.proof,undefined);
    await api(separate.token,passenger,"switchMode",{password},403);
    const linked=await api(separate.token,passenger,"switchMode",{password:otherPassword});
    assert.equal(linked.role,driver);
    assert.ok(linked.proof);
    await db.prepare("UPDATE accounts SET profile=json_set(profile,'$.disabled',1) WHERE json_extract(profile,'$.name')='Second'").run();
    await login({phone:"09000000009",password:otherPassword},403);
    await api(linked.token,driver,"switchMode",{proof:linked.proof},401);
  });

  await t.test("Admin browser access requires both halves and only activity extends idle time", async () => {
    await db.prepare("DELETE FROM attempts").run();
    async function request(op,token,cookie="",status=200) {
      const res=await mf.dispatchFetch("https://example.test/admin/placements",{
        method:"POST",headers:{"Content-Type":"application/json",Origin:"https://example.test",
          "X-MW-Browser":"1",Authorization:"Bearer "+token,Cookie:cookie},body:JSON.stringify({op})
      });
      assert.equal(res.status,status,op);
      return {data:await res.json(),cookie:res.headers.get("set-cookie")};
    }
    const unlock=()=>request("unlock",bindings.MW_ADMIN_KEY);
    const first=await unlock(), second=await unlock();
    const ref=first.data.token, cookie=first.cookie.split(";")[0];
    assert.match(ref,/^mwa\.[a-f0-9]{32}$/);
    assert.match(first.cookie,/; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    assert.ok(!JSON.stringify(first.data).includes(cookie.split("=")[1]));
    await request("list",ref,"",403);
    await request("list",ref,second.cookie.split(";")[0],403);
    await request("list","",cookie,403);
    await api(ref,passenger,"get",{},401);
    await db.prepare("UPDATE owners SET expires=?").bind(Date.now()+60000).run();
    const read=await request("list",ref,cookie);
    assert.ok(read.data.remaining>0 && read.data.remaining<=60000);
    const active=await request("activity",ref,cookie);
    assert.equal(active.data.remaining,900000);
    const locked=await request("lock",ref,cookie);
    assert.match(locked.cookie,/Max-Age=0/);
    await request("list",ref,cookie,403);
    await db.prepare("UPDATE owners SET expires=0").run();
    await request("activity",second.data.token,second.cookie.split(";")[0],403);
  });

  await t.test("Browser references require their cookie, rotate together and expire on logout", async () => {
    await db.prepare("DELETE FROM attempts").run();
    async function send(fields, token="", cookie="", expected=200) {
      const res = await mf.dispatchFetch("https://example.test/api/pilot", {
        method:"POST", headers:{"Content-Type":"application/json", Cookie:cookie,
          "User-Agent":"iPhone CriOS Safari", Authorization:"Bearer "+token, Origin:"https://example.test"},
        body:JSON.stringify({role:passenger,...fields})
      });
      assert.equal(res.status, expected);
      assert.match(res.headers.get("Cache-Control"), /no-store/);
      const cookies = res.headers.getSetCookie();
      return {data:await res.json(), cookies, cookie:cookies.at(-1)?.split(";")[0]};
    }
    const login = {op:"signin",role:"auto",choice:passenger,phone:"09000000008",password,browserSession:true};
    const tab = await send(login);
    assert.match(tab.data.token,/^mwt\.[a-f0-9]{32}$/);
    assert.match(tab.cookies[0],/^__Host-mw-notice-.*; Max-Age=2592000$/);
    assert.match(tab.cookies.at(-1),/^__Host-mw-[a-f0-9]{32}=/);
    assert.doesNotMatch(tab.cookies.at(-1),/Max-Age/);
    const legacy = await send({...login,remember:true});
    assert.match(legacy.cookies.at(-1),/Max-Age=86400$/);
    const renew = {op:"get",renewTrusted:true};
    for (const original of [tab,legacy]) {
      const result = await send(renew,original.data.token.replace("mwt.","mwp."),original.cookie);
      assert.equal(result.cookies.length,0);
    }
    const saved = await send({...login,remember:true,trustedDays:30});
    assert.match(saved.data.token,/^mwp\.[a-f0-9]{32}$/);
    assert.match(saved.cookies[0],/^__Host-mw-.*; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$/);
    assert.ok(!JSON.stringify(saved.data).includes(saved.cookie.split("=")[1]));
    await send({op:"get"},saved.data.token,"",401);
    await send({op:"get"},saved.data.token,tab.cookie,401);
    await send({op:"get"},"",saved.cookie,401);
    const sessionKey = entry => createHmac("sha256",bindings.MW_PEPPER)
      .update("trusted-session:"+entry.data.token.slice(4)+entry.cookie.split("=")[1]).digest("hex");
    const expiry = async entry => (await db.prepare("SELECT expires FROM sessions WHERE digest=?")
      .bind(sessionKey(entry)).first()).expires;
    const age = (entry,until) => db.prepare("UPDATE sessions SET expires=? WHERE digest=?")
      .bind(until,sessionKey(entry)).run();
    assert.ok(await expiry(saved) > Date.now()+29*DAY);
    const short = Date.now()+600000;
    await age(saved,short);
    await send({op:"get"},saved.data.token,saved.cookie);
    assert.equal(await expiry(saved),short);
    const refreshed = await send(renew,saved.data.token,saved.cookie);
    assert.match(refreshed.cookies[0],/Max-Age=2592000$/);
    assert.equal(refreshed.cookie,saved.cookie);
    assert.ok(await expiry(saved) > Date.now()+29*DAY);
    assert.equal((await send(renew,saved.data.token,saved.cookie)).cookies.length,0);
    const next = await send({op:"switchMode",proof:saved.data.proof},saved.data.token,saved.cookie);
    assert.match(next.cookies[0],/Max-Age=0$/);
    assert.equal(next.data.role,driver);
    assert.notEqual(next.data.token,saved.data.token);
    await send({op:"get"},saved.data.token,saved.cookie,401);
    assert.ok(await expiry(next) > Date.now()+29*DAY);
    await age(next,short);
    const driverRefresh = await send({...renew,role:driver},next.data.token,next.cookie);
    assert.match(driverRefresh.cookies[0],/Max-Age=2592000$/);
    const out = await send({op:"logout",role:driver},next.data.token,next.cookie);
    assert.match(out.cookies[0],/Max-Age=0$/);
    await send({...renew,role:driver},next.data.token,next.cookie,401);
    const marker = saved.cookies.find(c=>c.startsWith("__Host-mw-notice-")).split(";")[0];
    await send({op:"get"},tab.data.token,marker,401);
    const countNotices = async () => (await db.prepare(
      "SELECT count(*) AS n FROM alerts WHERE kind='security' AND title='New sign-in'").first()).n;
    const beforeRepeat = await countNotices();
    const repeated = await send({...login,remember:true,trustedDays:30},"",marker);
    assert.equal(await countNotices(),beforeRepeat);
    await send({op:"logout"},repeated.data.token,repeated.cookie);
    const expired = await send({...login,remember:true,trustedDays:30});
    assert.equal(await countNotices(),beforeRepeat+1);
    await age(expired,Date.now()-1);
    await send(renew,expired.data.token,expired.cookie,401);
    await db.prepare("UPDATE sessions SET expires=0").run();
    await send({op:"get"},tab.data.token,tab.cookie,401);
  });
}

test("Immutable cache paths match public asset bytes and exclude private content", async () => {
  const {createHash} = await import("node:crypto");
  const headers = await readFile("out/pages/_headers","utf8");
  assert.match(headers,/\/static\/\*\n  Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers,/\/admin\/\*\n  Cache-Control: no-store/);
  assert.match(headers,/\/release.json\n  Cache-Control: no-store/);
  for(const path of ["index.html","driver/index.html"]){
    const html = await readFile("out/pages/"+path,"utf8");
    const refs = [...html.matchAll(/"\/static\/([a-f0-9]{24})\/([a-z-]+\.(?:css|js))"/g)];
    for(const asset of ["pilot.js","leaf.js","leaf.css"])
      assert.ok(refs.some(ref=>ref[2]===asset), asset);
    if(path==="index.html"){
      assert.ok(refs.some(ref=>ref[2]==="place-directory.js"));
      assert.ok(html.indexOf("/sessions.js")>=0 && html.indexOf("/sessions.js")<html.indexOf("/leaf.js"));
    }
    for(const [,hash,name] of refs){
      const bytes = await readFile("out/pages/static/"+hash+"/"+name);
      assert.equal(createHash("sha256").update(bytes).digest("hex").slice(0,24),hash);
    }
  }
});

test("real D1 outbox, encrypted admin Web Push and Android decision ticket with stubbed provider endpoints",async t=>{
 const ec=async()=>crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"])
 const pub=async pair=>Buffer.from(await crypto.subtle.exportKey("raw",pair.publicKey)).toString("base64url")
 const vapid=await ec(),browser=await ec()
 const rsa=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",hash:"SHA-256",modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,["sign","verify"])
 const config={...bindings,VAPID_PRIVATE_KEY:(await crypto.subtle.exportKey("jwk",vapid.privateKey)).d,VAPID_PUBLIC_KEY:await pub(vapid),
 FCM_SERVICE_ACCOUNT:JSON.stringify({client_email:"test@example.invalid",project_id:"synthetic",private_key:Buffer.from(await crypto.subtle.exportKey("pkcs8",rsa.privateKey)).toString("base64")})}
 const requests=[]
 const mf=new Miniflare(convertV4MiniflareOptions({cf:false,modules:true,scriptPath:"out/pages/_worker.js",compatibilityDate:"2026-06-01",d1Databases:["DB"],bindings:config,
 outboundService:async req=>{
 const body=Buffer.from(await req.arrayBuffer())
 requests.push({url:req.url,headers:req.headers,body})
 return new Response(JSON.stringify({access_token:"mock"}),{status:200})
 }}))
 t.after(()=>mf.dispose())
 const db=await mf.getD1Database("DB")
 for(const file of (await readdir("cloud/migrations")).filter(f=>f.endsWith(".sql")).sort()){
 const sql=await readFile("cloud/migrations/"+file,"utf8")
 for(const query of sql.replace(/^--.*$/gm,"").split(";"))if(query.trim())await db.prepare(query).run()
 }
 const call=async (role,token,op,fields={},status=200)=>{
 const response=await mf.dispatchFetch("https://example.test"+(role==="admin"?"/admin/placements":"/api/pilot"),{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({role,op,...fields})})
 const data=await response.json()
 await response.waitUntil?.()
 assert.equal(response.status,status,op+" "+(data.error||""))
 return data
 }
 const admin=(await call("admin",bindings.MW_ADMIN_KEY,"unlock")).token
 const driver=(await call("driver","","signup",{name:"Test Applicant",phone:"09171111112",password,v:0})).token
 const a=await call("admin",admin,"alertRegister",{subscription:{endpoint:"https://fcm.googleapis.com/fcm/send/local",keys:{p256dh:await pub(browser),auth:randomBytes(16).toString("base64url")}}})
 const d=await call("driver",driver,"alertRegister",{channel:"android",subscription:random()})
 await call("driver",driver,"submitCheck",{step:4,revision:1,application,attest:true})
 const job=async kind=>{for(let i=0;i<50;i++){
 const row=await db.prepare("SELECT j.* FROM alert_jobs j JOIN alerts a ON a.event=j.event WHERE a.kind=?").bind(kind).first()
 if(row?.state==="accepted")return row
 if(row?.attempts&&row.due<Date.now()+10000)assert.fail(JSON.stringify({state:row.state,status:row.status,kind}))
 await new Promise(r=>setTimeout(r,50))
 }assert.fail("delivery timed out "+kind)}
 const {ticket}=await job("application")
 assert.equal(requests.length,1)
 assert.match(requests[0].headers.get("authorization"),/^vapid t=/)
 assert.equal(requests[0].body.length,4096)
 const resolve=(ticket,secret,status)=>call("driver","","resolveTicket",{ticket,secret},status)
 await resolve(ticket,d.secret,410)
 const alert=await resolve(ticket,a.secret)
 assert.equal(alert.role,"admin")
 await resolve(ticket,a.secret,410)
 await call("admin",admin,"verify",{id:alert.target,revision:2})
 const decision=await job("decision")
 assert.equal(requests.length,3)
 const {message}=JSON.parse(requests[2].body)
 assert.deepEqual(message.data,{ticket:decision.ticket})
 assert.equal(message.android.priority,"high")
 await t.test("parked driver receives an actionable offer via both providers after GPS and check-ins stop",async()=>{
  const row=(await call("admin",admin,"list")).drivers.find(r=>r.id===alert.target)
  await call("admin",admin,"credit",{id:row.id,rev:row.rev,amount:100,balance:row.balance})
  const passenger=(await call("passenger","","signup",{name:"Passenger Test",phone:"09171111113",password})).token
  const web=await call("driver",driver,"alertRegister",{subscription:{endpoint:"https://fcm.googleapis.com/fcm/send/second",keys:{p256dh:await pub(browser),auth:randomBytes(16).toString("base64url")}}})
  const go=()=>call("driver",driver,"online",{zone:0,matchingFix:{pos:[6.951,126.216],accuracy:12,time:Date.now()}})
  const idle=async()=>{const ago=Date.now()-300000
   await db.prepare("UPDATE accounts SET profile=json_set(profile,'$.seen',?,'$.matchingAt',?,'$.matchingWrittenAt',?) WHERE id=?").bind(ago,ago,ago,row.id).run()}
  await go()
  await idle()
  await call("driver",driver,"park",{},409)
  await go()
  const parked=await call("driver",driver,"park")
  assert.ok(parked.availableUntil>Date.now() && parked.availableUntil<=Date.now()+3600000)
  await idle()
  const ride=(await call("passenger",passenger,"request",route)).trip
  await job("offer")
  const jobs=(await db.prepare("SELECT j.ticket,j.state,d.channel FROM alert_jobs j JOIN alerts a ON j.event=a.event JOIN alert_devices d ON j.device=d.device WHERE a.target=? AND a.kind='offer'").bind(ride.id).all()).results
  assert.deepEqual(jobs.map(j=>j.channel).sort(),["android","web"])
  for(const j of jobs){
   assert.equal(j.state,"accepted")
   const secret=j.channel==="web"?web.secret:d.secret
   await resolve(j.ticket,a.secret,410)
   const offer=await resolve(j.ticket,secret)
   assert.equal(offer.target,ride.id)
   assert.match(offer.body,/Mati Baywalk.*Mati Public Market.*₱100/)
   await resolve(j.ticket,secret,410)
  }
  await call("driver",driver,"accept",{id:ride.id,matchingFix:{pos:[6.951,126.216],accuracy:12,time:Date.now()}})
  const profile=JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(row.id).first()).profile)
  assert.equal(profile.availableUntil,undefined)
 })
 await call("driver",driver,"logout")
 await resolve(decision.ticket,d.secret,410)
})
