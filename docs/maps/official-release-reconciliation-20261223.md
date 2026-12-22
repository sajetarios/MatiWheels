# Official release reconciliation — 23 December 2026

## Why this follow-up is needed

A fresh public release declaration reported version 0.60/code60 at `bab8a4db30e3a37660ae0c9f01b79278684e0ed2`. GitHub identifies that revision as the current synthetic merge of [PR112](https://github.com/sajetarios/MatiWheels/pull/112), with head `16626cbfc00c3b36b2eae70f1cf2e4616280a63d` and central base `2462fbe846fbf15759fba44007f66d89839ed188`. The PR remains open; a direct deployment does not imply a merged branch. This separate release was observed, not deployed by the mapping work.

The mapping checkpoint `fcb1963821b791a2acaf709975f759dffffdea0d` lacked part of that live login/notification behavior. It also rejected an entire path-enabled fare request when the initially favored provider candidate had malformed geometry, even if another valid alternative existed. Replacing production with that checkpoint without reconciliation could therefore regress existing behavior.

## What is preserved and corrected

The live admin HTML, admin client, owner-login client and admin UI regression are preserved with exact production blob comparison. The worker receives only the two relevant authentication-transport/notification changes: permit authenticated `safetyCount` through the existing dedicated session transport and avoid a new trusted-device email for a routine recognition-marker renewal. Existing map, GPS, route-policy, provider-budget and cache changes remain intact. The already identical alert client is not replayed.

The dedicated session transport still requires the existing exact origin, validated Access identity/audience, pinned owner/bootstrap, session selector, host-only cookie and unexpired application session. `safetyCount` does not renew a session. Passkey, recovery, owner authorization, database-isolation and build trust boundaries are unchanged. Temporary count failures retain a visibly stale count rather than treating an ordinary service failure as a new sign-in requirement.

A functional compatibility test also reproduced one recognition-marker issue in the production helper: renewing a previously trusted marker with Keep me signed in disabled retained its existing marker form while generating the new value using the other form. The next recognition check then failed. Generation now uses the form actually selected for the renewed marker. All four preference transitions are tested. Recognition remains separate from authentication; the correction creates no login bypass or longer application session. Only an actual upgrade to trusted recognition queues the corresponding trust email; routine renewal does not.

For path-enabled fare requests, each potentially selectable candidate now receives the existing bounded geometry and endpoint checks before fare selection. Selection then returns the surviving candidate's own distance, duration, geometry, accessibility metadata and provider attribution. No connector is fabricated, no second provider request is made merely to replace the chosen path, and the summary cache remains bypassed. Closed/restricted candidates retain their prohibition evidence even if their geometry is malformed; they cannot become an apparently ordinary provider error and escape the existing no-fallback guard.

There are at most three candidates, and each retains the existing geometry limits. Validating all candidates can cost more CPU than validating only one. The actual Workers load gate must include three maximum-size candidates; no new CPU or latency claim is made from unit-test timing.

## Reproduction and verification

The initial 36 focused imported/new tests had 23 passes and 13 failures before application edits. A separate four-transition recognition test reproduced the production true-to-false renewal problem. The exact final 32-test booking suite was also run with only the unchanged checkpoint routing module substituted in memory: 22 passed and ten failed, including the malformed-first-route/valid-alternative scenario.

The original PR112 scenario used a service-boundary stub. The first real-module attempt correctly rejected those fixture endpoints before reaching routing. The final scenario uses the existing accepted synthetic booking endpoints and the actual boundary validation, retaining its 2,200-meter alternative-selection assertion. No service boundary or acceptance condition was weakened. These are synthetic coordinates and provider responses, not geographic or road-validation evidence.

The corrected combined focused group passed **118/118**. Independent admin review also passed five focused tests, eight intercepted transport/response probes and all four actual recognition transition probes. The source review confirmed exact production UI blob identity and unchanged protected boundary files. These groups overlap and must not be summed into a unique-test count.

The complete integrated local `npm test` gate then passed **536/536 primary and 2/2 hosted-admin tests**, with zero failures, skips, cancellations or todo; single-host isolation and composed shared-admin packaging also passed. Fresh exact-revision GitHub verification is Pending at this capture and is recorded separately on [PR107](https://github.com/sajetarios/MatiWheels/pull/107) and in the release receipt. A passing earlier checkpoint does not validate this follow-up. This source reconciliation neither deploys the application nor establishes physical-device, provider-permission or real-road acceptance.

## Release and rollback boundary

No database migration, account change, new tracking purpose, external notification, Access configuration, credential provisioning, APK signing or production upload is part of this reconciliation. Paid rides, payments, monetization and government access remain disabled.

Before any official promotion, recheck the live source and concurrent releases, use the fresh composed official artifact, and complete the existing provider/preview/resource/physical gates. Preserve the live admin behavior during code rollback and retain intervening D1 writes. A whole-database restore is a separate recovery procedure, not the default rollback for these source changes.
