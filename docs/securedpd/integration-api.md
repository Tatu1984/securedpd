# SecuredPD integration API

For devices and connected systems: ALPR gates, door controllers, cameras / VMS, HRMS and SIEM.

## Connect a real service (checklist)

1. In SecuredPD, open **Settings → API keys** and create one key per service, with only its scope:

   | Service | Scope | Where the key goes |
   |---|---|---|
   | AI pipeline (`ai-pipeline/`) | `cameras:write` | `SPD_API_KEY` |
   | Gate agent (`ai-pipeline/gate.py`) | `gates:write` | `SPD_GATE_API_KEY` |
   | MQTT translator, feature-matching (`metro-integration/`) | `cameras:write` | `SPD_API_KEY` |
   | Node-RED (`metro-integration/node-red`) | `cameras:read` + `cameras:write` | env `SPD_API_KEY` (sent as `x-api-key`) |
   | Edge agent (`edge-agent/`) | `video:write` | `apiKey:` in its config (or a camera's `token:`) |
   | Prometheus (`metro-integration/prometheus`) | `metrics:read` | the `credentials_file` |
   | HRMS sync | `employees:write` | its HTTP `Authorization` header |
   | SIEM | `audit:read` | its HTTP `Authorization` header |

   The secret is shown once. Copy it straight into the service's config.
2. Point the service at SecuredPD: `API_ENDPOINT=https://<site>/api/v1/ingest/detection` for the pipeline and
   translator, or `portalBaseUrl: https://<site>` for the edge agent.
3. Use **SecuredPD camera ids** (`cam-02`, …; see Cameras, or `GET /api/v1/export/cameras`): in `CAMERA_IDS`,
   the translator's `topic_mappings`, and the edge agent's `streamKey`.
4. Check it arrived: the camera shows **Last frame: just now** (detections), or a **LIVE · EDGE** tile (video).
   The key's **Last used** updates in Settings → API keys.
5. Errors: `401` the key is wrong or revoked · `403` the key lacks the scope · `422` names the bad field
   (usually an unknown camera id).
6. To retire a service, revoke its key. It stops working on its next call.



Create a key in **Settings → API keys** with only the scopes it needs. The secret (`spd_live_…`) is shown
once; SecuredPD keeps only its SHA-256. Send it on every call:

```
Authorization: Bearer spd_live_…
```

(`x-api-key: spd_live_…` is accepted too, for tools that can only set a plain header, such as Node-RED.)

Revoking a key takes effect on the next call. Each key is limited to 1,200 requests a minute. Events run as
`SecuredPD · integration (<key name>)` and are recorded in the audit trail like any other action.

| Scope | Allows |
|---|---|
| `gates:write` | `POST /api/v1/ingest/gate-read`, `POST /api/v1/ingest/gate-capture` |
| `access:decide` | `POST /api/v1/ingest/door-decision` |
| `cameras:write` | `POST /api/v1/ingest/detection`, `POST /api/v1/ingest/face-sighting`, `POST /api/v1/ingest/camera-health` |
| `video:write` | `PUT/POST/DELETE /api/v1/ingest/video/<cameraId>/<file>` (edge agent) |
| `cameras:read` | `GET /api/v1/export/cameras` |
| `metrics:read` | `GET /api/v1/export/metrics` |
| `employees:write` | `POST /api/v1/ingest/hrms/employees` |
| `audit:read` | `GET /api/v1/export/audit` |

Errors: `401` missing, unknown or revoked key · `403` missing scope or rate limit · `422` invalid body
(`issues` lists each field).

## Endpoints

### `POST /api/v1/ingest/gate-read`: plate and occupants at a vehicle gate
```json
{ "plate": "WB 02 AB 1234", "plateConfidence": 0.95, "gateId": "ap-g-2-1", "direction": "in",
  "occupants": [{ "seat": "driver", "personId": "emp-011", "visitId": null, "confidence": 0.94, "quality": 0.9, "status": "verified" }] }
```
Returns the vehicle session with the decision (`allowed`, `manual_review`, `denied`), the reasons and any bay assigned.

### `POST /api/v1/ingest/gate-capture`: a car at the gate, with real faces
```json
{ "gateId": "ap-g-2-1", "plate": { "text": "AP5BE3663", "confidence": 0.93 },
  "faces": [{ "seat": "driver", "embedding": [128 numbers], "quality": 0.91, "liveness": 0.97, "crop": "<base64 JPEG, optional>" }] }
```
What the gate agent sends. `embedding` is a SFace face embedding from the face service. SecuredPD matches it
against its encrypted enrolled templates and classifies each face:
- **verified:** match at or above the face-match threshold, with quality and liveness passing.
- **low confidence:** matched, but liveness or quality failed (the reason is shown), or only a weak resemblance.
- **unknown:** no match.

Then the usual gate decision runs. Send `crop` (112×112 JPEG) only for faces that are not clearly good; it is
kept encrypted for the officer's review and deleted when they decide, or after 30 days. The response gives
`{ sessionId, plate, status, reasons, bay }`. It never says who matched.

### `POST /api/v1/ingest/door-decision`: should this door open for this person?
```json
{ "accessPointId": "ap-ta-vlt-1", "personId": "emp-050" }
```
Returns `{ "allow": false, "reason": "No rule grants this person access to this zone", "zone": "Treasury Vault" }`.
An allowed entry also updates the person's location (just inside that door).

### `POST /api/v1/ingest/detection`: AI pipeline, MQTT translator and Node-RED events
One event, or `{ "events": [ … ] }` with up to 200:
```json
{ "cameraId": "cam-02", "eventType": "VEHICLE_DETECTED", "objectType": "vehicle", "confidence": 0.82,
  "bbox": { "x": 0.1, "y": 0.2, "width": 0.2, "height": 0.3 }, "trackingId": "17", "vehicleType": "car" }
```
`eventType`: `VEHICLE_DETECTED`, `VEHICLE_ENTERED_SLOT`, `VEHICLE_LEFT_SLOT`, `SLOT_OCCUPIED`, `SLOT_VACATED`,
`LICENSE_PLATE_READ`, `ANOMALY_DETECTED`. `bbox` is in fractions of the frame. Optional fields are left out,
not sent as `null`. `cameraId` is the SecuredPD camera id.
- `LICENSE_PLATE_READ` (with `licensePlate`) from a camera at a gate becomes a gate read: a decision, a bay
  and an audit record, once per plate per gate per minute.
- `ANOMALY_DETECTED` opens an incident, at most one per camera every 5 minutes.
- Every event marks the camera as sending frames. Vehicle and slot events are counted.

Returns `{ accepted, seen, gateReads, incidents, errors }`. `errors` lists events for unknown cameras.

### `PUT /api/v1/ingest/video/<cameraId>/<file>`: live video from the edge agent
ffmpeg uploads an HLS playlist (`index.m3u8`) and its segments (`.ts`, `.m4s`, `.mp4`, 25 MB max each).
`POST` is accepted too, and `DELETE` removes old segments. A playlist upload marks the camera live and online.
Signed-in console users whose role may see cameras watch it at `/api/v1/media/<cameraId>/index.m3u8`; the
camera tiles play it automatically while it keeps arriving. In the edge agent, set `portalBaseUrl` and
`apiKey`, and use the SecuredPD camera id as each camera's `streamKey`.

### `POST /api/v1/ingest/face-sighting`: a face seen by a camera
```json
{ "cameraId": "cam-16", "personId": "emp-050", "confidence": 0.93 }
```
`personId: null` for an unrecognised face. Above the face-match threshold the person is located near the
camera; a person without clearance, or an unknown face in a restricted area, opens an incident (one per
camera every 5 minutes).

### `POST /api/v1/ingest/camera-health`
```json
{ "cameraId": "cam-05", "status": "obstructed", "reason": "Lens covered" }
```
`status`: `online`, `offline`, `degraded`, `obstructed`. A change is audited, and faults alert Security.

### `POST /api/v1/ingest/hrms/employees`: up to 500 employees per call
```json
{ "employees": [{ "empId": "HQ9001", "name": "Riya Sen", "email": "riya.sen@hqcampus.in", "phone": "+91…",
  "departmentCode": "FIN", "designation": "Analyst", "status": "active", "managerEmpId": "HQ0042" }] }
```
New people get the basic `employee` role (platform roles are managed in SecuredPD). Changes apply field by
field. `terminated` or `suspended` revokes the person's phones and ends their sessions at once. Returns
counts and the rows rejected, with reasons.

### `GET /api/v1/export/cameras`: camera list
A JSON array of `{ id, name, kind, status, location, zoneId, zone, accessPointId, analytics, slots }`, sorted by
id. No stream addresses or credentials. Node-RED maps Metro camera indexes 1, 2, … onto this order.

### `GET /api/v1/export/metrics`: Prometheus metrics
Prometheus text format: people and visitors on site, presence by confidence, open incidents by severity,
cameras and doors by status, vehicle decisions, active sessions, open risks, and audit-trail size.
`metro-integration/prometheus/prometheus.yml` scrapes it; Grafana reads Prometheus.

### `GET /api/v1/export/audit?after=<seq>&limit=500[&format=cef]`: SIEM feed
Audit records after `seq`, oldest first, at most 1,000 per call. JSON:
`{ "records": [...], "next": 1234, "more": true }`. Poll again with `after=next`. Each record carries `hash` and
`prevHash`, so the receiver can check the chain: each `prevHash` equals the previous record's `hash`. With
`format=cef` the body is one CEF line per record, and the `x-next-after` and `x-more` headers carry the cursor.

## Bulk face enrolment and vehicle register

| Endpoint | Scope | Body |
|---|---|---|
| `POST /api/v1/ingest/biometrics/enrol` | `biometrics:write` | `{ empId, consent: true, images: [base64 JPEG/PNG × 3–8] }` — same checks as camera enrolment (quality, liveness, same person, duplicate identity); returns per-photo scores |
| `POST /api/v1/ingest/vehicles` | `vehicles:write` | `{ vehicles: [{ plate, make, model, color, kind, ownerEmpIds, status, statusReason?, validTill, schedule }] }` — upsert by plate, up to 200 |

## Gate demo dataset (POC)

`scripts/demo-dataset/build.py` builds 16 employees (faces from LFW, made-up names), 17 vehicles (real gate-footage plates + synthetic HSRP plates, each verified by ALPR), 4 strangers and 10 gate scenarios in `~/sparking-demo/datasets/securedpd-demo`. `scripts/demo-dataset/load.py` loads it through the endpoints above (key `SPD_DATASET_API_KEY` in .env, created on first run). The gate check page (http://127.0.0.1:8092) lists the scenarios with one-click Run.

## Gate cameras page (POC)

Vehicles → Gate cameras (`/vehicles/gate-cameras`): instead of live video, an officer with full rights on Manual gate decisions or Vehicles & parking uploads one gate-camera image (plate) and, optionally, one driver-camera image (face) per car, or picks a demo capture / demo scenario. Server route `POST /api/v1/gate-camera/capture` (session auth) reads them with the local ALPR (`ALPR_URL`, default http://127.0.0.1:8090) and face services and runs the normal gate decision; `GET /api/v1/gate-camera/samples` serves the demo dataset (`DATASET_DIR`).

## Camera snapshots (POC, Phase 2)

Cameras → Snapshots (`/cameras/snapshots`, roles with full Live monitoring or Cameras & workstations).
`POST /api/v1/camera-snapshot/analyze` (session auth) `{ cameraId, image: dataURL, credentials: number | null }`
→ people, faces (with match), image health and the result of `ingest.cameraSnapshot`. `credentials` null = badges
accepted at the camera's door in the last 2 minutes. `GET /api/v1/camera-snapshot/image/<snap-id>` returns an
incident's snapshot (Incidents / Footage & evidence read; logged as a sensitive view). Face service:
`POST /scene` (multipart `image`) → `{ people, faces, health }`.

## Gate station screen (POC)

`/gate-station` is the screen at the gate: an ANPR camera feed and a driver camera feed (upload a capture
into each, or "Simulate an arrival"), and a barrier display (Welcome / Please wait / Entry refused). It is a
device, not a console page: an officer opens it from Vehicles → Gate sessions or Gate cameras with **Open gate
station**, which creates an API key "Gate station · <gate>" (gates:write) and passes it in the link's
#fragment; the screen keeps it in this browser and removes it from the address bar. Revoke it in Settings →
API keys. The station calls `POST /api/v1/gate-camera/capture` with that key and learns only the decision,
never who matched. Every capture appears live in Vehicles → Gate sessions.

## Door station / door controller (POC, Phase 3)

`/door-station` (paired from Zones → Access points → ⋮ → Open door station; key "Door station · <door>" with
`access:decide` + `cameras:write`). A real controller adapter uses the same calls:

| Call | Body / reply |
|---|---|
| `GET /api/v1/door-station/state/<accessPointId>?v=<version>` | `{ version, pulseAt, pulseReason }` and, when the version changed, `{ payload, signature, publicKey }`: the permission cache as a JSON string, signed with ECDSA P-256 / SHA-256 (IEEE P1363 signature, base64), public key as JWK. Pin the key; refuse a cache signed by another. |
| `POST /api/v1/door-station/tap` | `{ accessPointId, personId }` → `{ allow, reason, zone }` |
| `POST /api/v1/door-station/sync` | `{ accessPointId, events: [{ eventId, personId, at, allow, reason }] }` (offline decisions, up to 500) → `{ recorded, duplicates }`; an event id is recorded once (90 days). |
| `POST /api/v1/camera-snapshot/analyze` | `{ cameraId, image, credentials: null }` with the station key → counts and tailgating, no identities. |
