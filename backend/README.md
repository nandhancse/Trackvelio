# TrackVelio backend

The local API and WebSocket service support one teacher dashboard and multiple cameras per session. Each device has its own bearer token. Six-digit pairing codes expire after five minutes and are consumed on successful pairing.

## Run on this laptop

From the project root in PowerShell, install the pinned packages, apply the migration, and run the tests.

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py test
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000 --noreload
```

Daphne provides `runserver` and loads the Channels ASGI application. SQLite stores local sessions and devices in the ignored `backend/db.sqlite3` file. The in-memory channel layer shares events within one Daphne process. [Channels setup](https://channels.readthedocs.io/en/stable/installation.html) · [In-memory channel layer](https://channels.readthedocs.io/en/stable/topics/channel_layers.html#in-memory-channel-layer).

## Pair across internet connections

Serve the built teacher dashboard, REST API, and WebSockets on the same HTTPS address. A different HTTPS reverse proxy can use the same settings module with `TRACKVELIO_PUBLIC_HOST` and `TRACKVELIO_SECRET_KEY`. Point that proxy to a single Daphne process and forward WebSocket upgrades.

In TrackVelio Android v1.0.1 or later, save the HTTPS address in **Server Settings**, then open **Camera Mode**. The teacher opens the dashboard address with `/?connect=1`, scans the camera’s QR, or enters the six-digit code. The QR contains the pairing code in a URL fragment. Pairing exchanges the code once for a teacher credential over HTTPS. The camera and teacher can use separate internet connections. Camera processing stays on the Android device.

After deploying, confirm `/api/health/` returns `{"status":"ok"}` before pairing.

### Railway

Deploy one service from the repository root. Railway detects the [Dockerfile](../Dockerfile), which builds the web dashboard and starts Daphne after applying migrations. Give the service a generated public domain on port 8000, set `PORT=8000` and a randomly generated `TRACKVELIO_SECRET_KEY`, and mount a persistent volume at `/data`. Keep one service replica because live messages use the in-memory Channels layer. TrackVelio stores SQLite and private evidence on the mounted volume. [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles) · [Railway volumes](https://docs.railway.com/volumes)

### Render preview

Select the branch containing the [Render Blueprint](../render.yaml) and use the generated `onrender.com` address. Render supplies the hostname and creates a secret. The free service sleeps when idle and discards its SQLite database and photos when the service stops or redeploys. [Render free service limits](https://render.com/docs/free#free-web-services)

## Call the API

Run these requests from a second PowerShell window while the server is running.

```powershell
$baseUrl = 'http://127.0.0.1:8000'
Invoke-RestMethod "$baseUrl/api/health/"

$session = Invoke-RestMethod "$baseUrl/api/devices/sessions/" -Method Post `
    -ContentType 'application/json' -Body '{}'
$session.connection_code

$body = @{ connection_code = $session.connection_code } | ConvertTo-Json
$controller = Invoke-RestMethod "$baseUrl/api/devices/pair/" -Method Post `
    -ContentType 'application/json' -Body $body

$controllerHeaders = @{ Authorization = "Bearer $($controller.controller_token)" }
Invoke-RestMethod "$baseUrl/api/devices/sessions/$($session.session_id)/" -Headers $controllerHeaders
```

**GET `/api/health/`** returns `200 OK` and confirms the HTTP server responds.

```json
{"status": "ok"}
```

**POST `/api/devices/sessions/`** returns `201 Created`. The server sets every field. An empty request or an empty JSON object is accepted. The response below uses a placeholder for the session token.

```json
{
  "session_id": "b562d066-c306-458d-80e6-52e1b08be41a",
  "connection_code": "004281",
  "status": "waiting",
  "created_at": "2026-11-27T10:00:00Z",
  "code_expires_at": "2026-11-27T10:05:00Z",
  "is_active": true,
  "session_token": "<returned once at creation>"
}
```

**POST `/api/devices/pair/`** accepts `{"connection_code":"004281"}` and returns `200 OK` on success. The code must be a string to preserve leading zeros. The response returns the controller token once.

```json
{
  "session_id": "b562d066-c306-458d-80e6-52e1b08be41a",
  "connection_code": null,
  "status": "paired",
  "created_at": "2026-11-27T10:00:00Z",
  "code_expires_at": "2026-11-27T10:05:00Z",
  "is_active": true,
  "controller_id": "08e50656-1863-4a25-a54d-ce1405b17750",
  "controller_token": "<returned once at pairing>"
}
```

| HTTP status | Error code | Meaning |
| --- | --- | --- |
| `400` | `invalid_format` | Supply exactly six ASCII digits as a string. |
| `404` | `invalid_code` | No session matches the code. |
| `410` | `code_expired` | The code reached its deadline. |
| `409` | `code_used` | The code already paired a controller. |
| `409` | `session_unavailable` | The session is inactive. |
| `429` | `rate_limited` | Retry after the number of seconds in the `Retry-After` header. |

The limit is 10 well-formed pairing attempts per minute per direct client address and 120 overall. SQLite stores the counts so simultaneous requests share the same limits. Django uses the direct peer address, so browsers going through the same Vite proxy share its per-client allowance.

**GET `/api/devices/sessions/{id}/`** accepts the device token in the `Authorization` header. The response includes the original session fields, `active_session_id`, and the authenticated device's public details. An authorized pairing stays active after the code deadline. An unpaired session becomes `expired` at the deadline.

```json
{
  "session_id": "b562d066-c306-458d-80e6-52e1b08be41a",
  "connection_code": null,
  "status": "expired",
  "created_at": "2026-11-27T10:00:00Z",
  "code_expires_at": "2026-11-27T10:05:00Z",
  "is_active": false
}
```

The detail endpoint returns `401` for a missing or malformed bearer header and `404` for an unknown session or a credential from another session. SQLite stores only SHA-256 digests of the credentials. Session and pairing responses send `Cache-Control: no-store`.

**POST `/api/devices/sessions/{id}/cameras/`** accepts the fresh camera's `{"connection_code":"004281"}` with the target session's controller bearer token. It returns the active session ID and the added camera's public details. The camera can read its original setup URL with its own credential to discover the active session ID. The original code is consumed, and a source already paired to another controller is rejected.

## Test three browser instances

Start Daphne on port 8000 and the web app with `npm.cmd run dev` in `apps/web`.

1. Open `http://127.0.0.1:5173/?camera=1` in each of two separate browser instances. Each creates its own setup code and QR.
2. In the teacher browser, open `http://127.0.0.1:5173/?connect=1` and pair with the first camera's code. The first device becomes **Camera 01**.
3. Select the camera count in the teacher dashboard header, choose **Add Camera**, and enter the second code. **Scan QR Code** in that popup can read a photo or screenshot of the second camera's QR. The device appears as **Camera 02**.
4. Use **Send test to all** to get an acknowledgment from each online camera. Use a camera's **Send test** button to target that camera. Try **Disconnect camera** and **Reconnect camera** on one camera tab while the other stays online.

The browser saves the camera or controller grant in tab storage and verifies it with Django after a reload. Each role uses an independent grant. **Leave session** clears the teacher grant. **Create new code** replaces the browser camera grant.

For browser testing on private Wi-Fi, set `TRACKVELIO_ALLOWED_HOSTS` to the laptop's Wi-Fi IPv4 address before starting Daphne, and run Vite with `npm.cmd run dev -- --host $lanIp` using the same address. Open `http://<laptop-wifi-ip>:5173/` on every device. Vite forwards HTTP and WebSocket requests to Daphne on loopback.

## WebSocket protocol

Connect to `/ws/sessions/{active_session_id}/`. Send `{"type":"authenticate","token":"<device bearer token>"}` as the first frame within five seconds. The session UUID chooses the destination. The device token proves membership in that active session. Successful authentication returns `session.updated` with the device list. Failed authentication closes with code `4401`.

| Event | Direction and purpose |
| --- | --- |
| `session.updated` | Server sends the device list on authentication and when a camera is added. |
| `device.connected`, `device.disconnected` | Server announces when a device's first socket opens or its last socket closes. |
| `heartbeat` | Client pings at the interval announced in `session.updated`. A camera may include `queue: {"pending":2,"failed":0}`. The server responds and sends authoritative race state. |
| `device.status` | Server shares an online device's updated last-seen time. |
| `test.message` | Controller sends `text` and an optional `target_device_id`. An omitted or null target broadcasts to the camera group. The teacher also gets a send receipt. |
| `test.acknowledged` | Camera sends `reply_to` with a delivered test's message ID. The server forwards the acknowledgment to the controller. |

Server events identify their originating device, session, and unique message ID. Channels groups scope status to the session, broadcasts to the session's cameras, and directed messages to the chosen device. Test messages are live-only. Race commands and acknowledgments are stored in SQLite.

## Race API

Use the active session UUID in `/api/races/sessions/{session_id}/` and send the device token in the `Authorization: Bearer` header. Read endpoints accept either paired role. Writing requires the teacher controller token.

| Method and path relative to the session URL | Purpose |
| --- | --- |
| `POST /` | Configure one race and record the participating cameras. |
| `GET /current/` | Read the current race, latest completed race, and server time. |
| `GET /history/` | List completed races, newest first. |
| `POST /{race_id}/start/` | Start the configured race and send its start command. |
| `POST /{race_id}/end/` | End the running race and send its end command. |

A single-finish race uses `{"race_type":"single","distance_m":100}`. A 1500 m race on a 400 m track can use `{"race_type":"laps","distance_m":1500,"track_length_m":400,"crossings_required":4,"first_crossing_m":300}`. The first counted crossing is 300 m from the start, followed by three full laps. For a shared start and finish, enter one full track length as the first counted distance and exclude departure. For staggered courses without a shared first crossing distance, omit `first_crossing_m` and enter the required count based on the course.

Start and End take an empty body and return the race record plus a current-state snapshot. Retrying either action for the same race preserves the original command ID and timestamp. A different setup while a race is configured or running, End before Start, or Start while the primary timing camera is offline returns `409`. The participant list is fixed when a race is configured. Ending a race keeps the pairing active for the next one.

| WebSocket event | Direction and purpose |
| --- | --- |
| `race.configured` | Server shares the new setup with the session. |
| `race.start`, `race.end` | Server sends the race ID, command ID, issue time, and deadline to each participating camera. |
| `race.started_ack`, `race.ended_ack` | The camera sends the race ID and command ID. The server records the acknowledgment against that device and forwards it to the teacher. |
| `race.updated` | Server shares snapshots after transitions and acknowledgments, and on authentication and heartbeat. |
| `race.recovered` | A camera confirms reconciliation with authoritative Start or End using the existing race ID and command ID. The original acknowledgment and deadline remain in the record. |

Each camera has 15 seconds from command issuance to acknowledge. A reconnecting camera can receive its outstanding command again with the same ID while it remains valid. An End supersedes a still-pending Start. An expired or missing acknowledgment remains visible per camera. The displayed duration measures the interval between server Start and End. It does not measure athlete finish times or certify synchronization accuracy.

## Crossing observations and photographs

Use `/api/results/sessions/{session_id}/races/{race_id}/crossings/` with the device bearer token.

| Request | Access and behavior |
| --- | --- |
| `POST /crossings/` | A participating camera submits an observation. The first submission returns `201`. An identical retry with the same UUID returns `200`. Reusing a UUID for a different observation returns `409`. |
| `GET /crossings/` | The session teacher sees all observations for the race. A participating camera sees its own observations. |
| `POST /crossings/{event_id}/snapshot/` | The originating camera sends one file in the multipart `snapshot` field. Retrying the same bytes is safe. The saved original is immutable. |
| `GET /crossings/{event_id}/snapshot/` | The teacher or originating camera receives the original photo through an authenticated request. |

The paths in the table include `crossings/` and follow `/api/results/sessions/{session_id}/races/{race_id}`. A camera supplies `id`, `runner_tracking_id`, `crossed_at` with a UTC offset, and `source`. Optional fields are `chest_number` as text, `confidence` from zero to one, `snapshot_expected`, and `review_required`. An unknown chest number is stored as `null` and flagged for review. Use the original observation time when retrying after End. The server accepts delayed delivery if the crossing occurred between Start and End, and records reception time independently. Estimated elapsed time uses the original observation time and server Start.

Photos must decode as single-frame JPEG, PNG, or WebP. Limits are 5 MiB, 4096 pixels per side, and 12 million pixels total. The original bytes live under the Git-ignored `backend/private-evidence/` directory. There is no public media route. Observation responses and socket messages report photo availability. Each image is requested separately over authenticated HTTP.

`crossing.created` announces a saved observation to the teacher group. Attaching a photo sends `snapshot.available` and `crossing.updated`. Each notification carries race, event, and camera IDs, the chest number, the original timestamp, and photo availability. The database commit completes before notifications are sent. The dashboard reloads observations from SQLite-backed history on refresh and after a socket reconnect.

For a local walkthrough, pair two browser cameras and start a race from Teacher Dashboard. On either paired camera page, **Development simulation** can submit runner 018, another runner, or an unreadable number. After a submission, **Upload sample photograph** attaches the project’s illustrative photo and **Resubmit same event** exercises the retry path. Production builds omit the simulation. Camera observations remain available separately, including when two cameras report the same chest number.

## Standings and review

- The first paired camera is the primary finish-line camera for the race. Secondary cameras can corroborate its passages. The dashboard identifies the primary camera.
- For scoring, send `crossing_kind: "finish_plane"`, `checkpoint: "finish"`, a camera-local `passage_id` that stays stable for every report of the same physical passage, and the original capture time on the race timeline. Send the estimated clock error in `clock_uncertainty_ms` and the detection confidence in `confidence`. A shared-line departure uses `crossing_kind: "departure"`. Legacy observations without passage information remain evidence for review.
- A sprint counts the first accepted passage per primary track. A lap race counts the configured number of return crossings. The minimum return interval defaults to two seconds and can be changed during lap setup. A short return interval flags the lap count. A repeated passage ID keeps overlapping reports from adding a crossing even when the original timestamps differ. The first split starts at the race start and may cover a partial lap.
- The backend keeps tracking IDs local to each camera. Secondary corroboration requires a unique primary match by chest number, checkpoint and capture time. Both reports need at least 0.90 identity confidence and at most 100 ms of declared clock uncertainty. The matching window adds the two uncertainty estimates to a 100 ms margin. Unmatched secondary reports remain available for review.
- Places are provisional while the race runs. When capture-time uncertainty windows overlap, the affected finishers share an unresolved order. End saves the standings, confirms eligible finishers, and labels unfinished or unresolved participants. Detector-reported clock uncertainty is used for these decisions.

The teacher uses `GET /api/results/sessions/{session_id}/races/{race_id}/standings/` to read the projection. The same URL accepts two teacher-only corrections. Send `{"action":"identify","participant_id":"<uuid>","chest_number":"018","reason":"Checked the original photo."}` to correct a chest number. A null chest number marks it unknown. Send `{"action":"apply_delayed","reason":"Reviewed late captures."}` to explicitly include delayed observations in an ended race. Both actions store before-and-after standings and the teacher, time, and reason. Until delayed evidence is applied, the saved standings stay fixed and late events and photos remain visible in **Crossing observations**.

The session's teacher group receives `participant.detected`, `crossing.confirmed`, `lap.updated`, `result.created`, `result.updated`, `result.review_required`, and `race.results_updated` after the SQLite transaction commits. The dashboard reloads the affected race's saved standings. Each observation, including corroborating or uncertain reports, keeps its original photo reference.

## Recovery

The browser reconnects with the same device token using exponential backoff and jitter. Each authenticated socket receives the current race and latest ended race after the device roster. The camera waits for that state before transferring its IndexedDB queue. Teacher refresh restores results, evidence, and elapsed time from the persisted race start.

An individual camera is marked unstable when heartbeats fall behind, then disconnected at the timeout. The roster reports authenticated connections, last seen, last successful evidence upload, and the camera's most recently reported queue count. Django records intervals when monitoring could not be verified, including gaps across a backend restart. An expired Start or End command can be reconciled with the saved state. The original missed acknowledgment remains visible.

The browser stores up to 500 events and 50 MiB of attached photo blobs per origin. Metadata and photos retry independently up to five times. Permanent rejections and exhausted retries keep the evidence on the device and show a retry control in development mode. Only acknowledged queue entries can be retired to make room. Delayed offline timestamps outside the race window, or with uncertainty overlapping a known boundary, are stored for review and excluded from standings. [Detector request contract](../docs/detection-interface.md)

## Security and configuration

- Device tokens carry 256 bits of randomness. SQLite stores their digests and tracks expiry and revocation. A device UUID or pairing code alone grants no membership. Pairing codes expire in five minutes and can be consumed once. Failed pairing attempts are rate limited with per-address and global SQLite counters.
- An authenticated teacher can send `POST /api/devices/sessions/{session_id}/devices/{device_id}/revoke/` with `{}`. The camera's current sockets close and later reconnects are denied. Revoking the teacher closes that session and revokes all device credentials. End a running race before closing its session. Race and evidence records are retained.
- Vite proxies REST and WebSockets on the browser's origin. The API has no cross-origin CORS allowance and authenticates requests through explicit bearer headers. Cookie-based CSRF protection applies when an application authenticates with browser cookies. Channels checks the exact WebSocket origin before authentication. Daphne's access log omits query strings and redacts bearer-shaped path segments. [Channels origin security](https://channels.readthedocs.io/en/stable/topics/security.html)
- Evidence retrieval is authenticated and private. Cameras can fetch their own photos and the authorized teacher can fetch photos for the race. Uploads validate file format, size, pixel count, and dimensions. Use trusted private Wi-Fi with test data for plain-HTTP development.

| Environment variable | Default or purpose |
| --- | --- |
| `TRACKVELIO_ALLOWED_HOSTS` | Additional space-separated Django hosts. Loopback and localhost are allowed by default. |
| `TRACKVELIO_WS_ORIGINS` | Space-separated exact origins. Defaults to HTTP on port 5173 for the allowed hosts. Override for another scheme or port. |
| `TRACKVELIO_SECRET_KEY` | Optional Django secret provided in the process environment. The local fallback is randomly generated on startup. |
| `TRACKVELIO_CREDENTIAL_DAYS` | 30 days for newly issued device credentials. An expired grant requires a fresh pairing workflow. |
| `TRACKVELIO_HEARTBEAT_SECONDS` | 5 seconds. |
| `TRACKVELIO_UNSTABLE_SECONDS` | 12 seconds. |
| `TRACKVELIO_CONNECTION_TIMEOUT_SECONDS` | 25 seconds. |
| `TRACKVELIO_DB_PATH` | Local SQLite path. Defaults to `backend/db.sqlite3`. |
| `TRACKVELIO_MEDIA_ROOT` | Local private media directory. Defaults to `backend/private-evidence/`. |
| `TRACKVELIO_API_TARGET` | Vite proxy target. Defaults to `http://127.0.0.1:8000`. |

SQLite uses short immediate write transactions for pairing, races and scoring. Unique constraints protect active races, primary controllers, and event IDs. SQLite serializes writers and can hit its lock timeout under load. The Channels layer only relays live messages within one Daphne process. Race configuration, command IDs, evidence, monitoring gaps and results are in SQLite or private file storage and survive restart. Back up both before migrating a shared test dataset. Use `manage.py migrate` and `manage.py makemigrations --check --dry-run` to verify schema state.

## Pair from Android

On an Android build configured for pairing, open **Camera** to create a session and display its code. Submit that code in the browser or in **Race Controller** on the second phone. In Camera mode, tap **Check connection** to confirm the pairing and open the existing calibration preview. [Android configuration](../apps/android/README.md#pair-with-a-local-backend).

Android uses the existing REST pairing flow. The debug camera can record simulated crossings to a SQLite outbox and upload by authenticated HTTP while the camera preview is open. Browser Camera Mode and Teacher Dashboard provide the live WebSocket command workflow. Local browser simulations are available at `?connect=1&demo=1`.

## Reach the API from a phone on the same Wi-Fi

1. Connect the laptop and phone to the same private Wi-Fi. Run `ipconfig` on the laptop and find the IPv4 address under the wireless adapter.
2. Stop the loopback server with Ctrl+C. In the `backend` directory, substitute the laptop's Wi-Fi IP in these commands.

   ```powershell
   $lanIp = '192.168.1.23'
   $env:TRACKVELIO_ALLOWED_HOSTS = $lanIp
   .\.venv\Scripts\python.exe manage.py runserver 0.0.0.0:8000
   ```

3. Open `http://192.168.1.23:8000/api/health/` in the phone's browser, again using your laptop's IP. A phone HTTP client can use the same base URL to send POST requests and the bearer header.

If the laptop can open the LAN URL and the phone cannot, check Windows Firewall access to TCP port 8000 on the Private profile and whether the Wi-Fi isolates devices. This development server uses plain HTTP, so use test sessions on a trusted private network.

## Read the code

| File | Responsibility |
| --- | --- |
| [manage.py](manage.py) | Entrypoint for Django commands such as `migrate`, `test`, and `runserver`. |
| [requirements.txt](requirements.txt) | Versions of Django, REST Framework, Channels, and Daphne. |
| [settings.py](trackvelio_backend/settings.py) | Registers frameworks, sets up SQLite and JSON responses, and controls which host addresses Django accepts. |
| [asgi.py](trackvelio_backend/asgi.py) | Sends HTTP requests to Django and WebSocket connections through an origin check to Channels. |
| [routing.py](devices/routing.py) | Maps a session WebSocket URL to the consumer. |
| [consumers.py](devices/consumers.py) | Authenticates devices, tracks presence, routes test messages, and forwards race acknowledgments and reconnect state. |
| [realtime.py](devices/realtime.py) | Defines group names and stamps server events with session, device, and message IDs. |
| [Project urls.py](trackvelio_backend/urls.py) | Connects the health route and delegates `/api/devices/` to the devices app. |
| [Devices urls.py](devices/urls.py) | Connects creation, pairing, and UUID-based detail routes. |
| [models.py](devices/models.py) | Stores camera sessions, controller associations, and attempt counts. Immediate SQLite transactions keep code allocation and pairing safe under concurrent requests. |
| [serializers.py](devices/serializers.py) | Validates the submitted code and hides used or expired codes in responses. |
| [views.py](devices/views.py) | Checks credentials, applies rate limits, and translates outcomes into HTTP responses. |
| [Initial migration](devices/migrations/0001_initial.py) | Creates the table and the unique constraint for active codes. |
| [Pairing migration](devices/migrations/0002_controllerdevice_pairingratebucket_and_more.py) | Adds controller associations, rate-limit counts, and the updated code constraint. |
| [Device migration](devices/migrations/0003_session_devices.py) | Keeps existing sessions and controller IDs, carries forward both credential digests, and adds device membership. |
| [tests.py](devices/tests.py) | Covers expiry, access control, request limits, and two simultaneous claims against file-backed SQLite. |
| [test_realtime.py](devices/test_realtime.py) | Covers live authorization, presence, broadcasting, directed delivery, and acknowledgments. |
| [Race models](races/models.py) | Store race setup, lifecycle timestamps, command IDs, and each camera's acknowledgment timestamps. |
| [Race serializers](races/serializers.py) | Validate course settings and describe each camera's acknowledgment state. |
| [Race services](races/services.py) | Commit state changes, keep retries safe, and look up commands a camera can still acknowledge. |
| [Race views](races/views.py) | Check the device token and role, return race data, and publish committed commands. |
| [Race URLs](races/urls.py) | Map the race API endpoints. |
| [Race migration](races/migrations/0001_initial.py) | Adds race and participant tables without modifying existing sessions or devices. |
| [Race tests](races/tests.py) | Cover course geometry, authorization, timeouts, history, and concurrent command retries against SQLite. |
| [Crossing models](results/models.py) | Store the observation, original and reception times, camera, and private snapshot reference. |
| [Crossing serializers](results/serializers.py) | Validate inputs and return observation metadata without private storage paths. |
| [Crossing services](results/services.py) | Handle safe event retries, race time checks, image validation, and original-file storage. |
| [Crossing views](results/views.py) | Authorize event and photo requests and notify the teacher after commit. |
| [Crossing URLs](results/urls.py) | Map the crossing and snapshot endpoints. |
| [Scoring service](results/scoring.py) | Replays accepted evidence in capture order, derives lap splits and places, identifies corroboration, and audits teacher changes. |
| [Scoring tests](results/test_scoring.py) | Cover sprint and lap scoring, uncertainty, review permissions, and concurrent retries. |

See the [architecture notes](../docs/architecture.md#backend-pairing) for the code lifecycle.
