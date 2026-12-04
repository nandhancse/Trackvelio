# TrackVelio architecture

TrackVelio supports one primary teacher dashboard and multiple camera devices in a session. The browser and native Android Camera Mode use Django for pairing, WebSocket presence, race synchronization, observations, and snapshots. Android captures and buffers rear camera frames. Automatic detection remains a future phase.

```mermaid
flowchart LR
    Camera["Android Camera<br/>Capture, track, read chest numbers and rank"]
    Controller["Android Race Controller<br/>Configure, start, end and review"]
    Web["Optional browser controller"]
    Store["Camera storage<br/>Recordings and queued events"]
    Sync["Optional service<br/>Session access and synchronization"]
    Camera <-->|"Local commands, results and requested evidence"| Controller
    Camera <--> Store
    Camera <-.-> Sync
    Controller <-.-> Sync
    Web <-.-> Sync
```

The planned device link carries race configuration, commands, status, runner and lap data, times, snapshots, and requested replay clips. The camera keeps continuous recording and AI on the device. Later development will evaluate ordinary local Wi-Fi and hotspot routing, with internet synchronization as an option.

## Device pairing

Camera mode creates the session and displays the six-digit code, the native pairing QR, and the web controller URL with **Copy Link** and **Share Link**. The web URL opens the connection modal automatically.

| Controller | Code path | QR path |
| --- | --- | --- |
| Native Race Controller | Enters the code displayed in Camera mode | Scans the QR displayed by the Camera phone |
| Browser dashboard | Enters the camera code | Reads a camera session QR and submits the decoded code |

The standalone frontend demo uses fixed code `482731` and labelled scan simulations. Actual code pairing is available in the browser and in Android builds configured for the local API. A future QR challenge can use the same controller association operation. Additional authorized admin devices are a later phase.

## Backend pairing

The Django REST API creates camera sessions in SQLite. Each starts in the `waiting` state with a five-minute code, a camera device ID, and a device credential. Each device has a session foreign key, a name, a role, connection status, and last-seen time. A conditional unique constraint allows one primary controller per session. Multiple camera devices can share that session. SQLite stores a digest of each separate 256-bit token.

Before allocating a code, the service expires overdue waiting sessions. The pairing transaction validates the code, creates the controller association, and marks the session `paired` together. SQLite serializes writers at the start of the transaction. A database constraint allows one controller per camera session and another constraint prevents duplicate codes on active waiting sessions. A consumed code stays reserved until its original deadline. Its paired session stays active and omits the code in API responses.

The authorized controller adds another camera by submitting that camera's fresh code. One transaction verifies the target controller, moves only the new camera device, and consumes its setup code. The camera keeps its ID and credential. The setup session remains as the camera's original lookup route and resolves to the active session. The API rejects already paired source sessions.

## Real-time communication

Daphne hands `/ws/sessions/{id}/` to Channels. The client sends its device token in the first frame. The server checks the credential, active session, and device membership before enrolling the socket in any groups. Groups give the server a session-wide audience for presence, a camera-only audience for broadcasts, and an individual audience for directed tests. A camera acknowledges a test by its original message ID.

Presence is tracked per socket in the Daphne process and persisted on device records. A second socket for the same device keeps that device online when the first closes. A heartbeat refreshes the last-seen timestamp. The in-memory channel layer carries live messages within the local process. [Local backend guide](../backend/README.md).

Reconnecting cameras use the same credentials and request the authoritative race state before uploading observations. Browser cameras persist outgoing metadata and photos in IndexedDB. Android uses an authenticated WebSocket for live commands and Room to persist queued observations and photographs for HTTP synchronization. Device credentials expire and can be revoked without deleting race records. [Native camera engine](native-camera-engine.md)

If a heartbeat is late or a camera disconnects during a race, a monitoring gap is saved from the last confirmed contact. On recovery, the camera acknowledges the current state with the original command ID. That acknowledgment closes the gap while retaining the original Start or End status. A gap records unverified communication and monitoring. The camera may have recorded valid local observations during that interval.

## Race lifecycle

1. The teacher selects the distance and race type. For lap races the teacher enters the required crossings. An optional distance to the first counted crossing validates a shared or partial opening lap. Departure earns zero crossings. A staggered course can use the explicit count when a common first crossing distance does not apply.
2. On configuration the backend records the participating cameras. One race per session can be configured or running. Start requires at least one of those cameras online and an authenticated teacher command.
3. Django records a server timestamp and unique command ID before routing Start to each participating camera. Each camera acknowledges independently. Reconnecting cameras can receive the latest command within its 15-second acknowledgment window. The dashboard distinguishes connection presence, acknowledged commands, and timeouts.
4. End records the server end time, sends a new command, and makes the race available in History. Pairing stays active for the next race. Elapsed time is measured at the server and is separate from camera receipt times and future finish timestamps.

Race state uses no detection technology. Camera AI or other detectors can later attach crossing events to the race ID. Calibration and detection remain preview flows. The separate browser and native simulations generate crossings and race history on the reviewing device, including race-specific corrections.

## Crossing observations and evidence

Each participating camera assigns a UUID to a crossing and retains it for retries. SQLite stores the detection source, original crossing time, server reception time, and camera identity. A camera may deliver an observation after End if the original crossing time falls within the race window. This phase interprets submitted timestamps on the server timeline. The development simulator estimates that timeline from the race synchronization messages.

A separate authenticated multipart request attaches the original photo to a saved observation. The teacher receives metadata on the controller's session WebSocket group and fetches photo bytes from the protected endpoint. A refresh can reconstruct the view from saved observations and evidence. Reports keep observations listed by camera alongside a derived standings projection.

### Lap and finish projection

The first paired camera is the primary finish-line camera. Primary tracking IDs are scoped to their race and camera. Stable passage IDs identify repeat reports of a physical crossing. Explicit departures earn zero crossings. The lap configuration provides the counted crossings and a configurable minimum interval as a return-crossing check. Positive finish-plane evidence is required. An RFID zone report remains evidence for review.

Secondary cameras can corroborate a unique primary passage at the same checkpoint when chest number and confidence agree and the capture times align within the declared uncertainty. They contribute evidence to that passage. The primary camera determines progress and finish order. The scoring service flags ambiguous identity, return intervals, and overlapping time windows for review.

While a race runs, the projection can change when valid evidence arrives out of order. End saves the last projection in the same transaction as the race state. Delayed observations remain visible and count toward the saved projection only after an authorized teacher explicitly applies them with a reason. Identity corrections use the same audited workflow and preserve the raw observations.

Offline observations whose original timing falls outside the race window or overlaps a known boundary remain visible as evidence with a timing review note. Applying delayed evidence keeps those observations out of standings. [Detector integration contract](detection-interface.md)

## Future integration contracts

| Record | Essential information |
| --- | --- |
| Session access | Session and camera IDs, controller role, expiry and revocation state |
| Join request | Short-lived request ID, requesting device, session ID once associated, method and confirmation status |
| Race command | Race and command IDs, configuration, sender role, deadline and camera acknowledgement |
| Crossing and result | Stable event ID, race ID, capture timestamp or interval, temporary runner ID, observed chest number and confidence, lap count, rank when supportable, review reasons |
| Evidence | Authorized image or clip reference, capture time, access state and retention |

Use event IDs to apply retries once. Keep unacknowledged results and evidence on the camera and synchronize after reconnecting. Maintain race and device permissions, a clear recording notice, and a retention plan for participant evidence. Delivery within five seconds is a target under suitable connectivity, separate from evidence quality and estimated timing accuracy.

## AI and field validation

The React Native Android app connects through the existing Django session and race endpoints. Android Keystore encrypts its saved camera credential, and the local SQLite outbox keeps a capture until both the observation and its JPEG are acknowledged. The Teacher Dashboard uses the existing browser application and persistent Django race history. [Android implementation](../apps/mobile/README.md)

VisionCamera negotiates the rear preview and analysis outputs together. The analysis worklet counts frames and releases ImageProxy-backed resources after each callback. The still-photo diagnostic runs a pose model and bundled ML Kit on the Android device. Normal builds use MoveNet. A local debug build can include YOLO11n Pose for comparison. Both produce normalized photo coordinates and use shoulder and hip landmarks to crop potential bibs. A single reading stays a candidate. The offline tracking and crossing tools use the same normalized pose convention and retain temporary identities only while observations can plausibly be associated. [Model evaluation](../ml/README.md)

The mobile calibration preview marks a torso-height boundary and the approach side. The replay algorithm checks direction and interpolation using neighboring capture timestamps and flags its candidates for review. Real scoring requires mapping the preview geometry into sensor-frame coordinates and validating the boundary for each monitored lane. A ground-plane transform would bias torso positions above the track. Camera movement, large timestamp gaps, and unresolved close finishes require review.

- Test how diagonal camera placement affects chest number readability and the physical finish plane before choosing the angle. Validate across lanes. Pose landmarks locate the torso region, while a separate contour estimate must find the leading edge.
- Evaluate on-device OCR using crops around shoulders and hips, sampling useful frames and comparing repeated readings. Test unreadable and duplicate numbers. ByteTrack handles nearby frames. Full-lap identity after a runner leaves view needs verified number evidence or an explicitly uncertain fallback.
- Benchmark capture with recording and analysis on the actual target phone. Track sustained FPS, dropped frames, close finishes, replay quality, OCR and laps, battery, heat, and crossing-to-dashboard latency. Check runtime, model weights, and dataset rights before distribution.
