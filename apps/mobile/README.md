# TrackVelio React Native for Android

The app opens Camera Mode or the existing Teacher Dashboard. The teacher uses the same responsive dashboard in an Android WebView or a normal browser. The separate Kotlin CameraX app is in `apps/android`.

## Setup

Install Node 22.18 or newer, JDK 21, Android Platform and Build Tools 37, NDK 27.1.12297006, CMake 3.22.1 and Android Platform Tools. Set `JAVA_HOME` and `ANDROID_HOME`, run `npm.cmd ci` from `apps/mobile` and open `apps/mobile/android` in Android Studio. [React Native setup](https://reactnative.dev/docs/set-up-your-environment)

```powershell
npm.cmd run typecheck
npm.cmd test
```

## Build and install

Start the Django API on port 8000 and Vite on port 5173. The default Android debug configuration uses the forwarded localhost ports. [Backend setup](../../backend/README.md) · [Web setup](../../README.md#website-preview)

Starting with v1.0.1, open **Server Settings** on the app’s home screen or from an unavailable Teacher Dashboard. Enter the laptop’s Wi-Fi link, such as `http://192.168.1.23:5173`, or the HTTPS URL of a hosted dashboard that serves `/api` and `/ws` on the same origin. The app checks both the dashboard and API before saving the address. The saved address is used by both roles. For Wi-Fi testing, bind Vite to the laptop’s Wi-Fi address and include that exact origin in `TRACKVELIO_WS_ORIGINS`.

The GitHub release APK from v1.0.2 opens the Railway deployment by default. It uses HTTPS, keeps existing compatible server settings, and supports an in-place upgrade from the previous GitHub APK when signed with the same key. Use **Server Settings** to switch back to the TrackVelio cloud address. Development simulation controls are available in debug builds.

The GitHub v1.0.0 APK uses these localhost addresses too. If Teacher Dashboard shows “Webpage not available,” connect the phone by USB, allow USB debugging, and run both `adb reverse` commands below. To open the dashboard in the phone’s browser over Wi-Fi, use the laptop’s Wi-Fi address with `:5173/?connect=1` and start Vite on that address. The browser can use the Wi-Fi link while the installed APK uses USB forwarding.

```powershell
adb reverse tcp:8000 tcp:8000
adb reverse tcp:5173 tcp:5173
cd android
.\gradlew.bat :app:assembleDebug
adb install -r .\app\build\outputs\apk\debug\app-debug.apk
```

For Wi-Fi, use `manage.py runserver 0.0.0.0:8000` from `backend` and `npm.cmd run dev -- --host 0.0.0.0` from `apps/web`. Add the laptop's Wi-Fi IP to `TRACKVELIO_ALLOWED_HOSTS` and set the exact dashboard origin in `TRACKVELIO_WS_ORIGINS`. Check that the phone can open the dashboard at the Wi-Fi address. Supply both addresses when building and replace the example IP with your laptop's IP.

```powershell
.\gradlew.bat :app:assembleDebug '-Ptrackvelio.apiUrl=http://192.168.1.23:8000' '-Ptrackvelio.controllerUrl=http://192.168.1.23:5173'
```

Gradle can target ARM64 and x86-64. Use `-PreactNativeArchitectures=arm64-v8a` for an ARM64 phone build or `-PreactNativeArchitectures=x86_64` for an x86-64 emulator. The debug APK bundles JavaScript and runs without Metro. Filter Android Studio Logcat on `com.trackveliomobile`. Release networking requires HTTPS.

Run `:app:assembleRelease` with the same model directory for a reduced-size release APK. The Android build shrinks code and resources. Sign the resulting APK with the existing distribution key when publishing an update.

### Local pose model

From the repository root, run `py -3.12 ml/prepare_movenet.py`. This stages the verified Google model in the ignored runtime directory. Pass `-Ptrackvelio.modelDir=<absolute path to runtime/mobile-models/android-assets>` to Gradle to include the 9.6 MB asset and enable the camera-photograph diagnostic. Android uses LiteRT Interpreter 1.4.2 with the React Native 0.88 Kotlin toolchain. [Model benchmark and license](../../ml/README.md) · [LiteRT Android versions](https://developers.google.com/edge/litert/android)

### YOLO Pose test build

Download the fine-tuned FP32 model from the [YOLO Pose preview release](https://github.com/nandhancse/Trackvelio/releases/tag/v1.0.5-pose-preview), or export its checkpoint locally. Put `yolo11n-pose.tflite` in `runtime/yolo-pose-assets` and run the release build from `apps/mobile/android`. The APK installs as **TrackVelio Pose Test** with its own pairing. [Training and verification](../../ml/README.md#robustness-trial)

```powershell
$yoloAssets = (Resolve-Path '../../../runtime/yolo-pose-assets').Path
$server = 'https://trackvelio-production.up.railway.app'
.\gradlew.bat :app:assembleRelease :app:testDebugUnitTest :app:lintRelease "-Ptrackvelio.yoloPoseDir=$yoloAssets" '-PreactNativeArchitectures=arm64-v8a,x86_64' "-Ptrackvelio.apiUrl=$server" "-Ptrackvelio.controllerUrl=$server"
```

Sign `app/build/outputs/apk/release/app-release-unsigned.apk` with Android Build Tools before installing it. Use the existing preview key for an in-place upgrade. The release tag identifies the matching source and includes `trackvelio-robustness-pose.pt`, the input to the export script. Keep model files in ignored storage.

Pair with the teacher browser and open **Camera Mode**. The **Camera Tools** panel names **YOLO11n Pose**. Tap **Analyze a camera photo** in standby to view the person count, timings and any bib candidates. Use `:app:assembleDebug` when testing the development simulation and offline evidence queue locally.

Google ML Kit provides on-device text recognition for bib candidates. Its terms and privacy policy apply to that SDK, including its use of performance metrics. [ML Kit terms and privacy](https://developers.google.com/ml-kit/terms)

The pose preview uses the existing preview signing key and installs alongside the regular app. It bundles the robustness trial's fine-tuned FP32 model.

### First live finish test

1. Mount the camera phone in landscape beside the finish line. Frame the runner's shoulders and hips on both sides of the finish.
2. In **Camera Mode**, pair the teacher dashboard. Choose **Mark boundary**, tap the two ends of the projected finish line at torso height, tap the side the runner approaches from, then choose **Confirm boundary**. Confirm again if you move the camera.
3. Wait for the camera to show as online on the dashboard, select a **Sprint**, and press **Start Race**. Check the live person count beneath the preview, then have one runner cross from the marked side. No bib is required.
4. Look for **Finish saved** on the phone and an **Unknown** observation with a snapshot on the dashboard. Wait for the snapshot before pressing **End Race**.

Version 1.0.6-finish-preview saves the first eligible crossing per race while Camera Mode stays open. The saved snapshot comes from the analysis frame just after the estimated crossing. The preview uses a sampled camera stream and server clock estimate, with unknown uncertainty when a camera lacks a comparable clock. Results require review. Physical-phone accuracy, multiple runners, and lap counting with live pose need separate validation.

## Phone validation

1. Pair from Camera Mode using the six digits, the phone's system camera to open the QR link, or a QR image selected in the teacher dashboard. Add a second camera from the dashboard header.
2. Grant camera permission and verify the rear landscape preview, negotiated resolution, delivered FPS and focus. Confirm Home releases the rear camera. The VisionCamera Android path uses automatic exposure and metering. The Kotlin reference provides its own Camera2 exposure controls.
3. Mark the torso-height boundary and approach direction. Check the markings again after moving the mount. The marks are stored for the current preview and used for visual review.
4. If the model is available, use **Analyze a camera photo**. Compare pose counts and possible bib strings with the original image. Record inference and OCR latency in daylight and under occlusion.
5. Start a race and queue a simulated diagnostic observation with a JPEG. Open the original in the teacher dashboard. Wait for the camera's queue to return to zero before repeating offline and after restarting Android. Failed uploads retain their photos on the camera and can be retried from Camera Mode. End the race and check pairing. Unclassified diagnostics are excluded from automatic scoring.
6. On each intended phone, test sustained 30 and 60 FPS where supported. Record delivered FPS, drops, memory from `adb shell dumpsys meminfo com.trackveliomobile`, battery and thermal changes. Use authorized race video and independently annotated crossings for accuracy tests.

VisionCamera exposes a raw sensor timestamp for Android analysis frames. Still-photo diagnostics use a separate host-clock callback timestamp with a provisional server clock midpoint and unknown uncertainty. [VisionCamera Frame Output](https://visioncamera.margelo.com/docs/frame-output) · [LiteRT](https://developers.google.com/edge/litert/android) · [ML Kit Text Recognition](https://developers.google.com/ml-kit/vision/text-recognition/v2/android)

The installed Android Frame Output leaves the frame-drop callback unimplemented. The diagnostics estimate gaps from delivered sensor timestamps and the negotiated FPS. Slow exposure can cause a gap, so the estimate cannot distinguish a slow camera from dropped analysis frames.

### Automated emulator check

Use a disposable emulator with a virtual rear camera. Connect it to a fresh local Django database and private media directory. Install the debug APK, reverse the two ports as shown above, and start Django and Vite. Install the existing web dependencies and use Chrome for the separate teacher browser.

From the repository root in PowerShell, substitute your emulator serial and the address Chrome uses for Vite. Set `TRACKVELIO_ANDROID_TEST_MODEL` to `1` when the APK includes the pose asset.

```powershell
$env:TRACKVELIO_ANDROID_TEST_SERIAL = 'emulator-5554'
$env:TRACKVELIO_ANDROID_TEST_WEB = 'http://127.0.0.1:5173'
$env:TRACKVELIO_ANDROID_TEST_MODEL = '1'
node apps/mobile/tests/android-smoke.cjs
```

For the signed release smoke test on a disposable emulator, use `https://trackvelio-production.up.railway.app` as `TRACKVELIO_ANDROID_TEST_WEB`. For the YOLO edition, set `TRACKVELIO_ANDROID_TEST_PACKAGE` to `com.trackveliomobile.pose`. This exercises live pairing, the preview, manual photo analysis when enabled, and the Start and End acknowledgments using a fresh test session.

To test bib reading, start that emulator with a licensed fixture photo as its rear camera source using `-camera-back imagefile:<absolute path>`. Set `TRACKVELIO_ANDROID_TEST_EXPECTED_BIB` to the digits clearly visible on a person's chest. The smoke test then requires that reading from the camera photo.

For the live finish preview, use `-camera-back videofile:<absolute path>` with a left-to-right replay that shows the shoulders and hips on both sides of the line in the emulator preview. Set `TRACKVELIO_ANDROID_TEST_FINISH` to `both` to exercise the same replay with each approach direction. The forward leg expects one private JPEG on the dashboard. The reverse leg expects zero crossing observations.

### Evidence retention

Use authorized footage and store test media in a separate local Django database and private media directory. Document who can review evidence and how long to keep it before collecting participant photographs. Remove disposable test media after verification. Preserve unsent files on each Android device until the server confirms both the observation and its JPEG. Clearing Android app data removes this camera's pairing and all unsent evidence. The backend's protected photo and history endpoints remain the access point for teacher review.
