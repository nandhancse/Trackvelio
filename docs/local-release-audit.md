# TrackVelio local release audit

Audit date 1 December 2026.

## Readiness

TrackVelio can be used for a controlled local trial with a laptop, one teacher, and two camera phones. The current test workflow uses real pairing, race commands, and camera photographs with explicitly simulated crossing events. Automatic officiating and a production Android release still have blockers.

The audit used the React Native app as the Android deliverable. The separate Kotlin CameraX app remains a reference and a source of camera controls for comparison. Railway, PostgreSQL, and any configurations outside this checkout were left alone. The checked-in backend selects SQLite and an in-memory Channels layer. No Railway or PostgreSQL deployment configuration was found in the tracked tree.

## Completed and verified

| Area | Evidence |
| --- | --- |
| Pairing and device permissions | Django tests cover pairing-code expiry and reuse, rate limiting, controller and camera credentials, revocation, and role and session isolation. The browser integration suite exercises two paired cameras and one teacher. |
| Web dashboard and Django | REST and authenticated WebSockets carry race commands, acknowledgments, and reconnect state. Automated scenarios exercise sprint and lap scoring with submitted observations, teacher refresh, history, late evidence, and a Django restart. |
| Results and evidence | Backend tests cover duplicate observations, lap rules, review, immutable original photographs, and authenticated retrieval. SQLite persists commands, observations, and race results across restarts. |
| Android camera and OCR | The React Native app uses a VisionCamera rear preview and measures delivered analysis frames. The still-photo diagnostic opens the bundled MoveNet model with LiteRT and passes detected chest crops to ML Kit. A rejected, missing, or ambiguous number can remain unknown. |
| APK packaging | The audited debug APK has Android API 24 minimum and ARM64 and x86-64 native libraries. Android Build Tools verified its signature, permissions, and bundled JavaScript. The included MoveNet bytes match the pinned SHA-256, and the APK includes the model's license and notice. The updated file is `runtime/trackvelio-audit-debug.apk`. |
| AI tooling | Desktop MoveNet and YOLO Pose evaluation use local inputs. Model-evaluation tests score independent annotations when provided. Synthetic geometry and tracking unit tests exercise the proposed algorithms. |

The audited APK's SHA-256 is `d64243958127d79a999b69ff0e050770c5c829d98628572a17bb87dc45c1dd21`.

## Automated results

| Check | Result |
| --- | --- |
| Django | 49 tests passed. The system check and migration drift check passed. Fresh isolated SQLite databases migrated during the integration runs. |
| Web | All five unit tests and the production build passed. The final three-browser rerun passed. An earlier concurrent run timed out during the test server restart. |
| Built website on the LAN address | The laptop reached the built site and Django health through its own LAN address. The production camera page made no session-creation request. The teacher paired by code and received the camera roster through an authenticated WebSocket. A second device on Wi-Fi was not involved in this check. |
| React Native logic and lint | TypeScript and all seven logic tests passed. Gradle lint completed with 18 warnings and no errors. The Gradle debug unit-test task reported `NO-SOURCE`. |
| React Native release packaging | An ARM64 unsigned release APK assembled. The package was not installed or run. |
| Android emulator | The final build passed pairing, a directed connection test, Start and End acknowledgments, photo retrieval, and offline restart with one Android camera, one browser camera, and one browser teacher. The test verified QR contents and that the second camera stayed connected. A separate still-photo diagnostic using the same model and camera code measured 25.7 delivered FPS at 1280 × 720, found one person, and left the bib unknown. |
| Android outbox SQL | A separate SQLite fixture verified that rejected rows are counted separately and a manual retry only resets rows in the chosen camera scope. Permanent rejection and permission recovery were not repeated on a phone. |
| Kotlin CameraX reference | Debug and unsigned release assembled. The debug unit-test task reported `NO-SOURCE`. Android lint completed with 16 warnings and no errors. |
| Local ML toolkit | Two Python model-evaluation tests passed. MoveNet and YOLO11n Pose both ran on 16 licensed sample frames. The tracking replay processed 120 frames and emitted zero crossing candidates for its chosen boundary. These short samples do not establish detection accuracy. |
| Dependency checks | Clean cached `npm ci` succeeded in both projects, and both npm advisory scans reported zero findings. `pip check` passed in the backend and both model environments. A lookup of 29 backend Python package versions flagged the installed `pip` 25.0.1. I verified the PyPI wheel and updated it to 26.3 in all three local environments. |

The Maven advisory query flagged both Kotlin Gradle plugin versions for a build-cache vulnerability. These plugins run on the build machine. The projects have no tracked shared build cache. Move to a patched, compatible toolchain before using a shared cache or release pipeline. The separate research environment's PyTorch CPU package had no exact record on PyPI for its `+cpu` build string. PyPI reports advisories for its base version, 2.9.1. The Android package uses LiteRT, so these research dependencies should be updated and rechecked separately. [Kotlin build-cache advisory](https://github.com/advisories/GHSA-r937-wjx7-w2jp) · [PyPI release advisories](https://docs.pypi.org/api/json/#get-a-release)

The Android debug package built on this laptop with cached Maven dependencies and a local repository for previously verified artifacts. A clean JavaScript dependency install was exercised. A build from an empty Android SDK and Maven cache was outside this check.

## Bugs and integration problems fixed locally

1. **Starting with only a secondary camera.** The backend accepted Start even when the only connected camera was a secondary device. Scoring uses the primary camera for its authoritative observations. The API now requires the configured primary, and the dashboard shows when it is waiting for that device. [Race service](../backend/races/services.py) · [Dashboard](../apps/web/src/LiveRace.tsx)
2. **Failed Android uploads looked pending.** A permanently rejected row was skipped on later uploads, but it appeared as pending and the teacher received a failed count of zero. The app now reports both counts and lets the camera operator retry saved evidence using the original event IDs. [Evidence store](../apps/mobile/android/app/src/main/java/com/trackveliomobile/EvidenceStore.kt) · [Android camera](../apps/mobile/src/camera/LiveCamera.tsx)
3. **Changing the Android server could strand a queue.** The app guarded switching with queued evidence on the current server. When it found a different server URL during startup, it discarded the saved session from UI state before that guard ran. It now checks the saved server's queue first. The previous credentials and bytes stay on the phone while pending or failed evidence exists. [Pairing recovery](../apps/mobile/src/services/useCameraPairing.ts)
4. **Starting a race reset the requested Android orientation.** The same effect kept the screen awake and reset orientation during cleanup, which also ran on Start and End. Landscape stays requested for the lifetime of Camera Mode, while the sleep setting follows the race. [Android camera](../apps/mobile/src/camera/LiveCamera.tsx)
5. **Denied camera permission had no settings route.** The app repeated the normal request even when Android required the user to change settings. Camera Mode now offers the app's Android settings in that state. [Android camera](../apps/mobile/src/camera/LiveCamera.tsx)
6. **An explicitly selected model folder could silently omit the model.** An incorrect `trackvelio.modelDir` could produce an APK with no pose asset. A build that supplies this property now requires `pose.tflite` in that folder. Leaving it unset still allows a camera-only diagnostic build. [Android build configuration](../apps/mobile/android/app/build.gradle)
7. **The Android smoke test could mistake two pending rows for a lost photo.** The teacher can open the first JPEG before Android receives the acknowledgement that clears its queue row. The test now waits for the first local receipt before going offline and expecting one queued observation. [Android smoke test](../apps/mobile/tests/android-smoke.cjs)
8. **The production web camera page could report itself online without a capture pipeline.** Its controls were already hidden in a production build, but pairing, readiness, and command acknowledgments were still active. The built website now directs camera operators to Android. The development page remains available for local simulation and protects failed queue entries when creating a new code. [Browser camera](../apps/web/src/CameraMode.tsx)
9. **The React Native app ignored the teacher's connection test.** It now acknowledges directed and broadcast tests after authorizing its session so the dashboard can distinguish delivery from a timeout. [Android WebSocket client](../apps/mobile/src/services/useRaceConnection.ts)

## Incomplete features and release blockers

1. **There is no live Android detector.** The frame callback measures delivery and releases frames. Pose and ML Kit OCR run only when the debug operator chooses **Analyze a camera photo**. The live camera never calls the runner tracker, bib voting, or crossing gate. The automated observation path is still labeled `SIMULATED`. A release needs a bounded path from timestamped frames through detection, tracking, calibrated crossings, and evidence upload. [Android camera](../apps/mobile/src/camera/LiveCamera.tsx) · [Still-photo model](../apps/mobile/android/app/src/main/java/com/trackveliomobile/PoseEngine.kt)
2. **YOLO Pose has no Android runtime integration.** The Android interpreter expects MoveNet's tensor format. The YOLO checkpoints and export helper are for desktop evaluation. Export parity, on-phone performance, and distribution licensing remain open. [Model evaluation and licensing](../ml/README.md)
3. **Calibration and race timing are provisional.** The preview can mark a line and direction, but those points are kept in screen state and have no verified relationship to the Android sensor coordinates or the physical finish plane. The prototype also emits at most one crossing per active track. Still JPEGs use a device callback clock with a provisional server offset. The app sets crossing uncertainty to `null`. Missing or overlapping timing information can prevent automatic placement. Validate the finish plane, clock source, and estimated uncertainty before using the results to decide a finish order. [Geometry](../apps/mobile/src/analysis/geometry.ts) · [Scoring](../backend/results/scoring.py) · [Android sensor timestamp reference](https://developer.android.com/reference/android/hardware/camera2/CameraCharacteristics#SENSOR_INFO_TIMESTAMP_SOURCE)
4. **A release build currently cannot run the debug race flow.** Camera socket readiness is gated on `device.debug`, and release URLs require HTTPS. A release needs the real detection path and an explicit readiness signal before it advertises a working race camera. The local debug build is the correct package for this trial. [Camera readiness](../apps/mobile/src/camera/LiveCamera.tsx) · [Device URL policy](../apps/mobile/src/services/device.ts)
5. **The production service needs a separate check.** The Vite proxy is configured for development and preview. The local Channels layer and presence map share state within one process. An eventual multi-worker service must provide shared state, HTTPS/WSS, persistent evidence storage, and a policy separating simulated data from real results. Django's deployment check on the local settings reported four warnings for frame protection, CSRF middleware, HSTS, and HTTPS redirects. Evaluate those against the actual deployed origin and explicit bearer authentication before release. [Vite proxy](../apps/web/vite.config.ts) · [Django settings](../backend/trackvelio_backend/settings.py)
6. **Current pairing and recovery boundaries.** The camera displays a pairing QR and code. The dashboard can read a QR image or follow the phone camera's QR link. The browser-generated challenge that a camera app scans remains a demo. The older Kotlin controller also retains a simulated flow. The app preserves an outbox for an expired or revoked camera grant, but a replacement grant cannot upload those originals and there is no export UI. [Pairing UI](../apps/web/src/ConnectDialog.tsx) · [Kotlin reference](../apps/android/README.md)

## Physical smartphone checks still required

- Install the APK on the intended Android versions and camera hardware. Confirm permission grant, denial, recovery through settings, screen lock, Home, and reopening Camera Mode.
- Pair two phones and the laptop over the actual private Wi-Fi. Exercise code pairing, QR, adding the second camera, primary disconnect, Start and End, intentional Wi-Fi loss, and backend restart. Compare uploads and saved history after reconnecting.
- Measure sustained delivered resolution and frame rate at 30 FPS and 60 FPS where the phone offers them. Record thermal behavior, battery drain, focus, low-light exposure, preview orientation, and background recovery. Virtual-camera throughput does not establish phone performance.
- Use consented footage with independently labeled lines, bibs, and crossing times to check OCR errors, occlusion, multi-person tracking, camera placement, and timing. Live automatic adjudication requires the missing integration first.

## Exact local testing instructions

Use two phones and a laptop on the same trusted Wi-Fi with test data. Record the laptop's IPv4 address from `ipconfig`. Replace `192.168.1.23` in each terminal with that address. The commands below use an isolated SQLite database and media directory.

### 1. Start Django in PowerShell

```powershell
Set-Location C:\projects\TrackVelio\backend
$lanIp = '192.168.1.23'
$testRoot = 'C:\projects\TrackVelio\runtime\phone-audit'
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
$env:TRACKVELIO_ALLOWED_HOSTS = $lanIp
$env:TRACKVELIO_WS_ORIGINS = "http://${lanIp}:5173"
$env:TRACKVELIO_DB_PATH = Join-Path $testRoot 'db.sqlite3'
$env:TRACKVELIO_MEDIA_ROOT = Join-Path $testRoot 'private-evidence'
# On a fresh checkout, first create backend\.venv with py -3.12 -m venv .venv.
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py runserver "${lanIp}:8000" --noreload
```

### 2. Start the website in a second PowerShell window

```powershell
Set-Location C:\projects\TrackVelio\apps\web
$lanIp = '192.168.1.23'
$env:TRACKVELIO_API_TARGET = "http://${lanIp}:8000"
# Install only when dependencies are absent, before starting Vite.
npm.cmd ci
npm.cmd run dev -- --host $lanIp --port 5173 --strictPort
```

Before installing the APK, open `http://192.168.1.23:5173/api/health/` from a phone. A response containing `{"status":"ok"}` verifies that the phone can reach Vite and that Vite can reach Django. If it fails, confirm the address, the Windows private-network firewall rules, and whether Wi-Fi separates client devices.

### 3. Build a debug APK for that Wi-Fi address

Use Node 24 on this repository, JDK 21, Android SDK and Build Tools 37, NDK 27.1.12297006, and CMake 3.22.1. The documented root for Android Studio is `apps/mobile/android`.

```powershell
Set-Location C:\projects\TrackVelio
py -3.12 ml/prepare_movenet.py
Set-Location apps\mobile
npm.cmd ci
Set-Location android
$lanIp = '192.168.1.23'
$env:JAVA_HOME = Join-Path $env:USERPROFILE '.jdks\jbr-21.0.11'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
.\gradlew.bat :app:assembleDebug '-PreactNativeArchitectures=arm64-v8a' `
    "-Ptrackvelio.apiUrl=http://${lanIp}:8000" `
    "-Ptrackvelio.controllerUrl=http://${lanIp}:5173" `
    '-Ptrackvelio.modelDir=C:/projects/TrackVelio/runtime/mobile-models/android-assets'
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
& $adb devices -l
& $adb -s '<phone-serial>' install -r .\app\build\outputs\apk\debug\app-debug.apk
```

Repeat the install command for the second phone. A debug APK built with the default localhost URLs can also be tested over USB by binding the servers to `127.0.0.1` and forwarding both ports on each testing phone with `adb -s <serial> reverse tcp:8000 tcp:8000` and `adb -s <serial> reverse tcp:5173 tcp:5173`. The localhost APK needs those forwards. For normal Wi-Fi, use the LAN build above.

### 4. Run a supervised session

1. On the first phone, open **Camera Mode**. On the laptop, open `http://192.168.1.23:5173/?connect=1` and enter its code. Grant camera permission when Camera Mode requests it.
2. Open **Camera Mode** on the second phone. Use **Add Camera** in the dashboard and enter the second code. Confirm both camera names and that both are online.
3. Check the landscape preview, focus, and frame counters. In standby, use **Analyze a camera photo** to check the bundled still-photo model and OCR on a known bib.
4. Configure a sprint and select **Start Race**. Check per-camera acknowledgments. Use **Queue simulated crossing with camera photo** and open the original JPEG in the teacher dashboard. Wait for Android's pending count to return to zero.
5. Pause one camera with **Pause connection for test**, or disconnect its Wi-Fi. Queue a second photograph. Reopen the app, reconnect, and confirm it uploads and that the other camera stayed online. Review any failed item and retry it from the camera.
6. Select **End Race**, verify the acknowledgments and stored history, then configure a lap race. Actual camera diagnostics are evidence only. Use the separate browser development simulation to validate known sprint, lap, and ranking inputs.
