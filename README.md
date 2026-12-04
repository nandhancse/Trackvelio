# TrackVelio

*Intelligence in Motion.*

TrackVelio is a phone-based race officiating tool for schools and colleges. A mounted Android phone will detect and track runners at the finish line. A second phone can operate the race, follow chest numbers and laps, and review finish evidence. The same Android app provides both roles. An optional browser controller opens from the website.

The browser connects one teacher dashboard and multiple authorized cameras to the Django API. SQLite stores race commands, observations, standings, and correction history. Channels and Daphne deliver live updates, and camera browsers save evidence to IndexedDB while offline. Simulated detectors drive the current testing workflow. The sample runner images are illustrative.

## Website preview

From the workspace root in PowerShell:

```powershell
cd apps/web
npm.cmd ci
npm.cmd run dev
```

Run the [local Django API](backend/README.md#run-on-this-laptop) and open `http://127.0.0.1:5173`. Choose **Camera Mode** to generate a session code and QR, or **Teacher Dashboard** to open the pairing popup. The direct links are `?camera=1` and `?connect=1`. In the dashboard header, select the camera count to open Device settings and add another camera. [Three-browser setup](backend/README.md#test-three-browser-instances).

Use `?connect=1&demo=1` on the development server to review simulated pairing with **482731** or the simulated QR scan. In the race preview, **Start Race** stays on the dashboard. **End Race** opens the results and snapshots and saves them to **History**.

## Android preview

The [React Native Android app](apps/mobile/README.md) adds VisionCamera and local model diagnostics. See [development progress](DEVELOPMENT_PROGRESS.md) for the verified milestones and the remaining finish-line validation.

Open `apps/android` in Android Studio and run the `app` configuration on an Android 7.0+ phone with USB debugging enabled. A backend-connected build pairs **Camera Mode** with the browser **Teacher Dashboard**, opens a landscape CameraX preview, and follows live race commands. Debug builds can submit a simulated crossing with a JPEG from the camera. The standalone debug build retains the local pairing and calibration simulation. See the [Android setup and phone testing instructions](apps/android/README.md).

See the [frontend review](docs/frontend-design.md) and [screen comparisons](docs/ui-review/README.md).

## Local backend

In a second PowerShell window, run from the workspace root.

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000 --noreload
```

Django uses same-origin REST and WebSocket requests through Vite. Each device presents its own bearer token. Photos use authenticated multipart uploads and private storage. The [backend guide](backend/README.md) lists the API paths, WebSocket events, and configuration.

### Test on the same Wi-Fi

Set `TRACKVELIO_ALLOWED_HOSTS` to the laptop's Wi-Fi IPv4 address in the backend shell and restart Daphne. In the web shell, run `npm.cmd run dev -- --host <laptop-wifi-ip>`. On each device open `http://<laptop-wifi-ip>:5173/`. The connection uses plain HTTP and is intended for test data on a trusted network. If using a different port or scheme, set `TRACKVELIO_WS_ORIGINS` to the exact frontend origin. [Wi-Fi setup](backend/README.md#reach-the-api-from-a-phone-on-the-same-wi-fi)

### Automated tests

| Location | Command |
| --- | --- |
| `backend` | `.\.venv\Scripts\python.exe manage.py test --noinput` |
| `apps/web` | `npm.cmd test` |
| `apps/web` | `npm.cmd run test:integration` |
| `apps/web` | `npm.cmd run build` |

The browser integration test starts its own servers, SQLite database, and media directory. It uses local Chrome by default. Set `TRACKVELIO_TEST_BROWSER` to `msedge` for Edge or `chromium` for a Playwright-installed browser. Set `TRACKVELIO_TEST_PYTHON` if the backend virtual environment is elsewhere.

### Current limits

SQLite and the in-memory Channels layer support one local Daphne process. Scoring uses detector-supplied timestamps and uncertainty. Browser evidence survives refresh while the application shell is reachable and site data is retained. Android capture, race commands, and Room evidence synchronization operate while Camera Mode is in the foreground. Automatic detection and independently validated race timing are future work.

| Location | Purpose |
| --- | --- |
| `apps/web` | Landing page and optional browser-based controller |
| `apps/android` | Kotlin/Jetpack Compose application with both roles |
| `backend` | Device pairing, race lifecycle, evidence, scoring, and recovery |
| `ml` | Model evaluation plan |
| `docs`, `tests`, `scripts` | Project decisions and development support |

- [Current project guidance](AGENTS.md)
- [Architecture and future integration](docs/architecture.md)
- [On-device detection interface](docs/detection-interface.md)
- [Native camera engine](docs/native-camera-engine.md)
- [Backend verification and readiness](docs/backend-verification.md)
- [Environment and reference audit](docs/development-setup.md)
- [Frontend review guide](docs/frontend-design.md)
- [Brand and sample evidence assets](docs/frontend-assets.md)

## License

TrackVelio project code is available under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only). Third-party components and assets retain their own terms. See [model dependencies](ml/README.md) and [font and image credits](docs/frontend-assets.md).
