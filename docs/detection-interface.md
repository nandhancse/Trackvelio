# On-device detection interface

The camera integrates through HTTPS in a future production deployment. Local development uses the same API over trusted local HTTP. The detector can be simulated, camera-based, RFID-based, or hybrid. The backend accepts observations through the same protocol and applies documented scoring rules.

## Authentication and race state

Pair the camera, then keep its 256-bit bearer token in device-private storage. Send `Authorization: Bearer <camera-token>` on HTTP requests. The token is scoped to the active session and camera device. On the browser WebSocket, send it once in the `authenticate` frame after opening `/ws/sessions/{session_id}/`. Keep bearer tokens out of URLs and logs.

Obtain the device ID from the pairing response. Fetch `GET /api/races/sessions/{session_id}/current/` to obtain the authoritative race ID, configuration, existing Start and End command IDs, and server time. Record the original capture time on the server-aligned UTC timeline and estimate the remaining clock error. Preserve that timestamp across retries.

## Submit crossing metadata

Send JSON to `POST /api/results/sessions/{session_id}/races/{race_id}/crossings/`. Use the active session ID and the race ID from the authenticated race state.

```json
{
  "id": "6c085e04-93f2-45f9-afd7-316490b3ba36",
  "device_id": "0e9bab99-95fb-4dec-90e1-56346e5cd96a",
  "runner_tracking_id": "camera-track-018",
  "chest_number": "018",
  "crossed_at": "2026-11-29T08:15:14.320Z",
  "clock_uncertainty_ms": 35,
  "checkpoint": "finish",
  "crossing_kind": "finish_plane",
  "passage_id": "162bfc7f-1c64-429f-b4b9-9e4a1be90cf3",
  "confidence": "0.9800",
  "source": "CAMERA_AI",
  "snapshot_expected": true,
  "captured_offline": false
}
```

| Field | Expected value |
| --- | --- |
| `id` | UUID that stays the same when retrying the same observation. |
| `device_id` | Optional UUID assertion. The backend resolves identity from the bearer and rejects a mismatch. |
| `runner_tracking_id` | A stable camera-local identifier up to 64 letters, digits, underscores, or hyphens. |
| `chest_number` | A string of up to eight digits or `null` for unknown. Leading zeros are preserved. |
| `crossed_at` | Original server-aligned capture timestamp with timezone offset. |
| `clock_uncertainty_ms` | Integer between 0 and 60,000, or `null` when unknown. |
| `checkpoint` | Lowercase checkpoint name. The current finish-plane checkpoint is `finish`. |
| `crossing_kind` | `finish_plane`, `departure`, `zone`, or `unclassified`. |
| `passage_id` | Camera-local UUID reused for observations of the same physical passage. A new physical return gets a different ID. |
| `confidence` | Decimal from 0 to 1 with up to four decimal places, or `null`. |
| `source` | `SIMULATED`, `CAMERA_AI`, `RFID`, or `HYBRID`. |
| `snapshot_expected` | Set true when a photo is expected separately. |
| `captured_offline` | Set true when using the last synchronized race state while disconnected. |

The server returns `201` for a saved observation and `200` for an identical retry. Its response includes `id`, `race_id`, `camera_id`, the original observation metadata, `received_at`, `estimated_elapsed_ms`, `snapshot_available`, and `timing_review`. Verify that the response IDs match the queued record before acknowledging it locally. An event UUID reused with a changed payload returns `409`. A rejected request retains its local evidence and should be made visible for review.

Only participating camera credentials can submit. The first paired authorized camera is the primary scoring camera for that race. Secondary camera observations can corroborate a uniquely matching primary passage. A departure or an RFID zone entry supplies evidence for review and earns zero finish-plane crossings. Timestamp uncertainty that crosses known race boundaries quarantines an offline observation from scoring. Out-of-window offline metadata can still be saved with `timing_review` and its photo can still be attached.

## Attach the snapshot

After metadata acknowledgment, send one original JPEG, PNG, or WebP file as multipart field `snapshot` to `POST /api/results/sessions/{session_id}/races/{race_id}/crossings/{id}/snapshot/`. The limit is 5 MiB, 4096 pixels per side, and 12 million pixels total. The response includes matching IDs and `snapshot_available: true`. Retrying the same bytes returns `200`. Attempting to replace the original returns `409`. Release the local photo bytes after the photo receipt is saved.

Keep metadata and photo retry state independently. Retry timeouts, lost receipts, throttling, and temporary server errors with capped exponential backoff and jitter. Keep the original event ID and date. Recover the authenticated race state before draining a queue. A late valid observation remains visible after End. The teacher can explicitly apply it with an audited reason. Existing placements stay fixed until that step.

## Simulated adapter and native requirements

The [simulated detection adapter](../apps/web/src/detectionAdapter.ts) produces the same JSON as future detectors. The browser uses it for crossing, departure, repeated-passage, and offline tests. Android has a debug simulator with a SQLite-backed outbox and authenticated foreground HTTP polling.

Native integration still needs the camera capture lifecycle, finish-plane calibration, sensor timestamps mapped to the server timeline, reliable clock uncertainty estimates, and authenticated native live commands and acknowledgments. The native code should keep stable track and passage IDs, store the unmodified original image until acknowledgment, and resume background delivery under Android lifecycle constraints. Runner identification and finish-plane validation must be measured on the target devices before using confirmed results for real races.
