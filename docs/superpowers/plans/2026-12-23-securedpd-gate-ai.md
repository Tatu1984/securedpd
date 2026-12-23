# Phase 1: AI at the gate. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task.

**Goal:** real plate reading, face enrolment, face matching and liveness at the vehicle gate.
**Architecture:** a local face service (OpenCV YuNet + SFace, MiniFAS liveness) beside the existing ALPR service.
A gate agent sends one gate capture per car. SecuredPD matches it against AES-256-GCM encrypted templates
that never leave the server.
**Tech stack:** Python 3.12 (FastAPI, OpenCV ≥ 4.10, onnxruntime, fast-alpr); Next.js 16 / TypeScript; Postgres (Neon).
**Spec:** `docs/superpowers/specs/2026-12-22-securedpd-gate-ai-design.md`

## Global constraints
- Templates and face crops never enter the shared state, browser payloads, the audit trail or logs.
- Matching happens only in SecuredPD. Cosine → confidence: ≤ 0.20 → 0, 0.363 → 0.80, ≥ 0.60 → 1, linear between.
- Encryption: AES-256-GCM with `SPD_BIOMETRIC_KEY` (32 bytes, base64). Without it, biometric endpoints refuse (422).
- Face service: 127.0.0.1:8091, `FACE_API_KEY`. ALPR service: 127.0.0.1:8090, `ALPR_API_KEY`. Neither stores anything.
- Liveness model: facenox/face-antispoof-onnx `models/best/98.20/best_model.onnx` (Apache-2.0), SHA-256 pinned.
  Input 128×128 RGB, crop expanded 1.5×, letterboxed, /255, CHW. Liveness = sigmoid(real − spoof).
- Gate captures: one per plate per gate per 60 s. Crops (112×112 JPEG) only for faces that are not verified.

## Review focus
1. Two people's templates close to each other → the best match per person wins; nobody else's name appears.
2. Enrolment photo with no face, or two faces → that photo fails with the reason; nothing is stored.
3. Face service down → enrolment shows "face service unavailable"; gate captures without faces go to review.
4. A gate capture with no faces → manual review ("Driver face not captured"), never allowed.
5. A missing or wrong `SPD_BIOMETRIC_KEY` → clear refusal; existing templates are unreadable, not exposed.

---

### Task 1: Biometric store and matching (SecuredPD)
**Files:** create `src/securedpd/server/biometrics.ts`; test `src/__tests__/securedpd/biometrics.test.ts`
**Produces:**
- `matchConfidence(cosine: number): number`
- `bestMatches(probe: number[], templates: {employeeId: string; embedding: number[]}[]): {employeeId: string; confidence: number}[]` (best per person, sorted)
- `seal(buf: Buffer): Buffer` / `open(buf: Buffer): Buffer`
- `saveTemplates(employeeId, embeddings[])`, `deleteTemplates(employeeId)`, `allTemplates()`
- `saveCapture(id, jpeg)`, `getCapture(id)`, `deleteCapture(id)`, `purgeCaptures(olderThanDays)`
- Table `spd_biometrics(id text pk, employee_id text, kind text, data bytea, created_at timestamptz)`.
- [ ] Tests: `matchConfidence(0.363)≈0.8`, `(0.2)=0`, `(0.6)=1`, `(0.48)` between 0.8 and 1; `bestMatches` keeps the best per person; `open(seal(x))` equals x; a tampered byte throws.
- [ ] Implement; tests pass; commit.

### Task 2: Face service (`face-service/`)
**Files:** `face-service/app.py`, `models.py` (download + SHA-256 check), `requirements.txt`, `README.md`, `tests/test_app.py`
**Produces:** `POST /analyze` → `{faces: [{box:{x,y,w,h}, detScore, quality, liveness, embedding[128]}]}`, largest face first; `GET /health`; Bearer auth like `alpr-service`.
- Quality = 0.35·size (face height / 160 px, capped at 1) + 0.35·sharpness (Laplacian variance / 150, capped) + 0.15·brightness (1 − |mean − 128| / 128) + 0.15·frontal (eye-nose symmetry).
- [ ] Tests (injected fake models, like `alpr-service`): 401 without the key; 400 for a non-image; an image with no face → `faces: []`; embedding length 128; the largest face comes first.
- [ ] Real model smoke run on a webcam frame (manual).
- [ ] Commit.

### Task 3: Enrolment with real captures (SecuredPD)
**Files:** create `src/app/api/v1/biometrics/[...path]/route.ts`, `src/securedpd/server/face-client.ts`; modify `src/app/(console)/people/new/page.tsx` (FaceCapture), `src/securedpd/ui/people-actions.tsx` (re-enrol), `src/securedpd/services/people.ts` (`enrolBiometrics` takes server-computed captures; `deleteBiometrics` purges templates via route hook)
**Produces:**
- `POST /api/v1/biometrics/analyze` {employeeId, image (data URL)} → {captureId, quality, liveness, ok, reason}
- `POST /api/v1/biometrics/enrol` {employeeId, captureIds[], consent} → the employee record
- `GET /api/v1/biometrics/capture/<id>` → JPEG (review crops; logged as a sensitive view)
- [ ] Tests: duplicate face of another person refused; fewer than 3 passing captures refused; the analyze response holds no embedding.
- [ ] Commit.

### Task 4: Gate capture (SecuredPD)
**Files:** modify `src/app/api/v1/ingest/[...path]/route.ts` (`gate-capture`, scope `gates:write`), `src/securedpd/data/types.ts` (`Occupant.captureId?`), `src/securedpd/ui/vehicle-session-actions.tsx` and `src/app/app/page.tsx` (show the crop), `src/securedpd/services/vehicles.ts` (decision deletes the crops), jobs retention "Gate captures" 30 days (+ upgrade adds the category).
- [ ] Tests: an enrolled face + registered plate → `allowed`; a spoof (liveness below threshold) → `manual_review` "Liveness failed"; no faces → `manual_review`; the crop is stored only for unverified faces.
- [ ] Commit.

### Task 5: Gate agent (`ai-pipeline/src/gate_agent.py`, `run.py --gate`)
- Plate stabiliser: the same normalised text twice in 3 s with confidence ≥ 0.85 → accepted. Dedupe per plate for 60 s.
- Driver frames at 4 fps during an open window; keep the best (quality × liveness); crop only if not clearly verified (quality < 0.6 or liveness < 0.7).
- [ ] Unit tests: stabiliser accepts the second agreeing read and rejects a single read; dedupe holds for 60 s; payload shape matches `gate-capture`.
- [ ] Commit.

### Task 6: Run script, end-to-end QA, docs
- `scripts/gate-ai.sh start|stop|status`: venv `.venv-gate/` (git-ignored), keys from `.env` (`ALPR_API_KEY`, `FACE_API_KEY`, `SPD_GATE_API_KEY`, `SPD_BIOMETRIC_KEY`, generated if missing), logs in `.gate-ai/`.
- QA from the spec on the running app (webcam + `gate.mp4`); record plate accuracy and match/liveness results in ROADMAP.md; update poa.md and integration-api.md.
- [ ] Commit and push.
