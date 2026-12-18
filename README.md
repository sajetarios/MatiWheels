# MatiWheels · Passenger and Driver 0.13

Build both APKs with bash build.sh and the configured Android SDK and signing key. The Driver source is in driver/Main.java. The Passenger source is in Main.java.

After pilot approval, go offline in Driver and choose Add vehicle photo. Use an exterior photo you can share, with plates covered, no faces, addresses or documents. Review the image and confirm. Go online near the test pickup. In Passenger, sign in and select the matching vehicle type and View details. The eligible driver preview is informational. Matching continues until a driver accepts. After acceptance the actual assigned vehicle and driver replace the preview. Vehicle details come from pilot applications and photos are supplied by drivers. No independent photo validation is performed.

## Get started

Use separate Passenger and Driver apps or the corresponding Safari links below. Register with a display name, your own Philippine mobile number and a unique test password of 15–128 characters. The number is a login identifier. Ownership is not verified by SMS. There is no automated password reset. Save your password securely. You can register both roles separately with the same number.

- Passenger https://matiwheels-test-drive.ariel-sajeta-2363.chatgpt.site/passenger/
- Driver https://matiwheels-test-drive.ariel-sajeta-2363.chatgpt.site/driver/
- Super Admin: obtain the private dashboard URL from the project owner.

Returning testers with a pilot code should open Account help and choose Link existing profile before creating a new account. Enter the old pilot code once along with your new sign-in details. The existing name, vehicle, approval status, wallet, and ride history stay on that profile. The old code stops working. Existing profiles cannot be merged with a separate new account.

## Sample verification

Install v0.9 before testing, including for drivers with an existing account. Sign in and start the application. Enter fictional details manually or use Fill with sample data and edit the fields. Save a draft to resume later. Review the driver, vehicle and supporting references before submitting. Use fictional information only. The pilot has no document upload field. Never submit real IDs or photos. Sample references appear only to the driver and the private owner dashboard.

Under Drivers, open Review and check the driver and vehicle samples, including the permit for a pedicab. Approve, request corrections or reject. The driver can resubmit after a correction or rejection. Applications expire after 90 days or earlier if a supporting credential expires. Existing drivers without a sample set must also complete this step. A driver may finish an assigned ride after expiration and must renew before receiving a new one. To change vehicles, go offline and choose Change vehicle. The change requires fresh approval.

Passengers see a sample vehicle description and plate or body number after acceptance. This simulation does not establish a driver's actual identity or legal eligibility to operate. Use test rides only.

## Test with two devices

Register a passenger and apply as a pedicab driver on the second device. Complete the application with fictional pedicab details and submit it. Open the private dashboard as owner, select Drivers and refresh. Confirm identity separately before approving the application. The driver app checks for approval automatically. Choose Mati Baywalk and go online. Keep the driver screen visible. Use only sample locations and aliases. Passengers can self-register. Never share sensitive locations with strangers.

Request a pedicab from Mati Baywalk to Mati Public Market. On the other phone accept, arrive, start and finish. The passenger marks the sample payment sent. The assigned driver confirms receipt. Check both histories. No money is taken. Choose offline and sign out when finished.

With one iPhone use separate Safari regular and private tabs. Return to the driver tab within 90 seconds. Use two devices for live GPS. Switching away from the Safari driver screen stops sharing. The shared demonstration at the root URL still uses rooms and is independent.

## Limits

The pilot uses a 5 km straight-line radius and the vehicle class. A 45-second offer rotation and a ten-minute unaccepted request timeout keep the queue moving. Positions are selected at online time. Driver availability lapses after 90 seconds without a heartbeat. Pins for custom pickups become visible to the driver after acceptance. The server clears exact pickup coordinates at cancellation or completion. This pilot does not verify identities, licenses, fares, road access or insurance. Use only for controlled tests.

## Build Android

Install Java 21, zip, Android platform 35 in $SDK/android-35, Android build tools 35.0.1 in $SDK/android-15, ECJ 3.39.0 at $SDK/ecj.jar. Run bash build.sh on Linux. It creates a temporary test signing key. Keep a separate protected signing identity for any release. Packages use ph.matiwheels.pilot and can update the signed 0.8 test apps. The Android session is kept in memory and expires after 24 hours. Sign in again after restarting the app.

Map data © OpenStreetMap contributors https://www.openstreetmap.org/copyright . Tile requests disclose the viewed area. Leaflet 1.9.4 license included. Network access and a current Android System WebView are required.

## Live GPS test
After acceptance, choose Share live GPS on the driver screen. Only the driver starts sharing. Precise location and notifications are required by the Android pilot. On Android the location service can continue with the screen locked. Use Stop sharing in the app or its notification. Safari drivers must keep the tab visible and the display awake. Hiding the tab stops sharing. Tap Share live GPS again to restart.

The passenger uses Find vehicle to center on the last available GPS fix. The marker interpolates between received readings. It never predicts future movement. The original dashed direction line remains a guide between pickup and destination. New readings are attempted roughly every 8 seconds when available and clients poll every 5 seconds. The marker expires after about 30 seconds without good readings. Location must be within the Mati test bounds and reported accuracy must be 100 m or better.

Use only a consenting tester at a non-sensitive location. The active ride stores the latest driver fix. It is cleared on a successful stop, cancellation or transition to payment. Stale readings are hidden even if a device disconnects before it can send stop. Offline interruptions may delay server cleanup. Declining sharing does not block regular bookings. Changing location for matching before acceptance is independent of live tracking.

## 0.6 test payments
Use v0.9 on both Android devices, or use /passenger/ and /driver/ in Safari. Reload older screens before testing. A driver on v0.5 or earlier needs the new app to confirm receipt.

Choose Cash, GCash QR or Maya QR before requesting. At Payment, compare the amount and eight-character ride reference with your partner. These QR codes encode plain sample text only. Do not send funds or exchange cash. Mark the test payment sent as passenger. The assigned driver must tap Confirm test receipt before settlement. If the driver is unavailable, sign back into that driver account to finish the ride.

The rate starts at 10%. Super Admin can choose a whole percentage from 0 to 100 under Settings. The service captures the rate when the request is created. The driver starts with ₱500 in simulated credits. Super Admin can add test credits from Drivers. A driver can only receive offers covered by their test credit. The wallet deducts fare times the booked rate once when the job settles. Jobs created before the wallet release do not deduct credits. The Wallet balance includes all top-ups and eligible debits. The driver earnings summary covers the last 10 history entries. The dashboard shows the latest 200 jobs and 50 top-ups. There are no real transfers, payment provider integrations or withdrawals.
