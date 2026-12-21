# MatiWheels iOS source preview

This is an unsigned development target for the same driver and passenger portal. Do not distribute until the native checks below pass. The driver service updates pre-booking location for an authenticated, online shift only. Matched-trip navigation still uses the portal's foreground sharing controls. A force quit ends native tracking. A previous stationary location may remain eligible until the server deadline.

## Build on a Mac

1. Review the associated worker change before enabling iOS registration. The existing native FCM transport uses the historical database channel name android for both native platforms. Firebase routes iOS notifications through APNs. Lock-screen content is generic. Offer details and actions are read through the signed-in inbox.
2. Set the registered bundle identifier and signing team in Xcode. Enable Push Notifications and Background Modes for location and remote notifications. Use a development profile for testing and a distribution profile for TestFlight.
3. Add the Apple app to the existing MatiWheels Firebase project and place its matching GoogleService-Info.plist in this directory. Upload the APNs authentication key to Firebase only. No private signing material belongs in Git.
4. Run xcodegen generate from this directory and open MatiWheels.xcodeproj. Resolve the FirebaseMessaging package and build on a real iPhone. Supply release icons and complete privacy disclosures before distribution.

## Required device checks

Use two test accounts. Enable phone notifications once and allow precise location while using the app. Confirm the location indicator appears when an online driver switches apps. Verify notification tap opens the correct account inbox. Check motion, temporary disconnection, token rotation, revoked permissions, logout, offline, account switch, and an incoming ride. Confirm stale positions cannot accept rides without GPS. At 59 minutes a reachable stationary driver should still match. At 60 minutes the server must stop matching without a new foreground session. Verify no position is shared with a passenger before acceptance.

The web client and push service require the automatic-driver-hour update. The source has not been compiled with Xcode or tested on an iPhone.
