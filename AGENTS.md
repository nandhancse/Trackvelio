# TrackVelio project guidance

## Current milestone

- The implementation brief supersedes the earlier laptop inference and browser-first designs. Build and review Phases 0–3 with clearly labelled simulations for pairing, camera calibration, races, chest numbers, laps, and evidence.
- The native Android app has **Camera** and **Race Controller** modes. The landing site can open an optional browser controller directly through `?connect=1`. Roles and web pairing open without an account.
- Camera integration, networking, AI inference, OCR, and deployment follow frontend review and explicit approval. Keep the Android app, web app, backend, and model evaluation separate. Keep recordings, real participant images, model artifacts, and credentials out of the tracked tree.

## Product rules

- Two ordinary smartphones cover the main workflow. The camera phone owns capture, calibration, inference, tracking, chest number recognition, lap counting, finish ranking, local recording, and offline results. The controller sends commands and displays status, results, and requested evidence. Continuous video stays on the camera phone. A laptop, cloud GPU, and backend are optional.
- Start pairing in Camera mode. Display the six-digit code, native pairing QR, and web link with **Copy Link** and **Share Link**. The native controller scans the Camera screen's QR. The optional browser can submit the camera code or display its own challenge QR for Camera mode to scan. In a future real implementation, both paths converge on confirmation and secure session authorization. Keep connections active across race resets.
- Use the approved monochrome palette (`#F7F7F5`, white, `#171717`, neutral gray), bold italic Barlow for branding, and tabular numerals for timing. Keep the site to the five approved sections. Use full-screen native navigation and place history access in the dashboard header.
- Gate Start on camera readiness. Start is a deliberate teacher/referee command. End saves results and evidence to history, clears active race state and prepares the next race without starting it. Separate race timing from delivery latency.
- For lap races, make track length and required line crossings editable. Exclude initial departure and account for staggered and partial first laps. Keep a temporary ID when the chest number is unknown and flag ambiguity for review. Allow authorized corrections. Avoid requiring athlete registration, names or faces.
- Use the leading torso edge and camera timestamps when AI work begins. Retain the Android phone's timestamp and identity uncertainty in evidence records. Benchmark exact models, runtime performance, and licenses before selecting weights or distributing the app.

## Development practices

- Use `npm.cmd ci` and `npm.cmd run build` in `apps/web`. Use the checked-in Gradle wrapper and the documented JDK/SDK for `apps/android`.
- Explain important technical decisions in plain English. Record architecture and implementation assumptions in `docs/`.
- Vercel, Railway, and the proposed domain `trackvelio.com` are future options. The Railway balance is the user's responsibility.
