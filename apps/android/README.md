# TrackVelio Android preview

One native Android app contains Camera and Race Controller. Each mode can be reviewed on a single phone with simulated pairing, camera preview, calibration, race events and photographs. Completed race history is stored on the device.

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

The simulated pairing controls are available in debug builds. The release build shows that device pairing is unavailable.

The default copied link is `http://127.0.0.1:5173/?connect=1`. It works on the development laptop while Vite runs. To test it in the connected phone's browser, run `adb reverse tcp:5173 tcp:5173` with the phone selected, or build with `-Ptrackvelio.controllerUrl=<accessible-preview-url>` for a different local setup. The URL opens the web connection modal. Native controller, camera, and browser previews simulate their own state; real synchronization is a later phase.
