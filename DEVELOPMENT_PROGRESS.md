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
| 2. React Native foundation | Roles, Android Keystore-backed camera credentials, code/QR pairing, and authenticated race socket are implemented. TypeScript and protocol tests pass. Native launch and real pairing require the new APK test. |
| 3. VisionCamera | Rear preview, permissions and lifecycle, frame-rate negotiation, frame telemetry, focus, photo capture and SQLite queue are implemented. Verify new-app capture, dashboard delivery and restart recovery. |
| 4. Model evaluation | Compared MoveNet MultiPose Lightning FP16, YOLOv8n-pose and YOLO11n-pose on licensed running footage with two CPU threads. YOLO11n-pose detected people in 115 of 120 sampled Runners frames. A final selection still needs annotated finish footage, export verification and target-device measurements. |
| 5. Android inference | LiteRT CPU inference and bundled ML Kit OCR are wired to a camera-photograph diagnostic. Continuous inference and a sensor-timestamped evidence buffer remain to be integrated. |
| 6. Tracking and OCR | Timestamp-aware two-pass association and conservative bib voting passed unit tests. Integrate them into the continuous inference path and measure bib accuracy and identity swaps. |
| 7. Calibration and crossing | The preview marks the monitored boundary and approach side. Unit tests cover leading-torso crossing candidates. Verify preview-to-frame mapping and actual finish-plane alignment. |
| 8. Race results | Django supplies existing authoritative lap, ranking and evidence review. The new app's diagnostic events are simulated and unclassified. Real observation submission needs a verified detection path and timing uncertainty. |
| 9. Reliability | Repeat 30/60 FPS, offline, two-phone, thermal and battery tests with the React Native app. |
| 10. Delivery | Verify an installable ARM64 build and document field-test results. |

`apps/mobile/App.tsx` contains role navigation. `apps/mobile/src/services` implements pairing, race acknowledgments and queue transport. `apps/mobile/src/camera/LiveCamera.tsx` owns VisionCamera outputs and diagnostics. `apps/mobile/src/calibration` holds the preview calibration. `apps/mobile/src/analysis` holds runner tracking, bib votes and provisional crossing logic. Android Kotlin files implement Keystore, SQLite and the LiteRT/ML Kit diagnostic. `ml` contains model preparation, video evaluation and optional YOLO export.

See the [Android build guide](apps/mobile/README.md) and [model benchmark](ml/README.md). Weights, clips, keys and APKs are stored outside Git.
