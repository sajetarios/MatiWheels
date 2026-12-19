# Revenue & Monetization

This change targets feature/central-pilot. The production preparation script validates the additive 0004 migration. No row enables monetization during migration. Existing pilot credits and placements stay in the test wallet.

## Pilot and payments

Open Super Admin → Revenue → Rates & credits. Keep charges off during the pilot. Set the new-ride commission percentage and optional prepaid pass price. Zero disables new pass purchases. A pass waives commission for 30 days from purchase and never renews automatically. A ride keeps its mode and rate at booking. Reassignment checks the replacement driver's pass. Switching off closes new purchases and rewards. Already booked charges and already issued checkouts can still settle. Passes continue to expire in calendar time.

The web Driver Wallet uses PayMongo hosted checkout for service top-ups only. Passenger fare collection follows the existing flow. The new handler verifies a stored session against the merchant API before granting credit. It checks the channel, live flag, payment status, PHP amount, fee and payment ID. Never grant credit from a redirect or a screenshot.

Before activation, validate the merchant flow independently. This release uses mock provider responses in automated tests. Only enable on a verified production merchant account with GCash and Maya active. Use secret bindings PAYMONGO_SECRET_KEY and PAYMONGO_WEBHOOK_SECRET and register checkout_session.payment.paid on /api/v2/webhooks/payment. MW_PRODUCTION_MODE must be true. The switch checks configuration presence only. Confirm webhook delivery and settlement against the actual statement. Do not insert test credentials in production. If a callback is missed, verify the checkout in Ledger.

## Reporting

Reports use inclusive Manila calendar dates. Ledger exports contain integer centavos for the current page of up to 100 entries. Top-ups increase service balances and net cash, and only processor fees count as costs. Commissions debit service balances at paid completion. Subscription income posts at purchase. Enter ad receipts and expenses against unique references. Match net amounts to individual statement lines. Profit is a management estimate before tax using recorded costs. Refunds, chargebacks, tax, prepaid revenue deferrals and bank imports require independent accounting review. No withdrawals or payouts are implemented.

The first receipt activates a partner name in Passenger History. Pause it or let it expire to stop display. Use public business names only. Driver codes require a paid top-up. Promo codes grant service credits once per driver per code. A referral rewards both accounts once per referred driver across all referral codes. Paid placement never changes ride ranking.
