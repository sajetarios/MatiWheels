# Source scope

This repository is the central source for the native Android pilot and recovered iOS web clients. Android started from the reviewed v0.13 import at 239f2d7.

- Main.java, driver/Main.java, RideActions.java, LiveService.java, res, art and assets build the two Android packages.
- web contains the Passenger and Driver client code, icons and manifests recovered from the public pilot pages. Both rely on the original authenticated service. No production changes are implied by a GitHub merge.
- cloud contains the independent Pages Worker, D1 migrations and operations portal described in [CLOUD.md](CLOUD.md). build-central.sh keeps the pilot application IDs and selects the shared HTTPS origin.
- pilot contains an isolated reference service and Super Admin placement controls for local testing. It runs on loopback and has no connection to hosted accounts or real payment systems.
- tests contains functional browser checks, service tests, a Java helper test and an optional local-only Android build script.

The original hosted backend, private Super Admin implementation, database schema, migrations and infrastructure configuration remain unverified and unavailable here. Do not substitute the reference service for those systems. Keep private addresses, credentials, real user records, identity documents, wallet exports, databases and signing keys outside this public repository. Use only free infrastructure unless the owner changes that instruction.
