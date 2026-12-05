# Native Android camera engine

Camera Mode binds two CameraX use cases to the Android screen lifecycle. **Preview** provides the live landscape image. **ImageAnalysis** receives frames on one background executor. The app opens the rear camera only after permission is granted. Leaving the screen or moving the app to the background unbinds both use cases. The screen stays awake while monitoring a race. [CameraX architecture](https://developer.android.com/media/camera/camerax/architecture)

| Kotlin file | Responsibility |
| --- | --- |
| [NativeCameraEngine.kt](../apps/android/app/src/main/java/com/trackvelio/app/NativeCameraEngine.kt) | Chooses a supported preview and analysis profile, binds CameraX, applies supported sensor controls, and measures frames. |
| [CameraFrames.kt](../apps/android/app/src/main/java/com/trackvelio/app/CameraFrames.kt) | Keeps recent frame data with its sensor timestamp, dimensions, rotation, and sequence. Writes a JPEG when the debug UI requests an image. |
| [NativeCameraScreen.kt](../apps/android/app/src/main/java/com/trackvelio/app/NativeCameraScreen.kt) | Handles permissions, shows the live preview and race state, and connects the debug controls to the frame buffer and Room queue. |
| [NativeCameraLink.kt](../apps/android/app/src/main/java/com/trackvelio/app/NativeCameraLink.kt) | Authenticates the socket, exchanges heartbeats, reconciles Start and End, reconnects, and estimates the race timebase. |
| [CameraEvidenceQueue.kt](../apps/android/app/src/main/java/com/trackvelio/app/CameraEvidenceQueue.kt) | Migrates the existing SQLite queue into Room and independently retries metadata and JPEG uploads. |
| [PairingApi.kt](../apps/android/app/src/main/java/com/trackvelio/app/PairingApi.kt) | Opens paired sessions and authenticated HTTP and WebSocket requests using the existing Django protocol. |

## Configuration and measurement

The engine queries the rear camera's YUV sizes and the supported frame-rate ranges for its combined preview and analysis session. It tries 1920×1080 at up to 60 FPS, then 1920×1080 at up to 30 FPS, then a lower-resolution 30 FPS profile. If the device cannot provide a supported explicit range, CameraX chooses a compatible stream automatically. The debug preference lets you compare 30 and 60 without rebinding during a race. Preview can start at 30 when the 60 profile fails to deliver its first frame. [CameraX frame rate and use cases](https://developer.android.com/blog/posts/introducing-camera-x-powerful-video-recording-and-pro-level-image-capture)

Capture FPS counts Camera2 capture results with distinct sensor timestamps. Delivered FPS counts analysis callbacks in the same measurement window. Estimated drops use the difference between those counters, which can differ at a window boundary. Analysis latency measures work inside the application callback. It excludes exposure and network delivery. Manual shutter and ISO settings are offered only when the camera reports the required support. Focus locking checks whether the center metering action is supported.

## Buffer and race timestamps

CameraX uses keep-only-latest backpressure and closes each `ImageProxy` after processing. The buffer samples delivered frames at up to about 15 Hz into reusable NV21 byte arrays. It keeps at most six frames within 16 MiB. A debug JPEG copies one selected frame and records its rotation as an EXIF orientation. Preview and metrics continue at their delivered rates. A future model adapter can call `copyLatest(afterSequence)` on its own schedule and reuse the sequence number to skip previously processed frames.

Sensor timestamps are monotonic nanoseconds from the capture device. Cameras reporting the REALTIME timestamp source share Android's elapsed-realtime clock. For other cameras, the preview estimates a sensor-to-device offset from observed frame delivery and leaves the event's clock uncertainty unknown. A server race-state sample provides a provisional UTC anchor. The Android app maps the frame's capture time into that timeline using elapsed time from the anchor. It also keeps the original sensor timestamp and frame metadata locally. [Camera2 timestamp source](https://developer.android.com/reference/android/hardware/camera2/CameraCharacteristics#SENSOR_INFO_TIMESTAMP_SOURCE)

The preview mapping is sufficient for the simulated evidence workflow. For real race timing, collect repeated time-exchange samples, estimate offset and drift from low round-trip samples, retain a measured uncertainty bound, and validate against an external timing reference across target devices. Capture-time calculation and network receipt time remain separate.

## Race commands and evidence

The camera advertises itself through the authorized WebSocket once frames are available. A configured race updates its standby state. An authoritative Start moves it to monitoring and acknowledges the saved command ID. End returns it to standby. An interrupted connection keeps the previously confirmed race available while camera frames are still flowing. On reconnect, the camera reconciles with Django before draining the queue.

The development simulator labels each observation `SIMULATED` and attaches a JPEG from the camera buffer. The app privately keeps the queued file until the backend verifies receipt. Room preserves existing SQLite queue rows, including older images stored as blobs. Newly captured evidence uses private JPEG references and is streamed by the HTTP client. Live video stays on the Android device.

## React Native live finish preview

The pose APK in `apps/mobile` uses VisionCamera's CameraX frame output. It projects the three preview calibration taps into camera coordinates and maps them to each upright analysis image. During a single-finish race, it samples at most one frame every 120 ms and allows one sample in flight. YOLO11n Pose runs on the Android device. The tracker uses reliable shoulder and hip points to estimate when the leading torso edge crosses the marked segment in the selected direction.

The frame just beyond the line supplies the JPEG. The camera saves one review-required observation per race while Camera Mode stays open. It leaves the bib number empty. The existing evidence queue sends the observation and JPEG in separate authenticated requests. The timestamp is estimated from the surrounding sensor timestamps and a server clock sample. Clock uncertainty is unknown for incomparable camera clocks or stale samples. The preview needs physical-device timing validation.
