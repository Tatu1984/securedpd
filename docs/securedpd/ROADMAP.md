# SecuredPD: roadmap and QA plan

What is built, what is left, in order. Each phase lists the backlog stories it closes
(`deliverables/SecuredPD_AzureDevOps_UserStories.csv`), what it depends on, and the QA checks that mark it
done. Update the **Status** line and tick the checks as phases complete.

**Legend:** ✅ real and working · 🟡 works end to end, but on simulated input (demo data, simulated model or
device) · ⬜ not built

Last updated: 2026-12-23

---

## Where things stand

| Area | Status | Notes |
|---|---|---|
| All 13 modules: screens, menus, dialogs, empty and error states | ✅ | UI stage, 4405f1d |
| Persistence on Neon, action engine, hash-chained append-only audit | ✅ | cff9b17 |
| Floor plans, exact positions, upload-and-trace editor | ✅ | f30bb87; demo plans drawn by us; client drawings pending |
| Sign-in: email + phone approval, device-bound app keys | ✅ | 76e1edf |
| Role matrix, per-role data, IP allowlist, break-glass | ✅ | 14d1968 |
| Scheduler: expiries, escalation, idle sessions, retention, reports | ✅ | 331b6cc |
| Integration API: keys, ingest, HRMS, SIEM, video, metrics | ✅ | 0d5eb45, 978957c |
| Live push (SSE) | ✅ | 0d0e081 |
| Vehicle detection (YOLO) from camera streams | ✅ | ai-pipeline → `/api/v1/ingest/detection` |
| Number-plate reading at the gate | ✅ | gate agent → ALPR service → `gate-capture`; 110/113 correct reads on the demo footage |
| Driver face enrolment, match, liveness | ✅ | face service + encrypted templates; driver only (passengers in Phase 2); liveness vs real spoofs still to measure |
| People detection, tailgating, unknown person on CCTV | 🟡 | simulated boxes and scenarios |
| Live video in the console | ✅ | edge agent → `/api/v1/media`; tested on a test stream |
| Door and gate controllers (OSDP / Wiegand) | ⬜ | `door-decision` API ready; no hardware adapter |
| Gates working offline | ⬜ | |
| SMS, email, push delivery | ⬜ | notifications are in-app only |
| Connectors: SAP, Entra ID, Intune, VMS, SSO | 🟡 | Settings → Integrations simulates test and sync |
| Native phone app, attestation, MDM | 🟡 | mobile web app; attestation and MDM simulated |
| Multi-instance, backups, DR | ✅ | several servers per database (optimistic concurrency, LISTEN/NOTIFY, scheduler leader); encrypted backups + DR drill |
| Hosting (Azure) | ⬜ | runs on one Mac; needs the client's Azure subscription |
| Analytics on violations and patterns | ⬜ | |

---

## Done: QA checks for what is built

Run these on every release. They are the regression suite until automated E2E tests cover them.

### D1. Sign-in and phone binding
- [ ] Admin issues a binding code (People → person → Devices). The phone at `/app` binds with email + code.
- [ ] A wrong code shows the tries left. After 5 wrong tries the code is cancelled. A used code fails.
- [ ] Console sign-in by email shows a number. The phone shows three numbers; the right one signs in.
- [ ] Picking the wrong number refuses the sign-in and raises a risk alert (Audit → Risk).
- [ ] Revoking the phone (People → Devices) stops the app at once.
- [ ] Workstation (`/workstation`): typing a username sends approval only to that person's phone.
- [ ] Every attempt, success or failure, appears in Audit → Logins with IP and device.

### D2. Permissions and data
- [ ] A receptionist cannot create a zone (refused). A department head can edit only their department.
- [ ] Changing the role matrix (Settings → Roles) takes effect on the next action.
- [ ] A receptionist's browser receives no API keys, audit trail or phone numbers (check the network tab).
- [ ] From an outside IP the console shows the break-glass screen. After CSO approval it opens for that IP only.

### D3. Scheduler
- [ ] An approved temporary access expires at its end time. A visitor pass expires after the visit.
- [ ] An unacknowledged critical incident auto-escalates after 5 minutes (timeline shows "Auto-escalated").
- [ ] An idle console session ends after the configured idle time.
- [ ] A scheduled report runs once per slot (Reports → history).

### D4. Floor plans and live location
- [ ] Looking up a person jumps to their building and floor and shows the accuracy circle and nearest door.
- [ ] Private rooms show counts only, never dots.
- [ ] Editor: upload an image, calibrate two points, trace a room, move a door, save. Each change is in the audit trail.

### D5. Integrations
- [ ] Follow "Connect a real service" in `integration-api.md` for the AI pipeline: the camera shows "Last frame: just now".
- [ ] Edge agent: the camera tile shows LIVE · EDGE. Signed out, `/api/v1/media/...` returns 401.
- [ ] Revoked key → 401. Wrong scope → 403. Unknown camera id → 422.
- [ ] SIEM: `GET /api/v1/export/audit?format=cef` returns lines; each `prevHash` matches the previous `hash`.

### D6. Live updates
- [ ] An incident raised in one browser appears in another within a second, without reloading.

---

## Remaining phases

### Phase 1: AI at the gate (real plates, faces, liveness): built 2026-12-23
**Status:** built and tested (`scripts/gate-ai.sh start`). Two checks need a person at the webcam (marked below).
**Goal:** a car at the gate is decided by real models: the plate read from the camera, the driver and
occupants matched against enrolled faces, liveness checked, unknown or low-quality faces sent to manual review.

- Wire the ALPR service into the pipeline: plate crops from the gate camera → `LICENSE_PLATE_READ`.
- Face detection and recognition (local ONNX model, e.g. ArcFace class) on the gate camera's frames.
  Enrolment (People → Enrol biometrics) stores real face templates, encrypted, outside the shared state.
- Liveness / presentation-attack check on each face capture (PLT-002).
- Gate read = plate + occupants with real confidences → the existing decision, bay and manual review.
- Thresholds from Settings → AI & security drive the decision. Every capture view is audited.
- **Stories:** VEH-001…006, VEH-009, IAM-001, IAM-004, IAM-006, PLT-002 (and PLT-006 consent, already recorded).
- **Depends on:** a gate camera, or recorded gate footage with drivers visible; consent to enrol test faces.
- **QA:**
  - [x] Enrolled face + registered plate → allowed (tested with a sample face through the API; capture to decision ≈ 1.8 s on the dev server).
  - [ ] **Needs you:** enrol your own face (People → Sudipto Mitra → re-enrol, camera on), register AP 5BE 3663 to yourself, run `scripts/gate-ai.sh start` and sit at the webcam → allowed.
  - [x] An unregistered plate → "Plate not in the authorised vehicle register".
  - [x] An unknown driver → manual review with an encrypted face crop. The officer (CSO) reveals it (audited) and decides; the crop is then deleted (404).
  - [x] A face that fails liveness → review, reason "liveness failed: possible photo or screen" (tested with a low liveness score).
  - [ ] **Needs you:** hold a printed photo and a phone screen up to the webcam, 10 tries each; record how many are caught.
  - [x] Low-quality face → review "Partial or poorly lit face" (unit-tested).
  - [x] No face template or embedding value appears in browser state. Deleting biometrics removes the templates. The same face for a second person is refused as a duplicate.
  - [x] Plate accuracy on `gate.mp4` (5 plates, looped): **110 of 113 accepted reads correct (97%)**. All 3 errors read KL 47 F 7878 as …7876.
  - [x] Face service on this Mac: about 46 ms per photo. A sample face matched its mirror image at cosine 0.96 (threshold 0.363).

**POC mode (2026-12-23): images instead of video.** For the POC the cameras are replaced by uploads:
Vehicles → Gate cameras takes one plate-camera image and one driver-camera image per car (or a demo capture),
and enrolment accepts uploaded photos. A demo dataset (`scripts/demo-dataset`: 16 LFW faces under made-up
names, 17 vehicles, 10 scenarios) loads through `ingest/biometrics/enrol` and `ingest/vehicles`.
  - [x] All 10 demo scenarios give the expected decision (allowed ×3, wrong driver, stranger, no driver photo, blocked car, unregistered car, suspended employee, expired permit).
  - [x] Face matching on 32 held-out LFW photos: 32/32 matched (lowest cosine 0.578); 0/4 strangers accepted.
  - [ ] Allowed cars get no bay while staff parking (P1, P2) is full in the demo data; cars never exit in image mode.

### Phase 2: Real CCTV analytics
**Goal:** the camera wall shows real detections; incidents come from real video.

- People detection and tracking on CCTV streams. Real boxes replace the simulated overlay.
- Face match on face cameras → `face-sighting` (located near the camera; unknown or unauthorised → incident).
- Tailgating: count people per credential at controlled doors (ALT-001, ZAC-007).
- Camera health from real streams: no frames, frozen, blurred or covered (CCTV-006).
- Clips: save real footage around an incident from the live buffer (CCTV-007, ALT-005).
- **Stories:** CCTV-001…007, ALT-001…006, ZAC-006, ZAC-007, VIS-006, LOC-001…006 (real presence).
- **Depends on:** Phase 1 face model; RTSP access to a few cameras (or recorded footage).
- **QA:**
  - [ ] Two people through a door on one badge raises a tailgating incident with the clip attached.
  - [ ] An unknown face in a restricted zone raises one incident (not one per frame), with its camera and zone.
  - [ ] Covering a camera turns it to "obstructed" within 30 s and alerts Security.
  - [ ] Live Location dots move from real sightings; the accuracy circle matches the source.
  - [ ] An incident's clip plays and is kept under legal hold.

**POC mode (2026-12-23): snapshots instead of streams.** Cameras → Snapshots: upload a snapshot from a camera
(or a demo scenario). The face service's `/scene` returns people (YOLOX-S, OpenCV zoo, Apache-2.0, ~90 ms on
this Mac), faces and image health; `ingest.cameraSnapshot` turns that into camera health, people count,
sightings / unknown / unauthorised incidents and tailgating (people > credentials presented at a door with
tailgating detection). A snapshot that becomes evidence is kept encrypted on the incident; viewing it is
audited. Muster board shows "Counted on muster cameras". Demo snapshots: `scripts/demo-dataset/build_scenes.py`
(rendered corridor views with LFW people, each verified with `/scene`).
  - [x] 9 demo snapshots behave as expected: 2 people located in a lobby; employee without clearance on the IT floor → restricted-zone incident; stranger at the vault → critical unknown-person incident; 3 people on 1 badge → tailgating (+ unknown person); muster point → 7 counted, 6 located; covered → obstructed; dark / blurred → degraded (faces counted, not identified); normal → online.
  - [x] Person detector on COCO samples: 11 of ~12 people in a group photo; one partly hidden person missed in a room scene.
  - [ ] Clips: still simulated (no video in POC mode); the snapshot is the evidence.
  - [ ] Try with real snapshots from the client's cameras (angle, height, lighting) before trusting counts.

### Phase 3: Door hardware and offline gates
**Goal:** real controllers open real doors, and gates keep deciding when the link is down.

- Edge controller adapter for OSDP v2 / Wiegand panels (HID, Suprema, Matrix, Honeywell), using `door-decision`.
- Local permission cache on the edge (signed, versioned), with deny-list push on suspension (IAM-005).
- Offline mode: decide locally, queue events, sync with no gaps or duplicates when back (PLT-005).
- Lockdown and manual open reach the hardware.
- **Stories:** ZAC-003, PLT-004, PLT-005, EMG-005, IAM-005 (end to end).
- **Depends on:** one test controller and reader (the client's model).
- **QA:**
  - [ ] A badge or phone tap opens the door in under 500 ms; a refusal shows the reason in the console.
  - [ ] Unplug the network: taps still decide correctly; reconnect: every event appears once, in order.
  - [ ] Suspend a person: their credential stops working at every door within 10 s (or at next sync offline).
  - [ ] Lockdown from the console locks the physical door; emergency override opens it and is audited.

**POC mode (2026-12-23): door station instead of panels.** `/door-station` stands in for a door controller
and reader, opened from Zones → zone → Access points → ⋮ → Open door station (its own key: access:decide +
cameras:write). Online, SecuredPD decides each tap. It keeps a signed (ECDSA P-256, key pinned on first use),
versioned permission cache for the door (every person's decision, door mode, zone lockdown, valid 8 h); with
the network down it decides from the cache (fail-secure when missing, unverified or expired), queues the taps
on the device and sends them on reconnect, in order, each once (event ids). The cache is polled every 4 s, so
suspensions, lockdown, door modes and "Open once" reach the door within seconds. A door-camera snapshot runs
the tailgating check against the credentials accepted there in the last 2 minutes.
  - [x] Online: allowed and refused taps match the rules; each is in the audit trail with the person's name.
  - [x] "Simulate network loss": 3 taps decided from the signed cache and queued; "Restore network": "3 offline taps sent"; sending the same 3 again → 0 recorded, 3 duplicates.
  - [x] Lock from the console → the station shows "Locked by Security" within one poll; "Open once" → "Opened by Security".
  - [x] Door camera: 1 badge tap + a 3-person snapshot → tailgating incident; the station gets counts only, no names.
  - [ ] Real panel: OSDP v2 / Wiegand adapter calling the same tap / state / sync endpoints; target < 500 ms per tap.

### Phase 4: Notifications and real connectors
**Goal:** alerts reach people off-screen, and the connectors in Settings are real.

- SMS (MSG91), email (SMTP), push (FCM / APNs) for escalations, visitor passes, evacuations and access changes (MOB-008).
- HRMS connector (SAP SuccessFactors) on a schedule using `hrms/employees` (PLT-003).
- Entra ID / LDAP SSO for console sign-in, alongside phone approval (SYS-005).
- Intune MDM compliance → device status (AUD-003); VMS (Milestone) camera import.
- SIEM push (Sentinel / syslog) in addition to the pull feed (AUD-013).
- **Depends on:** credentials for each provider (sandbox accounts first).
- **QA:**
  - [ ] Evacuation start sends SMS and push to everyone on site within 30 s; failed deliveries are listed.
  - [ ] A visitor receives their pass by SMS and email.
  - [ ] An HRMS leaver is terminated and their phone revoked at the next sync.
  - [ ] Settings → Integrations shows real test results; a wrong password shows the provider's error.

**POC mode (2026-12-23): notifications with a message outbox.** After every action a dispatcher
(`src/securedpd/server/notifier.ts`) routes new alerts by Settings → Notifications (event × push / email / SMS):
evacuations to everyone on site, visitor arrivals to the host, incidents / held vehicles / security events to
the roles on the alert, and an approved visitor's pass by SMS and email. Email is real over SMTP (`SMTP_HOST`,
`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`); SMS is MSG91 Flow (`MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`);
push goes to the SecuredPD app inbox until the native app brings FCM / APNs. An unconfigured channel is recorded
as "not sent — provider not configured", never as delivered. Every message is kept server-side (spd_outbox) and
shown in Settings → Message outbox (with a test send); the muster board shows the evacuation's delivery counts.
Simulated activity stays in-app only.
  - [x] Visitor approved → pass by email (sent) and SMS (not configured); critical incident → push / email / SMS to the roles on the alert.
  - [x] Evacuation drill: 327 messages to 109 people on site in 18 s; failures listed (11 with no phone number / no bound phone).
  - [x] Email verified end to end through nodemailer against a local SMTP server.
  - [ ] Real SMS: add MSG91 keys and a DLT-approved template; real push: FCM / APNs with the native app (Phase 5).
  - [ ] HRMS (SAP SuccessFactors), Entra ID / LDAP, Intune, Milestone, Sentinel push: need the client's credentials.

### Phase 5: Phone app
**Goal:** a real SecuredPD app on phones.

- Native app (React Native) using the same device-key protocol (Secure Enclave / StrongBox).
- Device attestation (App Attest / Play Integrity); rooted or jailbroken phones blocked (PLT-001).
- NFC / BLE tap at readers; biometric unlock before showing the pass (MOB-002).
- Push for sign-in approvals instead of polling.
- **Stories:** MOB-001…008, SYS-001…004, PLT-001.
- **QA:**
  - [ ] Bind, approve a console sign-in and tap a door on a real iPhone and Android phone.
  - [ ] A rooted or emulated phone is refused at binding.
  - [ ] The app works with the screen locked for taps (where the OS allows) and needs Face ID for the pass.

### Phase 6: Pilot readiness
**Goal:** safe to run at a client site.
**Status (2026-12-23):** what needs no client input is built. Multi-instance, backups/DR, SHA-256 audit chain with
signed anchors. Left: Azure hosting, pen test, PDF/CAD drawings, production-scale performance, legacy API removal.

- Hosting on Azure (the repo has Azure DevOps pipelines): app, Postgres, storage for video and drawings.
- ~~Remove the one-server-per-database limit~~ done: optimistic concurrency on the state version, catch-up and retry,
  LISTEN/NOTIFY between servers, scheduler leader by advisory lock, locked schema setup, atomic claims for door events.
- ~~Backups, tested disaster recovery (PLT-007)~~ done: `scripts/backup` (encrypted logical backup, restore, `dr-drill.sh`).
  Point-in-time restore comes from the database service (Neon / Azure Flexible Server).
- ~~SHA-256 audit chain and signed anchors~~ done: SHA-256 per record, chain head signed every 5 min with a key outside
  the database, `GET /api/v1/export/audit-anchors`.
- Security review and penetration test; secrets in a vault. ~~Dependency audit~~ done 2026-12-23: production
  dependencies 86 → 9 known vulnerabilities (0 critical): Next 16.5.3, nodemailer 11, jsPDF 4 and in-range updates.
  The 4 remaining high ones are inside the Prisma CLI (legacy SParking only); fixing them needs Prisma 8.
- Client floor drawings: import PDF / CAD exports directly; trace the client's real buildings.
- Performance with real volumes (thousands of people, hundreds of cameras): state payload size, audit growth.
- Delete the legacy SParking API and its code once nothing uses it.
- **QA:**
  - [x] Two app instances run against one database with no lost or doubled updates: 40 simultaneous taps across both → 40 records, 0 duplicate sequence numbers, same audit head, chain verifies; the same offline events sent to both → recorded once; failover of the scheduler 10 s.
  - [x] Restore a backup into a fresh environment and sign in: `scripts/backup/dr-drill.sh` → data intact, audit chain and signed anchors verify (6 s restore + start + verify).
  - [ ] Pen-test findings closed or accepted in writing.
  - [ ] The console loads in under 3 s with production-sized data.

### Phase 7: Analytics and handover: built 2026-12-23
- Patterns (PLT-008): `src/securedpd/services/analytics.ts`, Reports → Patterns, and the "Repeated violations &
  patterns" report: repeat tailgating and restricted-zone incidents per person (30 days), repeated refused taps
  (24 h), off-hours entries (7 days, IST, from Settings → Security), vehicles repeatedly held or refused (30 days),
  unknown people returning to a camera (7 days), first entries to high-security zones. Access records now carry a
  structured subject (who tapped) and, for offline decisions, when it happened.
- Report contents (ADM-006): "Access decisions" now comes from real door, reader and offline decisions plus the
  vehicle gate (it was built from gate sessions only); evacuation report adds duration, not-accounted and door
  overrides; scheduled reports are emailed as CSV to their recipients (Settings → Message outbox shows delivery).
- Manuals: [USER_MANUAL.md](USER_MANUAL.md) (operators) and [ADMIN_GUIDE.md](ADMIN_GUIDE.md) (setup, configuration,
  devices, data protection, backups, runbook). The root USER_MANUAL.md / DEVELOPER_GUIDE.md are the old SParking ones.
- **QA:**
  - [x] Unit tests for every pattern rule, the IST off-hours window, the access rows and notification planning (13 tests).
  - [x] On the demo data: 13 findings (repeat tailgating and restricted-zone entries for one employee, an unknown person returning to the Analytics Lab camera, vehicles repeatedly held from gate testing).
  - [ ] Each report matches a hand count on a sample day (with the client's data).
  - [ ] A new operator can run a gate shift from the manual alone (operator trial).

---

## Known issues to fix along the way
- ~~Plate stabiliser misreads~~ fixed 2026-12-23: per-character voting; 2 strong reads (≥ 0.95) accept, 5 weaker ones go to officer review. Gate footage: 106/116 → 113/113 accepted reads correct.
- ~~Phone Gate tab without the face crop~~ fixed 2026-12-23: "Show captured face" on the phone (bound-phone auth, same role check, audited).
- The gate agent uses the plate detector as its trigger (no vehicle detector). Fine for a gate-mounted camera; revisit for wide views.
- ~~camera-tile useMemo lint error~~ fixed 2026-12-23.
- The full state is sent on first load. That's fine for the demo campus, but too heavy at real scale (Phase 6).
- ~~Audit trail grows in memory~~ fixed 2026-12-23: the server keeps the newest `SPD_AUDIT_WINDOW` (5000) records; older ones load from Postgres (Audit → Load older records; SIEM feed reads the archive); Integrity → Verify full archive walks the whole chain in Postgres.
- ~~Station keys worked at any door or gate~~ fixed 2026-12-23: a door or gate station key is bound to the access point it was paired to (`accessPointId` on the key); taps, cache, sync and its door camera are refused elsewhere (403).
- ~~Offline taps trusted as reported~~ fixed 2026-12-23: every offline "allowed" tap is checked against the rules at its time; a tap the rules refuse, an unknown credential, or a time in the future or older than 24 h is recorded but flagged, does not place the person, and raises one "Offline door decisions to check" incident per sync.
- ~~Unidentifiable faces got a tentative name~~ fixed 2026-12-23: a face below the quality threshold is never named in the snapshot response.
- ~~Door tap ≈ 1.6 s~~ fixed 2026-12-23: API key lookups cached in memory (revocation still checked live), the per-key rate limit counted in memory, and each change written in one atomic SQL statement (data-modifying CTEs) instead of a 5-step transaction. Tap ≈ 270 ms from Kolkata to Neon us-east-2, which is one round trip; a database in the same region as the server brings it to a few ms.
- ~~Lint errors in SecuredPD screens~~ fixed 2026-12-23 (`useNow`, `useResetOn` in `src/securedpd/ui/use-now.ts`); the remaining lint errors are in the legacy SParking code (deleted in Phase 6).
- Under plain `next dev` the client IP isn't verified (run `server.js` or set `SPD_TRUSTED_PROXY_HOPS`).
