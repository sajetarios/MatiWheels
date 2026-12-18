# MatiWheels 0.21 — fair matching and advertising

Shared release metadata: `release.json`, version **0.21**, Android version code **21**.

## Matching and passenger choice

The server uses the same ordinary selection policy for previews, automatic requests, and reassignment after a skipped or expired offer. Advertising status, advertising spend, lifetime star averages, and monthly badges do not affect this order.

Eligible drivers are grouped into 250-metre pickup-distance bands. Within a band, the driver least recently offered a ride receives the next opportunity, followed by distance and a stable reference tie-break. A new driver starts without an offer timestamp. The timestamp is saved atomically with assignment; turning an advertisement on or off does not reset it. Distance is the pilot's existing coordinate-based matching distance, not a promise of road ETA. Existing vehicle, seat, location, approval, availability, commission-credit, and privacy checks remain in force.

An explicit passenger choice still selects that driver if eligible. Previous and preferred drivers remain available. A passenger opening an advertisement can still request any eligible nearby driver without silently targeting the advertiser.

## Earned recognition

The badge requires a rolling average of at least **4.8**, backed by at least **10 ratings attached to completed rides**, maintained continuously for **30 consecutive days**. The ten-rating minimum applies throughout the maintained rolling period. Gathering the required evidence can therefore take longer than 30 days for a new driver. Drivers do not need to work every calendar day.

The server evaluates its dated rating history, never reconstructing a streak from lifetime totals or undated legacy reviews. An incomplete or truncated history cannot award the badge. Qualified drivers are presented by recent rating and review count, independently of sponsorship. A sponsor may earn this badge through service, but advertising never awards, replaces, or removes it.

## Separate advertising space

Primary ordinary suggestions and previous/preferred choices appear before discovery. Earned recognition precedes **one Sponsored · Ad card**. Both the web and native interfaces limit the explicit server-selected advertising array to one card, including when an older response contains more. An empty advertising array remains empty.

The slot rotates among currently eligible active sponsors. A passenger sees a stable selection within a five-minute time window. With an unchanged eligible pool, every sponsor receives a turn over a complete cycle. This is rotation of display opportunities, not measured equal impressions or guaranteed bookings. Only drivers suitable for the current pickup and vehicle request can be selected for the slot. Advertising attribution follows a paid-card entry into its details; ordinary appearances by the same driver stay organic.

## Capacity, queue, and test credits

New activations are limited to **five active campaigns per vehicle type across Mati City**. Pending requests are ordered by server submission time, with a stable account tie-break. Admin activation must review the oldest currently eligible request first: approved and unexpired account, enabled, enough test credit, and no active ride. A temporarily ineligible request keeps its timestamp and regains its position when eligible.

Pending requests are **not charged**. Activation requires capacity and admin approval, deducts **₱25 in test credits**, and begins **24 hours** of shared advertising. Capacity, queue order, account revision, charge, and activation are guarded in the same atomic database transaction. Concurrent approvals cannot create an extra slot or duplicate a charge.

Active campaigns retain their reserved place while a driver is busy or offline; those drivers receive no ad exposure until they are eligible. Expiry releases capacity. Previously active campaigns above the new cap are preserved, and new activations wait until capacity becomes available. Revocation keeps the pilot's existing no-refund rule.

An active, unexpired campaign cannot be transferred to a different vehicle category through an application update. Same-category vehicle/document updates remain allowed. A pending category change stays uncharged and joins the new category at the new server submission time. An expired campaign does not occupy a slot in the new category.

Driver Wallet and admin controls show capacity and queue information. Admin approval fails closed if capacity or first-in-queue eligibility is missing. All amounts remain pilot credits; this release adds no real-money collection or withdrawal.

## Validation and deployment

Local validation passed 25 backend/navigation tests, the full Chromium centralized ride flow, targeted passenger discovery checks, and Wallet/admin layout checks. Coverage includes paid-flag independence, new-driver turns, explicit choices, many-sponsor isolation, full-month evidence, racing approvals, no-charge waiting requests, category-transfer protection, messaging, location privacy, and settlement reconciliation. The dependency audit reported no vulnerabilities.

The existing hosted release gate additionally runs Chromium and WebKit discovery/navigation, both centralized browser flows, synthetic database restore, and Android-to-WebKit ride exchanges. Production publication remains gated on those checks. No database schema migration, infrastructure upgrade, or paid service is required.

Native source and release metadata are updated. A signed APK for an in-place update still requires the existing signing keystore; this source release does not claim that a new signed APK has been distributed.
