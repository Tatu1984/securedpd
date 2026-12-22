# Phase 1: AI at the gate. Design

Date: 2026-12-22 · Status: proposed · Roadmap: `docs/securedpd/ROADMAP.md` Phase 1

## Intent

When a car reaches the vehicle gate, real models decide it. The number plate is read from the gate camera.
The driver's face is matched against faces enrolled in SecuredPD, and a liveness check stops photos and
screens. Unknown, unclear or non-live faces go to an officer for manual review. Today these inputs are
simulated. The aim is a gate demo that is genuinely real, runs free on the user's Mac, and carries over to a
real gate camera without rework.

**Test setup (decided):**
- Plates come from the demo gate footage (`gate.mp4`: AP 5BE 3663, KL.6D.827, KL 7BJ 5559).
- Faces come from the Mac webcam, which plays the driver-facing camera. The user enrols their own face.
- A photo or phone screen held up to the webcam tests liveness.

## Goals
- Real plate reading at the gate (ALPR service) → the existing gate decision, bay and review.
- Real face enrolment: quality, liveness and duplicate checks computed from the captured photos.
- Real face matching at the gate; liveness on every gate capture (PLT-002).
- Officers reviewing a held vehicle see the captured face next to the enrolled person's name (VEH-005).
- Stories: VEH-001…006, VEH-009, IAM-001, IAM-004, IAM-006, PLT-002.

## Non-goals
- Occupant detection beyond the driver (passengers come with a real in-cabin camera in Phase 2).
- Training or fine-tuning models; pretrained models only.
- People and CCTV analytics (Phase 2).

## Anti-goals (a failure even if it "works")
- Face templates or face photos reaching any browser state, log or audit record.
- A browser or gate device deciding its own match: matching happens only in SecuredPD.
- A photo held to the camera being let through.

## Approaches considered
- **A. Face service beside the plate reader; SecuredPD matches. (Chosen)** A local Python face service
  (detection, quality, liveness, embedding) next to the existing ALPR service. A gate agent in the AI pipeline
  sends one gate capture: plate plus face embeddings. SecuredPD holds the encrypted templates and does the
  matching. It follows the existing architecture and works unchanged with a real gate camera.
- B. Face model in the browser: least to run, but a browser can't be trusted to report its own match or
  liveness, and a real gate has no browser.
- C. Face models inside the SecuredPD server: no extra service, but heavy video and model work in the
  process that serves every screen, and raw video sent to the server.

## Design

### Components
```
gate.mp4 / RTSP ─▶ gate agent (ai-pipeline) ──plate crop──▶ ALPR service (:8090, existing)
Mac webcam ─────▶ gate agent ──────frame────▶ face service (:8091, new)
gate agent ──POST /api/v1/ingest/gate-capture──▶ SecuredPD ──match vs encrypted templates──▶ gate decision
console enrolment ──photos──▶ SecuredPD ──▶ face service ──embedding──▶ encrypted template store
```

### Face service (`face-service/`, new)
- Python + FastAPI, like `alpr-service`. Models run on the CPU through OpenCV (5.1 has both built in):
  YuNet face detection (`face_detection_yunet_2023mar.onnx`) and SFace recognition
  (`face_recognition_sface_2021dec.onnx`, 128-dimension embeddings). The models are downloaded to `models/`
  on first run from the OpenCV model zoo, with SHA-256 checked.
- Passive liveness: MiniFASNet (Silent-Face anti-spoofing) as ONNX, run through `cv2.dnn`.
- `POST /analyze` (multipart `image`, `Authorization: Bearer $FACE_API_KEY`) returns
  `{ faces: [{ box, landmarks, detScore, quality, liveness, embedding[128] }] }`, largest face first.
- Quality is a 0–1 score from face size, sharpness (variance of the Laplacian), brightness and how frontal
  the face is (landmark symmetry).
- `GET /health`. Binds to 127.0.0.1 by default. It stores nothing.

### Gate agent (`ai-pipeline/src/gate_agent.py`, run with `run.py --gate`)
- Reads the gate stream (file or RTSP) and the driver camera (webcam index or RTSP) together.
- Gate stream: when the vehicle detector finds a vehicle, it sends the lower part of the vehicle crop to the
  ALPR service, at most 3 crops a second. A plate is accepted when the same normalised text is read twice
  in 3 seconds with confidence ≥ 0.85 (the `alpr` threshold in Settings is applied by SecuredPD too).
- Driver camera: while a plate window is open, it sends frames to the face service at 4 fps and keeps the
  best face (highest quality × liveness).
- Sends one gate capture per vehicle, then ignores the same plate at the same gate for 60 seconds.
- A face that is not clearly verified (low quality or low liveness) is sent with a 112×112 JPEG crop, for the
  officer to review. Crops are never sent otherwise.
- Config: `SPD_API_KEY` (scope `gates:write`), `GATE_ID` (default `ap-g-2-1`), `GATE_SOURCE`, `DRIVER_SOURCE`
  (default `0` = webcam), `ALPR_URL` / `ALPR_API_KEY`, `FACE_URL` / `FACE_API_KEY`.

### SecuredPD
- **Template store:** a new server-only table `spd_biometrics(employee_id, kind, data bytea, created_at)`.
  Templates are AES-256-GCM encrypted with `SPD_BIOMETRIC_KEY` (32 bytes, env, required for biometrics). Kind
  `template` holds an enrolled embedding (3–5 per person); kind `capture` holds a gate face crop for review,
  deleted when the review is decided, or at the retention limit ("Gate captures", 30 days, new category).
  Nothing here enters the shared state or the audit trail.
- **Match score:** cosine similarity between SFace embeddings, mapped to a 0–1 confidence: cosine ≤ 0.20 → 0,
  0.363 (SFace's recommended threshold) → 0.80, ≥ 0.60 → 1, linear between. The existing Settings threshold
  `faceMatch` (0.80) therefore equals SFace's recommendation and stays meaningful when adjusted.
- **Enrolment:** the enrolment screen keeps its webcam step. Each photo is posted to
  `POST /api/v1/biometrics/analyze` (console session, Employees & devices `full`). SecuredPD forwards it to
  the face service and returns only quality, liveness, pass/fail and the reason to the browser. The
  embedding is held server-side for 15 minutes under a capture id. "Enrol" calls
  `POST /api/v1/biometrics/enrol` with the capture ids and consent. At least 3 must pass quality and liveness;
  a duplicate check compares them against every other person's templates (above threshold → refused, sent
  to biometric review). Then the encrypted templates are stored and the existing `people.enrolBiometrics`
  action records status, counts and the audit entry (`BIOMETRIC_ENROL`, sensitive).
- **Gate capture:** `POST /api/v1/ingest/gate-capture` (scope `gates:write`):
  `{ gateId, plate: { text, confidence } | null, faces: [{ seat, embedding[128], quality, liveness, crop? }] }`.
  Each face is matched against all templates (best per person). Occupant status:
  - **verified:** match ≥ `faceMatch`, quality ≥ `quality` and liveness ≥ `liveness`.
  - **low_confidence:** matched, but quality or liveness is below its threshold. The note says which one
    ("Liveness failed: possible photo or screen").
  - **unknown:** no match.

  Then it calls the existing `vehicles.recordGateRead`, unchanged. It decides allowed, manual review or
  denied, assigns a bay, and audits.
- **Review:** the held-vehicle screen and the officer's phone (Gate tab) show the stored face crop for
  low-confidence or unknown occupants, via `GET /api/v1/biometrics/capture/<id>` (session, Manual gate
  decisions). Every view is logged as a sensitive view. The crop is deleted when the officer decides.
- **Deleting biometrics** (existing action) also deletes the person's templates. Terminating someone purges
  them after the retention period (existing job, now real).

### Running locally
- `scripts/gate-ai.sh start|stop` runs the ALPR service, face service and gate agent with keys from `.env`.
  It plays `gate.mp4` on a loop as the gate camera and uses the webcam as the driver camera.
- macOS asks once for camera permission for the terminal app.

## Risks
- Passive liveness on a laptop webcam may let a good phone-screen replay through. Acceptance is measured in
  QA. If it fails often, add an active check (blink or head turn on the driver camera) before Phase 2.
- `gate.mp4` frames are close-ups of plates. Plate reads are realistic, but the trigger logic gets its real
  test only with a wide gate camera.

## QA (from ROADMAP Phase 1)
- [ ] Enrol the user's face: three good photos pass; a covered or dark photo fails with the reason; a second
      person enrolling with the same face is refused as a duplicate.
- [ ] Gate footage + the user at the webcam → plate read, driver verified, allowed, bay assigned, in under 3 s
      from the plate being readable.
- [ ] Gate footage + nobody, or another person, at the webcam → manual review with the face crop shown.
- [ ] A photo or phone screen at the webcam → "Liveness failed" → review. Measure passes out of 10 tries.
- [ ] An unregistered plate → "not registered".
- [ ] No template or crop appears in any browser payload, the audit trail or the logs. Deleting biometrics
      removes the templates; deciding a review deletes its crop.
- [ ] Plate accuracy on the three plates in `gate.mp4` and the face match/reject rates are recorded in ROADMAP.md.

## Calls made in this design (check these)
- **Whose face:** the user enrols as Sudipto Mitra (emp-001, the CSO persona). For QA, `AP 5BE 3663` is
  registered to emp-001 through the console (Vehicles → Register). `KL 7BJ 5559` stays unregistered, for the
  "not registered" check. No seed change.
- **Driver only:** the webcam is the driver camera; passengers come with Phase 2.
- **No face at the webcam:** the capture has no faces → manual review ("driver not seen"), never allowed.
- **Face crops are kept** only for occupants that were not verified, so the officer can compare. They are
  encrypted, deleted on decision, at most 30 days. Verified drivers' faces are never stored.
- **`SPD_BIOMETRIC_KEY`** is generated and added to the local `.env` (git-ignored). Without it, biometric
  endpoints refuse with a clear error instead of storing anything unencrypted.
- **Ports:** ALPR service 8090, face service 8091, both on 127.0.0.1.

## Left to the builder
- Exact quality formula weights; the gate agent's thread and queue structure; the MiniFASNet ONNX source
  (pin the file and its hash).
- UI details of the face crop in the review dialog and on the phone.
