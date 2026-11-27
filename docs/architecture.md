# TrackVelio architecture

TrackVelio's primary setup uses two phones. The mounted **Camera** phone will analyze runners at the finish line. The **Race Controller** phone sends commands and shows results through the same Android app in its other mode. A browser controller is optional. Phases 0–3 simulate these roles independently so the interfaces can be reviewed before the devices communicate.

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
| Optional browser | Enters the same Camera code | Displays its own join challenge for Camera mode to scan |

The frontend uses fixed demo code `482731` and labelled scan simulations. Future pairing uses short-lived, single-use codes and QR challenges, camera confirmation, and scoped tokens for the primary controller and any additional authorized admin devices. Joining an existing session provides the current race state. Pairing belongs to the session and survives race resets. The first confirmed connection opens calibration in Camera mode and race management in the controller.

## Race lifecycle

1. Adjust or confirm the suggested line in Camera mode. The future camera measures positioning and model readiness before enabling Start on the controller.
2. Select single finish or lap race, then a distance. Lap races have editable track length and required line crossings to represent partial first laps, different courses, and staggered starts.
3. The referee deliberately starts the race. In the future, a command includes the race ID, configuration, unique command ID, and expiry. The camera acknowledges the start before the controller assumes monitoring has begun. Timing accuracy depends on clock alignment and network delay.
4. The camera uses capture timestamps and the leading torso edge to score crossings. A departing runner has zero completed laps. An unknown chest number leaves the temporary ID intact. Close finishes, ambiguous reads, and questionable lap assignments remain visible for review.
5. End stops accepting new race events, saves the available evidence and results, and resets live tracking. The camera connection remains active. Verify calibration and prepare the next race while awaiting a deliberate start.

The preview generates timed crossings from a small local fixture and records race history on the reviewing device. Corrections are race specific. Browser and native simulations have independent histories.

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

- Test how diagonal camera placement affects chest number readability and the physical finish plane before choosing the angle. Validate across lanes. Pose landmarks locate the torso region, while a separate contour estimate must find the leading edge.
- Evaluate on-device OCR using crops around shoulders and hips, sampling useful frames and comparing repeated readings. Test unreadable and duplicate numbers. ByteTrack handles nearby frames. Full-lap identity after a runner leaves view needs verified number evidence or an explicitly uncertain fallback.
- Benchmark capture with recording and analysis on the actual target phone. Track sustained FPS, dropped frames, close finishes, replay quality, OCR and laps, battery, heat, and crossing-to-dashboard latency. Check runtime, model weights, and dataset rights before distribution.
