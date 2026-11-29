# TrackVelio screen comparison

The browser captures use the existing demo data. The landing page is shown at 1280 px and 390 px. The controller flow is shown at 390 px.

| Screen | Before | After |
| --- | --- | --- |
| Website on desktop | [Before](before/01-landing-desktop.png) | [After](after/01-landing-desktop.png) |
| Website on mobile | [Before](before/02-landing-mobile.png) | [After](after/02-landing-mobile.png) |
| Manual code entry | [Before](before/03-pairing-code.png) | [After](after/03-pairing-code.png) |
| Browser QR pairing | [Before](before/04-pairing-qr.png) | [After](after/04-pairing-qr.png) |
| Teacher dashboard and race setup | [Before](before/05-dashboard-ready.png) | [After](after/05-dashboard-ready.png) |
| Live lap race | [Before](before/06-dashboard-live.png) | [After](after/06-dashboard-live.png) |
| Finish results and snapshots | [Before](before/07-results.png) | [After](after/07-results.png) |
| Full evidence and chest number correction | [Before](before/08-evidence.png) | [After](after/08-evidence.png) |
| Race history | [Before](before/09-history.png) | [After](after/09-history.png) |

## Browser verification

Checked Chromium at 320, 360, 390, 430, 768, 1024, 1280 and 1440 px. Exercised code focus, complete paste with a leading zero, incomplete and invalid codes, confirmation and dismissal, QR pairing, calibration, sprint and lap setups, race start and finish, full evidence and corrections, history, empty results, and disconnect and reconnect. The release preview displayed the unavailable state.

Open the local development preview at [TrackVelio](http://127.0.0.1:5173/) or open the [simulated pairing shown in the captures](http://127.0.0.1:5173/?connect=1&demo=1). Use demo code **482731** for the simulation.

## Android screen comparison

Captured on an Android 36 emulator at 360 dp wide. The original app opened saved snapshots from History. The updated app opens them directly when the teacher ends the race.

| Screen | Before | After |
| --- | --- | --- |
| Role selection | [Before](android/before/01-roles.png) | [After](android/after/01-roles.png) |
| Camera session | [Before](android/before/02-camera-session.png) | [After](android/after/02-camera-session.png) |
| Finish-line calibration | [Before](android/before/03-calibration.png) | [After](android/after/03-calibration.png) |
| Manual code entry | [Before](android/before/06-controller-code.png) | [After](android/after/06-controller-code.png) |
| Controller QR scanner | [Before](android/before/07-controller-scanner.png) | [After](android/after/07-controller-scanner.png) |
| Dashboard ready to start | [Before](android/before/08-dashboard-ready.png) | [After](android/after/08-dashboard-ready.png) |
| Live lap race | [Before](android/before/09-dashboard-live.png) | [After](android/after/09-dashboard-live.png) |
| Finish results and snapshots | [Before](android/before/10-finish-results.png) | [After](android/after/10-finish-results.png) |
| Full evidence | [Before](android/before/11-full-evidence.png) | [After](android/after/11-full-evidence.png) |
| Race history | [Before](android/before/12-history.png) | [After](android/after/12-history.png) |

See the updated [camera standby](android/after/04-camera-standby.png), [active monitoring](android/after/05-camera-monitoring.png), [device settings](android/after/13-device-settings.png), and [disconnected](android/after/14-disconnected.png) screens.

Android debug and release builds passed, and lint reported zero errors. On the emulator, the preview copied the web link, opened the share chooser, ran through calibration, opened the numeric keyboard automatically, rejected an invalid code, completed a lap race, saved an evidence correction, and kept the race in history after a QR reconnect.
