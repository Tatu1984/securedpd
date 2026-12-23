# Plan of action: SecuredPD

Last updated: 2026-12-22. Detailed QA checklists per phase: [ROADMAP.md](ROADMAP.md).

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

## Simulated today (works end to end on demo input)
- Passenger faces at the gate (driver only is real); liveness against real printed and screen spoofs is still to be measured.
- CCTV people boxes, tailgating, unknown-person events (scenarios).
- Connector tests and syncs (SAP, Entra, Intune, VMS); attestation and MDM.

## Left to do, in order
1. Finish Phase 1 QA with you at the webcam: enrol your face, drive AP 5BE 3663 through, and run the photo and screen spoof tests.
2. Real CCTV analytics: people tracking, tailgating, unknown faces, camera health, real clips.
3. Door hardware (OSDP/Wiegand) and offline gates with a local permission cache.
4. Notifications (SMS, email, push) and real connectors (HRMS, SSO, MDM, VMS, SIEM push).
5. Native phone app with attestation, NFC/BLE taps, push approvals.
6. Pilot readiness: Azure hosting, multi-instance, backups/DR, pen test, PDF/CAD drawings, scale.
7. Analytics on violations, final reports, manuals and training.

## Each phase
- Brainstorm → design note → build → tests → QA checklist ticked in ROADMAP.md → commit and push.
- poa.md is updated at the end of every phase: what moved to Done, how it was built, what's next.

## Decided for Phase 1
- Faces come from the Mac webcam: enrol your own face in People → Enrol biometrics; the webcam plays the gate's driver-facing camera; a photo held up to it tests liveness. Plates come from the demo gate footage.
