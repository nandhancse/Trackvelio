# Development setup and reference audit

Environment inspected on 27 November 2026.

| Item | Verified on this laptop |
| --- | --- |
| OS and CPU | Windows 11 Home Single Language, 64-bit, AMD Ryzen 3 5300U |
| Memory and storage | 8 GB class, about 7.3 GiB visible to Windows. About 0.8 GiB free during the check and 32 GiB free on `C:`. |
| Graphics | Integrated Radeon graphics. Web development has no dedicated GPU requirement. |
| Web tools | Node `24.13.1`, npm `11.8.0`, Chrome and Edge installed |
| Other tools | Git `2.45.1`. Python `3.12.10` available through `py -3.12`. |
| Android Studio | Installed, build `261.26222.65.2614.16379836`. Bundled Java `25.0.3` and a separate verified JBR `21.0.11`. |
| Android SDK | SDK found in `%LOCALAPPDATA%\Android\Sdk`. Platforms `android-36` and `android-37.0`, Build Tools `35.0.0` and `36.0.0`, Platform Tools/ADB `37.0.1`, and emulator binaries are present. |
| Android preview setup | `apps/android` now has a Gradle wrapper and a native Compose project. No SDK command-line tools, emulator images, or NDK were found in the inspected SDK. `adb` is available inside the SDK directory. No physical device was connected during inspection. |

The web phase can proceed on this laptop. Use a physical Android phone for later camera and inference tests. Google's Windows minimum is 8 GB for Studio alone and 16 GB for Studio plus its emulator, and physical testing is necessary for camera and accelerator measurements. Confirm the phone model and Android version, then authorize USB debugging when the Android build is ready. The emulator, NDK, command-line tools, and PostgreSQL are optional or deferred until a task requires them. [Android Studio requirements](https://developer.android.com/studio/install#windows).

## Dependency baseline

The [web manifest](../apps/web/package.json) and its lockfile are the source of truth for installed versions. This setup uses the Node 24 LTS line, Vite 7 and TypeScript 5. Choose supported security patches on the same lines as development continues. [Node release schedule](https://nodejs.org/en/about/previous-releases), [Vite 7 guide](https://v7.vite.dev/guide/), [Tailwind Vite installation](https://tailwindcss.com/docs/installation/using-vite).

| Web package | Installed pin |
| --- | --- |
| `react`, `react-dom` | `19.3.1` |
| `vite`, `@vitejs/plugin-react` | `7.3.8`, `5.2.0` |
| `typescript` | `5.9.3` |
| `tailwindcss`, `@tailwindcss/vite` | `4.3.5` |
| `lucide-react` | `1.81.0` |
| `@types/react`, `@types/react-dom` | `19.3.3`, `19.3.0` |

Confirm the oldest school device/browser before adopting a formal support matrix. Tailwind 4's documented browser baseline includes Chrome 111, Safari 16.4, and Firefox 128. [Tailwind browser support](https://tailwindcss.com/docs/compatibility#browser-support).

| Later component | Candidate and rationale |
| --- | --- |
| Android build | The preview uses installed JBR `21.0.11`, Gradle wrapper `8.14.3`, Android Gradle Plugin `8.13.2`, Kotlin `2.3.21`, and SDK API 36. The bundled JBR 25 would require Gradle 9.1 or higher. |
| Android interface | Jetpack Compose BOM `2026.02.01`, Compose compiler plugin `2.3.21`, and Activity Compose `1.10.1`. |
| Camera | CameraX `1.5.3` candidate. Try preview, analysis and recording together on the pilot phone. Use Camera2 controls only where the required mode or metadata needs them. |
| Local data and retry | Room `2.8.5` and WorkManager `2.11.2` candidates. Room holds results pending upload. WorkManager retries persistently after connectivity returns. Live delivery should attempt an immediate upload. |
| Calibration | OpenCV 4.14 Android distribution is a candidate. Verify its Android artifact, ABI compatibility and package size during Android setup. |
| Mobile inference | Compare LiteRT and a Qualcomm AI Engine Direct (QNN/QAIRT) path for the exact phone. Engine, versions, model formats and weights remain benchmark decisions. |
| Backend | Python `3.12`, FastAPI `0.165.0`, Uvicorn `0.54.0`, and `websockets` `17.4` are candidate pins. Start with local development storage, then pick production PostgreSQL and evidence storage when required. |

Android camera, model, database, and backend versions are planning candidates. Check resolved dependency requirements and run device checks as those phases open. [AGP 8.13 compatibility](https://developer.android.com/build/releases/agp-8-13-0-release-notes), [Gradle Java compatibility](https://docs.gradle.org/current/userguide/compatibility.html#java), [Kotlin compatibility](https://kotlinlang.org/docs/gradle-configure-project.html), [Compose BOM](https://developer.android.com/develop/ui/compose/bom), [Google Maven BOM metadata](https://dl.google.com/dl/android/maven2/androidx/compose/compose-bom/maven-metadata.xml), [CameraX](https://developer.android.com/jetpack/androidx/releases/camera), [Room](https://developer.android.com/jetpack/androidx/releases/room), [WorkManager](https://developer.android.com/jetpack/androidx/releases/work), [FastAPI](https://pypi.org/project/fastapi/0.165.0/), [Uvicorn](https://pypi.org/project/uvicorn/0.54.0/), [websockets](https://pypi.org/project/websockets/17.4/).

## Reference audit

The preceding Phase 0 source review still informs the finish algorithm. The Android and mobile runtime references add a new deployment path.

| Reference | What to take from it |
| --- | --- |
| [athlete-finishline-tracking](https://github.com/antonndang/athlete-finishline-tracking) | MIT example of YOLO plus ByteTrack on recorded footage. Its fixed image line, box-centre crossing, hard-coded paths and winner-only outcome are unsuitable for TrackVelio. |
| [Ultralytics](https://github.com/ultralytics/ultralytics) | YOLO Pose is an evaluation baseline. Keypoints help find the torso area. Verify code and weights under AGPL or an applicable commercial agreement before distribution. |
| [race-timer](https://github.com/hicarrot8890/race-timer) | MIT desktop motion-detection example. Its motion trigger, processing-time clock and lane bookkeeping are unsuitable for adjudication. The original `akulsaju` link redirects here. |
| [SentinelCam](https://github.com/Kyaputan/SentinelCam) | MIT reference for recording and replay. Its queue drops and fixed-rate recording require a timestamp-aware replacement. |
| [MMPose](https://github.com/open-mmlab/mmpose) | Apache-2.0 pose framework and RTMPose model references. Audit the exact checkpoint and training-data rights separately. |
| [ByteTrack](https://github.com/FoundationVision/ByteTrack) | MIT original tracker. The algorithm associates nearby detections. Measure ID switches and evaluate a mobile-compatible port. Full-lap identity remains open. |
| [OpenCV](https://github.com/opencv/opencv) | Apache-2.0 core library. Use color filtering, edges and line candidates for calibration. Check Android bundle and transitive notices before distribution. |
| [LiteRT](https://github.com/google-ai-edge/LiteRT) | Apache-2.0 on-device runtime candidate. Verify model conversion, operator support, actual accelerator placement and fallback behavior. Runtime licensing and model licensing are separate. |
| [Qualcomm AI Hub models](https://github.com/qualcomm/ai-hub-models) | Published YOLOv11-Pose and RTMPose variants offer comparison points for Snapdragon. Check the exact artifact and its runtime requirements, model license and redistribution terms. Vendor model-only latency does not include TrackVelio's camera, tracker, recording, or result delivery. |

Do not import whole reference projects. Compare exact models and runtimes on a real phone while recording, use authorized test footage, and resolve model, dataset and distribution rights before shipping. [Ultralytics licensing](https://www.ultralytics.com/license), [YOLOv11-Pose on AI Hub](https://aihub.qualcomm.com/models/yolov11_pose), [RTMPose on AI Hub](https://aihub.qualcomm.com/models/rtmpose_body2d).

The earlier competitor study found useful workflow precedents in [SpeedGate](https://speedgateapp.com/) for code pairing and review, [Photo Finish](https://photofinish-app.com/en/faq/) for camera alignment, and [RaceClocker](https://raceclocker.com/) for race administration and corrections. TrackVelio's intended distinction is an anonymous, on-device finish workflow for small school and college races.
