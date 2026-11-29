# Backend verification and camera integration readiness

This review covers the local single-process setup with one teacher, multiple paired cameras, and simulated race observations. It traces the browser and Android entry points through device authentication, race commands, evidence storage, scoring, history, and reconnect. The Android preview, web application, and Django backend build and run separately.

## Findings and fixes

| Finding | Fix |
| --- | --- |
| A previously issued device token had no expiry or revocation path. | Device tokens now expire. The teacher can revoke a device and close its live sockets while retaining race data. Write services recheck membership inside the SQLite transaction. |
| Local WebSocket origin checks allowed any port on an approved host. | Channels now checks the exact frontend origins. The backend uses bearer headers and Vite's same-origin proxy. |
| A client-supplied URL query could appear in an access log. | Daphne removes query strings and redacts bearer-shaped path segments. |
| The short heartbeat configuration could skip the unstable state. | Authentication starts the monitor immediately. The backend records the last successful contact and persists unverified monitoring intervals. |
| A camera that missed a command could return after the deadline without a durable recovery record. | Cameras reconcile the authoritative race state using the original command ID. The recovery record preserves the original acknowledgment outcome. |
| Evidence could be lost on refresh and a failed image upload could force metadata to be sent again manually. | IndexedDB and Android SQLite store evidence before upload. Metadata and photos receive independent receipts and keep failed data for retry. |
| A replay captured near or outside a race boundary could be mistaken for scoring evidence. | The backend records offline timing uncertainty for review and excludes out-of-window observations from standings. |
| Simulated payload construction was tied to a React control. | The simulator uses a reusable detection adapter that emits the same request structure as future camera detectors. |

The live dashboard reads standings from SQLite. The standalone demo and debug camera simulator remain explicitly labeled. Fixture images are illustrative.

## Executed checks

| Check | Result |
| --- | --- |
| Phase 1–6 baseline before recovery changes | 42 Django tests passed. A teacher and two cameras completed the existing 100 m sprint and 1600 m lap flows. |
| Final Django suite | 48 tests passed. Coverage includes credential expiry and revocation, strict origins, heartbeat health, pairing expiry and rate limits, concurrent writes, evidence validation, standings, and private photos. |
| Browser unit tests and production build | Five Node tests passed. The production JavaScript excludes camera simulation and retry controls. |
| Browser integration | Three separate Chrome processes completed both races. The run covered a camera offline before Start, a camera offline mid-race, a lost Start and End, a dropped crossing receipt, a failed snapshot upload, queue recovery after reload, teacher reconnection, a Django restart, late evidence, duplicate submissions, credential denial, and History. |
| Existing browser flows | QR pairing, directed and broadcast messages, heartbeat, and independent reconnect passed. The standalone demo passed its race controls, snapshot review, narrow layouts, and history checks. |
| SQLite migrations | Current schema migrations applied. The baseline sprint, lap standings, audited correction, and original photos remained available after migration. |
| Android debug build | The checked-in Gradle wrapper built the APK against Android SDK 36. |
| Android emulator | The debug camera retained its pairing, one offline simulated crossing, and its photo through a force-stop. Foreground HTTP synchronization uploaded one observation and the original photo bytes when Django returned. |

The [browser integration script](../apps/web/tests/integration.cjs) uses an isolated database and media directory so its restart and expiry tests stay scoped to synthetic data. [Playwright WebSocket routing](https://playwright.dev/docs/api/class-websocketroute)

## Remaining limits

SQLite serializes writers, and Channels fan-out is confined to one Daphne process. Browser queue recovery after refresh requires the application shell and retained site data. Authorized device tokens expire and may require re-pairing after expiry or deliberate revocation. Evidence held under a revoked token remains local. [Django SQLite notes](https://docs.djangoproject.com/en/5.2/ref/databases/#sqlite-notes)

The Android debug camera uses private SQLite and foreground HTTP polling. The native live command transport and background delivery are separate integration steps. Real camera integration needs finish-plane calibration, stable track and passage identifiers, accurate local capture timestamps, uncertainty estimation, and real-device measurement. [Detector contract](detection-interface.md) [Android SQLiteOpenHelper](https://developer.android.com/reference/android/database/sqlite/SQLiteOpenHelper) [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
