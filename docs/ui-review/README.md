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

Open the local development preview at [TrackVelio](http://127.0.0.1:5173/) or go straight to [Connect camera](http://127.0.0.1:5173/?connect=1). Use demo code **482731**.
