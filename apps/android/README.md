# TrackVelio Android

The app contains Camera Mode and Teacher Dashboard. Camera Mode can pair with the existing Django backend and open a live landscape CameraX preview. The browser Teacher Dashboard runs live races. The native teacher workflow and the standalone build without a backend retain the local simulation.

## Run from Android Studio

Open `apps/android`, select a Gradle JDK compatible with Gradle 8.14.3 (JBR 21 works here), and install Android SDK Platform 36 and Platform Tools through SDK Manager. The app runs on API 24 and above. Connect a phone with USB debugging enabled and run the `app` configuration. For a backend-connected Android Studio Run, set `trackvelio.apiUrl` and `trackvelio.controllerUrl` in your user Gradle properties or build and install from the Android Studio terminal as shown below. Using a physical phone avoids running an emulator on the 8 GB development laptop.

Run the terminal build from `apps/android`.

```powershell
$env:JAVA_HOME = Join-Path $env:USERPROFILE '.jdks\jbr-21.0.11'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
.\gradlew.bat :app:assembleDebug
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r .\app\build\outputs\apk\debug\app-debug.apk
```

## Review the simulated workflows

- **Camera** displays the code, native pairing QR, and web controller link. **Copy Link** uses the clipboard and **Share Link** opens Android's share chooser. Select **Simulate controller connection**, suggest or manually adjust the line, and confirm calibration. Simulate start and end to review recording status.
- **Race Controller** offers **Type Code** and **Scan QR Code**. Use **482731** or a simulated scan. Simulate calibration, pick a single finish or a lap race, and start. **Start Race** stays on the dashboard. **End Race** opens the completed results and finish snapshots. Review a snapshot or correct an unknown chest number from there, then return to the dashboard or reopen the race through **History**.
- Tap **Camera connected** for device settings. Disconnecting returns to pairing and leaves local race history available. Ending a race keeps the simulated connection and calibration.

The simulated pairing controls are available in debug builds configured without an API URL. Copy Link and Share Link open the browser demo in this mode.

## Pair with a local backend

Start Django and Vite, and bind Vite to the laptop's Wi-Fi address if the browser runs on another device. Each Android camera needs an APK built with the laptop's Wi-Fi address. [Backend setup on Wi-Fi](../../backend/README.md#reach-the-api-from-a-phone-on-the-same-wi-fi)

```powershell
$lanIp = '192.168.1.23'
.\gradlew.bat :app:assembleDebug "-Ptrackvelio.apiUrl=http://${lanIp}:8000" `
    "-Ptrackvelio.controllerUrl=http://${lanIp}:5173/?connect=1"
```

Open **Camera** to get the real session code and QR. Open the browser **Teacher Dashboard** and enter the code, or open the QR link with the controller phone's system camera. Tap **Check connection** on Android and grant camera access. The dashboard counts the camera as online once CameraX has delivered a usable analysis frame. Add another phone through the dashboard camera-count button using that phone's code.

Android debug builds allow local HTTP for this private Wi-Fi test. A release build with an API address requires HTTPS. Test over USB with `adb reverse tcp:8000 tcp:8000` and `adb reverse tcp:5173 tcp:5173` as an alternative. In that setup, use `127.0.0.1` for the respective build properties.

## Check capture on a physical phone

1. Connect the phone to the same trusted Wi-Fi as Django and Vite, or forward the two ports with ADB. For a custom browser port or HTTPS, add the exact browser origin to Django's `TRACKVELIO_WS_ORIGINS`. Set both Gradle URL properties using addresses the phone can reach.
2. Pair Camera Mode with the browser, grant camera permission, and check the rear preview in landscape. Use a stable mount and an evenly lit finish line.
3. Read **Requested**, **Capture**, and **Delivered** in the debug camera diagnostics. First select **Prefer 30 FPS**. Run the same scene again with **Prefer 60 FPS** if the camera advertises a supported profile. Record requested and delivered resolution, both frame rates, estimated drops, and analysis latency for each run.
4. Compare automatic exposure with **1/1000 s** and **1/2000 s** in daylight when offered. Check reported exposure and ISO. Try focusing and locking on the center of the scene, then unlock before moving the camera.
5. Run a sustained test on battery. Record the phone model, Android build, scene, test duration, battery change, thermal status, and any stalled or dropped frames. Capture app memory before and during the run with `adb shell dumpsys meminfo com.trackvelio.app`. Use `adb shell dumpsys thermalservice` and `adb shell dumpsys battery` where the device exposes those readings. Repeat with the same scene and brightness for comparisons.
6. Confirm that leaving Camera Mode, locking the screen, or revoking camera permission releases the camera. Reopen Camera Mode and check that it reconnects with the same device ID.

## Test captured evidence and offline recovery

Start a race from the browser and wait for Android to show **Monitoring race**. In a debug build, tap **Save latest frame**, then **Queue simulated crossing 018**. The crossing is simulated and the JPEG comes from the analyzer. Open that observation's photograph in the teacher dashboard.

During a race, tap **Pause network for test**, save a fresh frame, and queue it. Verify that the queue retains the image and metadata. Tap **Reconnect test connection** to resume. For a persistence check, close and reopen the app after queueing. The Room queue sends metadata and image separately and releases the queued image after the server confirms storage. Ending the race returns Camera Mode to standby while retaining the pairing.

Native capture and upload run while the Camera screen is active. See the [camera engine notes](../../docs/native-camera-engine.md) for the camera lifecycle, buffering, and timestamp assumptions. See the [detection interface](../../docs/detection-interface.md) for the wire format.
