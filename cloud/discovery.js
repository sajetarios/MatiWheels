// Only reviews submitted for completed rides enter this server-owned timeline.
// Lifetime counters cannot prove when a driver earned or maintained a rating.
const DAY = 86400000;
const PERIOD = 30 * DAY;
const LIMIT = 2048;

export const discoveryPolicy = Object.freeze({
  periodDays: 30,
  minimumRating: 4.8,
  minimumRatings: 10,
  consistency: "rolling-average-maintained",
  maxVisibleSponsored: 1,
  maxActivePerVehicle: 5,
  rotationPeriodSeconds: 300,
  matchingDistanceBandMeters: 250,
  sponsorshipDurationHours: 24,
  sponsorshipTestCreditCost: 25,
  testCreditsOnly: true,
});

// Advertising and rating scores deliberately do not participate in matching.
// A driver who has waited longer for an offer takes the next turn within the
// same 250-metre pickup-distance band. New drivers start without an offer.
export function organicChoices(choices) {
  const band = ({ km }) => Math.floor(km * 1000 / discoveryPolicy.matchingDistanceBandMeters);
  const offered = ({ d }) => Number.isSafeInteger(d.lastOfferedAt) && d.lastOfferedAt > 0 ? d.lastOfferedAt : 0;
  return choices.slice().sort((a, b) =>
    band(a) - band(b) || offered(a) - offered(b) || a.km - b.km || a.card.ref.localeCompare(b.card.ref));
}

// A shared slot rotates independently of the ordinary list. A passenger's
// slot remains stable during each five-minute window, including refreshes.
// For an unchanged eligible pool, each sponsor receives one turn per cycle;
// this is an opportunity to display, not a promise of views or bookings.
export function sponsoredSelection(cards, passengerId, now = Date.now()) {
  const eligible = cards.filter((card) => card.sponsored === true && card.ref)
    .slice().sort((a, b) => a.ref.localeCompare(b.ref));
  if (!eligible.length) return [];
  let offset = 2166136261;
  for (const character of String(passengerId))
    offset = Math.imul(offset ^ character.charCodeAt(0), 16777619) >>> 0;
  const window = Math.floor(now / (discoveryPolicy.rotationPeriodSeconds * 1000));
  return [eligible[(window + offset) % eligible.length]];
}

const validEvent = (event) =>
  Array.isArray(event) &&
  event.length === 2 &&
  Number.isSafeInteger(event[0]) &&
  event[0] > 0 &&
  Number.isInteger(event[1]) &&
  event[1] >= 1 &&
  event[1] <= 5;

export function recordCompletedRating(driver, stars, at = Date.now()) {
  if (!validEvent([at, stars])) throw Error("Invalid completed ride rating");
  const previous = driver.ratingTimeline;
  const sound =
    previous == null ||
    (Array.isArray(previous) &&
      previous.every((event) => validEvent(event) && event[0] <= at));
  const events = (sound ? previous || [] : [])
    .filter(([time]) => time > at - 2 * PERIOD && time <= at)
    .concat([[at, stars]])
    .sort((a, b) => a[0] - b[0]);
  // A damaged or truncated timeline must never award a consistency badge.
  let incompleteUntil = sound
    ? driver.ratingHistoryIncompleteUntil || 0
    : at + PERIOD;
  if (events.length > LIMIT)
    incompleteUntil = Math.max(
      incompleteUntil,
      events[events.length - LIMIT - 1][0] + 2 * PERIOD,
    );
  driver.ratingTimeline = events.slice(-LIMIT);
  if (incompleteUntil > at)
    driver.ratingHistoryIncompleteUntil = incompleteUntil;
  else delete driver.ratingHistoryIncompleteUntil;
}

export function monthlyPerformance(driver, now = Date.now()) {
  const history = driver.ratingTimeline;
  const sound =
    Array.isArray(history) &&
    history.length <= LIMIT &&
    history.every((event) => validEvent(event) && event[0] <= now);
  const cutoff = now - PERIOD;
  // Each rolling 30-day window uses (start, end]. At the start of the
  // qualification period, only reviews from the preceding 30 days count.
  const events = sound
    ? history.filter(([at]) => at > now - 2 * PERIOD && at <= now)
    : [];
  const changes = [];
  let count = 0,
    total = 0;
  for (const [at, stars] of events) {
    if (at <= cutoff) {
      count++;
      total += stars;
    } else changes.push([at, 1, stars]);
    if (at + PERIOD > cutoff && at + PERIOD <= now)
      changes.push([at + PERIOD, -1, -stars]);
  }
  // Integer arithmetic avoids rounding a 4.799 rating up into eligibility.
  const high = () =>
    count >= discoveryPolicy.minimumRatings && total * 10 >= count * 48;
  let consistent =
    sound && high() && !(driver.ratingHistoryIncompleteUntil > now);
  changes.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < changes.length;) {
    const at = changes[i][0];
    do {
      count += changes[i][1];
      total += changes[i][2];
      i++;
    } while (i < changes.length && changes[i][0] === at);
    if (!high()) consistent = false;
  }
  return {
    monthlyTopRated: !!consistent,
    monthlyRating: count ? Math.round((total * 100) / count) / 100 : 0,
    monthlyVotes: count,
    monthlySince: consistent ? cutoff : null,
    monthlyStatus: consistent
      ? "qualified"
      : !sound ||
          count < discoveryPolicy.minimumRatings ||
          high() ||
          driver.ratingHistoryIncompleteUntil > now
        ? "building-history"
        : "below-threshold",
  };
}
