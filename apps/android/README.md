# TrackVelio Android preview

One native Android app contains Camera and Race Controller. Debug builds can run the standalone simulation or connect to the local Django pairing API. Calibration, race events, and photographs are preview data. Completed race history is stored on the device.

## Run from Android Studio

Open `apps/android`, select a Gradle JDK compatible with Gradle 8.14.3 (JBR 21 works here), and confirm the SDK directory in Android Studio. The preview compiles with Android SDK 36 and runs on API 24 and above. Connect a phone with USB debugging enabled and Run the `app` configuration. Using a physical phone avoids running an emulator on the 8 GB development laptop.

For a terminal build on the inspected Windows laptop, run from `apps/android`:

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

Start Django and Vite using the [backend guide](../../backend/README.md#reach-the-api-from-a-phone-on-the-same-wi-fi). For a browser on another device, run Vite with `npm.cmd run dev -- --host <laptop-wifi-ip>`. From `apps/android`, build and install the debug APK on both phones using the laptop's Wi-Fi address.

```powershell
$lanIp = '192.168.1.23'
.\gradlew.bat :app:assembleDebug "-Ptrackvelio.apiUrl=http://${lanIp}:8000" `
    "-Ptrackvelio.controllerUrl=http://${lanIp}:5173/?connect=1"
```

Open **Camera** to get the real session code. The teacher uses **Type Code** in **Race Controller** or follows the web link and submits the code in the browser. Tap **Check connection** in Camera mode to confirm the association and open the calibration preview.

Android debug builds allow local HTTP for this private Wi-Fi test. A release build with an API address requires HTTPS. Test over USB with `adb reverse tcp:8000 tcp:8000` and `adb reverse tcp:5173 tcp:5173` as an alternative. In that setup, use `127.0.0.1` for the respective build properties.

## Test the Android evidence queue

Pair the debug Camera role with a browser teacher and include a connected browser camera in the session. Start the race from Teacher Dashboard. In the Android calibration preview, **Development evidence queue** polls the authoritative race state. Queue a simulated crossing and sample photo, put the phone offline, and reopen Camera to see the pending items. Reconnect with the preview open to synchronize them. The app-private SQLite queue retains failed items for retry and releases a photo blob after the backend confirms storage.

The Android debug preview uses authenticated foreground HTTP polling. A browser camera provides the live Start and End acknowledgments and connection indicators. Native WebSocket commands, background upload scheduling, real capture, and clock calibration are separate integration steps. [On-device detection interface](../../docs/detection-interface.md)
