# Plan of action: SecuredPD

Last updated: 2026-12-23. Detailed QA checklists per phase: [ROADMAP.md](ROADMAP.md).

## Done, and how
- UI for all 13 modules: Next.js pages under src/app/(console), shadcn + React Bits, look "C" (4405f1d).
- Persistence: every action runs on the server against Neon (JSONB records, versioned deltas); audit is hash-chained and append-only via a DB trigger (cff9b17).
- Floor plans: 15 scaled campus floors drawn by us; every sighting has x/y + accuracy; upload-and-trace editor in Settings (f30bb87).
- Sign-in: work email + number-matching approval on the bound phone; phone holds a non-extractable ECDSA key; 10-min signed device tokens (76e1edf).
- Security: role matrix enforced per action; per-role data filtering; IP allowlist with CSO break-glass; client IP stamped by server.js (14d1968).
- Scheduler (every 30 s, as "SecuredPD · scheduler"): expiries, escalation, idle sessions, retention, scheduled reports (331b6cc).
- Integration API: hashed scoped keys; ingest for gates, doors, faces, camera health, HRMS, detections, video; SIEM, camera and metrics exports (0d5eb45, 978957c).
- Live push over SSE; legacy SParking API kept but off by default (0d0e081).
- Services on the new API: AI pipeline, edge agent, MQTT translator, feature-matching, Node-RED, Prometheus/Grafana, each run against the server (978957c).
- Docs: integration-api.md (with "Connect a real service"), ROADMAP.md with QA checks (c65626c).
- Phase 1, AI at the gate (2026-12-23):
  - Face service (`face-service/`, OpenCV YuNet + SFace, MiniFAS liveness).
  - Gate agent (`ai-pipeline/gate.py`): real plates from the gate camera via the ALPR service, and the driver's face from the webcam.
  - SecuredPD side: encrypted templates, matching, `gate-capture`, real enrolment, and review crops deleted on decision.
  - Run it with `scripts/gate-ai.sh start|stop|status`. Plate reads were 97% correct on the demo footage.

- POC built 2026-12-23, with devices as screens and images instead of video (ROADMAP.md has the QA for each):
  - Phase 1 image mode: Vehicles → Gate cameras, the **gate station** screen (`/gate-station`), enrolment from photos,
    demo dataset (LFW faces under made-up names, verified plate photos) loaded through new ingest endpoints.
  - Phase 2: Cameras → Snapshots (people, faces, health via the vision service's `/scene`), tailgating, sightings,
    snapshot evidence on incidents, muster-camera headcount.
  - Phase 3: the **door station** (`/door-station`) with a signed offline permission cache and exactly-once sync.
  - Phase 4: SMS / email / push dispatcher and Settings → Message outbox (email real over SMTP; SMS via MSG91 once keyed).
  - Phase 7: Reports → Patterns, real access-decision report, scheduled reports by email, USER_MANUAL.md and ADMIN_GUIDE.md.
  - Fixes: plate voting (113/113 on the gate footage), audit paging, phone face crop.

## Still simulated or waiting on the client
- Real hardware: gate and door cameras as video, OSDP / Wiegand panels (the stations use the same API they will).
- SMS (MSG91 keys + DLT template), push (native app), connectors (SAP, Entra, Intune, Milestone, Sentinel push).
- Liveness against real printed / screen spoofs (needs a person at a camera), passenger faces beyond the driver.

## Left to do, in order
1. Phase 5: native phone app (attestation, NFC/BLE taps, FCM / APNs push).
2. Phase 6: pilot readiness: Azure hosting, multi-instance, backups/DR, SHA-256 audit anchors, pen test, PDF/CAD drawings, scale.
3. Client-dependent QA: real cameras and panels, report hand counts, operator trial, SMS and connector credentials.

## Each phase
- Brainstorm → design note → build → tests → QA checklist ticked in ROADMAP.md → commit and push.
- poa.md is updated at the end of every phase: what moved to Done, how it was built, what's next.

## Decided for Phase 1
- Faces come from the Mac webcam: enrol your own face in People → Enrol biometrics; the webcam plays the gate's driver-facing camera; a photo held up to it tests liveness. Plates come from the demo gate footage.
