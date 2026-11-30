# TrackVelio development progress

The React Native work is on `codex/mobile-edge`. Commit `614021e` preserves the prior, emulator-verified Kotlin CameraX milestone in `apps/android`. The new Android app lives in `apps/mobile`.

## Repository audit

| Area | Evidence |
| --- | --- |
| Django models, migrations, REST and Channels | 48 tests passed. Migration check found no model drift. |
| Browser | The production build, five unit tests and three-browser integration suite passed. The suite exercised pairing, two cameras, Start/End recovery, a sprint, a four-crossing lap race, private photos, history, delayed evidence and a backend restart. |
| Kotlin CameraX reference | Its earlier emulator run verified a captured JPEG on the dashboard, Start/End, Room migration and offline recovery. |

## Implementation stages

| Stage | Status and completion condition |
| --- | --- |
| 2. React Native foundation | Roles, Android Keystore-backed camera credentials, code/QR pairing, and authenticated race socket are implemented. TypeScript, seven mobile logic tests and the bundled JavaScript build passed. The emulator opened the teacher pairing page, and the QR on the Android screen decoded to the same six digits shown to the user. |
| 3. VisionCamera | Rear preview, permissions and lifecycle, frame-rate negotiation, frame telemetry, focus, photo capture and SQLite queue are implemented. In the combined APK test, the emulator selected 30 FPS and delivered 30.0 FPS in one 1280×720 window, with zero estimated gaps. An earlier emulator sample during compilation delivered 20.8 FPS. These are virtual-camera samples. |
| 4. Model evaluation | Compared MoveNet MultiPose Lightning FP16, YOLOv8n-pose and YOLO11n-pose on licensed running footage with two CPU threads. YOLO11n-pose detected people in 115 of 120 sampled Runners frames. A final selection still needs annotated finish footage, export verification and target-device measurements. |
| 5. Android inference | LiteRT CPU inference and bundled ML Kit OCR ran on a photo from the emulator's virtual rear camera. The combined APK detected one person in 144 ms of pose inference. Decoding and OCR took 2108 ms, and the bib stayed Unknown. These are emulator diagnostic timings. Continuous inference and a sensor-timestamped evidence buffer remain to be integrated. |
| 6. Tracking and OCR | Timestamp-aware two-pass association and conservative bib voting passed unit tests. Integrate them into the continuous inference path and measure bib accuracy and identity swaps. |
| 7. Calibration and crossing | The preview marks the monitored boundary and approach side. Unit tests cover leading-torso crossing candidates. A 2D line alone cannot recover the finish plane from an oblique camera view. Verify preview-to-frame mapping and alignment with surveyed or independently measured footage before using crossings as race evidence. |
| 8. Race results | Django supplies existing authoritative lap, ranking and evidence review. The emulator and a second browser camera both acknowledged Start. The teacher opened the emulator's original 720×1280 JPEG for a simulated, unclassified observation. Real observation submission needs a verified detection path and timing uncertainty. |
| 9. Reliability | The final combined APK passed `apps/mobile/tests/android-smoke.cjs` on the x86-64 emulator. It recovered a queued observation and JPEG after a force-stop and restart. A separate browser camera stayed connected. Both cameras acknowledged End and remained paired. Physical-phone validation is pending for 30/60 FPS, Wi-Fi recovery across two phones, thermal stability and battery use. The available Windows laptop has integrated AMD graphics and no physical Android device attached. |
| 10. Delivery | Built `runtime/trackvelio-rn-debug.apk` with `arm64-v8a` and `x86_64` libraries and the MoveNet asset. Verified the signature, both ABIs and minimum Android API 24 using Android Build Tools. Physical-phone installation and field tests remain pending. |

`apps/mobile/App.tsx` contains role navigation. `apps/mobile/src/services` implements pairing, race acknowledgments and queue transport. `apps/mobile/src/camera/LiveCamera.tsx` owns VisionCamera outputs and diagnostics. `apps/mobile/src/calibration` holds the preview calibration. `apps/mobile/src/analysis` holds runner tracking, bib votes and provisional crossing logic. Android Kotlin files implement Keystore, SQLite and the LiteRT/ML Kit diagnostic. `ml` contains model preparation, video evaluation and optional YOLO export.

See the [Android build guide](apps/mobile/README.md) and [model benchmark](ml/README.md). Weights, clips, keys and APKs are stored outside Git.
