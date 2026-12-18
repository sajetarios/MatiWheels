# Pilot integration notes

The supplied Android code targets the existing MatiWheels pilot. The role pages served on 18 December 2026 exposed the following client operations. They establish the client contract, not the private service implementation. Use a test account to confirm the exact responses in the target environment.

## Roles and boundaries

Keep the original HTTPS endpoint for Android and same-origin `/api/pilot` for web. Driver image upload uses `/api/pilot/photo`. Requests use a role, operation and authenticated bearer session. Resolve the actual account and permissions on the server. Do not expose owner access keys to either app.

| Operation | Input beyond authenticated role | Expected behavior |
| --- | --- | --- |
| preview | a, b, v, n, optional pin, target, known | Return available and choices. The main candidate can include a JPEG, tag, opaque ref, driver, model, year, seats, color, badge, rating, votes, far and previous. Do not return driver coordinates or private application files. |
| request | same route, method and optional target | Bind a direct request to the previewed ref and recheck eligibility. Reject an unavailable target without assigning another driver. Omit target for explicit ordinary matching. |
| previous | none | Return only this passenger's past drivers. Include display name, vehicle, status, ref, preference flag and opaque preference link. |
| prefer | id set to link, on boolean | Save or remove preference only for this passenger. |
| reviewRide | settled ride id and stars | One integer from 1 to 5, once per completed trip by its passenger. |
| promote / withdrawAd | amount 25 for promote | Require a driver account. Pending placement has no visibility benefit. |
| proposePickup | active ride id, amount | Assigned driver only, direct eligible request over 5 km, ₱1–₱100. Keep fare at base and state at Requested. |
| approvePickup | same id and exact amount | Requesting passenger only. Check current outstanding offer, stage, expiry and amount in the same transaction as acceptance. Add the charge once. |
| cancel / skip | id and stage | Invalidate the offer. Never charge for a declined or expired proposal. |

For a pending fee the response includes direct, extra, fare and s=1. The driver can propose only when canQuote is true. Following approval, fare includes extra and s=2. Never add extra again in history, payment, commission or earnings. Direct ride actions use the standard state response. Preference, review and promotion writes trigger a fresh read.

The private service should keep the opaque ref stable across targeted preview and request. A missing or changed ref blocks named booking. Display the plate or body number only after acceptance. Do not transmit the exact pickup pin to an unassigned driver.

## Sponsorship controls

The local pilot implements a working review queue in pilot/admin.html. Its companion handler in pilot/service.py is for isolated use. The existing private dashboard was not accessible. Do not replace that dashboard or its sign-in system with a local test service.

The local queue calls POST /admin/placements using the transient local key. For a hosted integration, put the queue behind the existing owner authentication, supply its authenticated server adapter and leave the local test sign-in and data out. The list operation returns drivers with id, name, online, balance in centavos and an optional ad containing id, state and ends in epoch milliseconds. Each decision carries a driver id and the exact placement id.

- Approve a pending request once after checking driver eligibility, outstanding trip commitments and available test credit. Record the debit and start/end timestamps atomically.
- Reject or withdraw a pending request without charging. Revoke active visibility without a second debit. Ignore expired placements and stale decision IDs.
- Keep availability, passenger capacity, matching radius and balance checks ahead of ranking. Sponsorship must never enlarge eligibility or imply stronger reviews.
- In the supplied example, approved paid placement takes priority. Unpaid top-rated status uses an average of at least 4.8 over at least three ratings. This is a sample threshold. The clients honor server badges and use this rule when no badge is provided. Sponsored always takes precedence over a rating badge. The service controls actual order.
- The browser and Android clients show the selected exterior only. Uploaded content is driver-supplied. It does not prove the vehicle's identity.

## Pre-release checks with hosted test accounts

1. Verify uploaded photo, photo removal and a driver going offline during the preview. Check direct requests do not reassign. Try both a landmark and a custom pin.
2. Verify both owner approval and rejection, credit reconciliation, visible Sponsored wording and expiration. Confirm no other role can approve.
3. Complete a ride, rate it and save the driver. Move the driver beyond the normal pickup radius. Test base acceptance, decline, approval, retries after connection loss and payment totals.
4. Confirm Android foreground trip sharing and stop notification on a consented device. Test both Safari home-screen installs, location permissions, the map, and resumption after the page was hidden. Keep real money and sensitive data out of the pilot.
