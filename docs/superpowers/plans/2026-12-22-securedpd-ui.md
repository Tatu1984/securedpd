# SecuredPD Complete UI/UX (Stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Smart-Parking codebase into the complete, fully clickable SecuredPD product UI — every screen, dialog, three-dot action and toast working against a persisted dummy-data layer, with live simulation and a guided walk-through.

**Architecture:** New product code lives in `src/securedpd/` (data layer, services, simulation, shared UI) and routes under `src/app/(console)/`, `src/app/app/` (mobile web), `src/app/pass/`, `src/app/workstation/`. A zustand store persisted to localStorage holds seeded dummy data; async service functions mutate it and always write an audit record. Parking billing/kiosk routes are deleted.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4, shadcn/ui (new-york), React Bits (via shadcn registry), zustand 5 (+persist), react-hook-form + zod 4, recharts, sonner, lucide-react, date-fns, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-securedpd-ui-design.md`

## Global Constraints

- No visible button, menu item or link may do nothing; no "coming soon" or placeholder pages.
- Every state-changing service call writes exactly one audit record via `recordAudit()` with actor, role, IP, device, site, entity, action, before/after.
- Deletes are soft deletes and require a non-empty reason (BR-014); restore requires approval by a different persona (maker-checker).
- Look C: Daylight (light, accent `#F58232`) for admin pages; Obsidian (dark) for Command Centre, Cameras, Incidents, Emergency, Live Location; global light/dark toggle.
- Visitors are registered by receptionist or host (no kiosk); pass is "sent" by SMS/email (simulated).
- No billing, payments, wallet, tokens, tariffs, kiosk, find-car or pay screens remain.
- Data persists across reload; "Reset demo data" restores the seed.
- Seed context: Infinititech client "HQ Campus, Kolkata"; Indian names, Indian plates (incl. BH series), IST display, UTC storage.
- Face/ALPR results are probabilistic: low-confidence results go to review, never auto-approve (BR-004, BR-012).

## Review Focus

1. Clicking any ⋮ item on any list row → must open a dialog, navigate, or show a toast and change data. Pinned by Task 18 crawl test.
2. Deleting with an empty or whitespace reason → button stays disabled; service throws `ValidationError`. Pinned in Task 2 tests.
3. Restoring a deleted record as the same persona who deleted it → blocked with message "A different administrator must approve". Pinned in Task 4 tests.
4. Reload after any mutation → change still shown (persist). Pinned in Task 2 test `persists across store rehydrate`.
5. Low-confidence face (< threshold) in a vehicle session → session status `manual_review`, never `allowed`. Pinned in Task 6 tests.

---

## File Structure

```
src/securedpd/
  data/types.ts                 domain types (all modules)
  data/ids.ts                   id + ULID helpers
  data/seed/index.ts            buildSeed(): SeedState (deterministic, faker-free generator with fixed lists)
  data/seed/{people,org,devices,vehicles,zones,cameras,incidents,visitors,audit,location}.ts
  data/store.ts                 useDB (zustand + persist), resetDemo()
  data/actor.ts                 current persona/session context: getActor()
  data/audit.ts                 recordAudit(), diff()
  data/errors.ts                ValidationError, PermissionError
  services/<module>.ts          async functions per module (see tasks)
  sim/engine.ts                 startSimulation()/stopSimulation(), event generators
  sim/scenarios.ts              walk-through scenario scripts
  ui/                           shared product components (DataTable, RowActions, ConfirmDialog, ReasonDialog,
                                PageHeader, StatusBadge, EntityHistory, CameraTile, KpiCard, EmptyState, etc.)
  ui/reactbits/                 React Bits components added via registry
src/app/(console)/              all admin + live routes (layout = shell)
src/app/app/                    employee/officer mobile web app
src/app/pass/[id]/              visitor pass
src/app/workstation/            workstation sign-in simulator
tests/securedpd/                vitest unit tests for services
e2e/securedpd/                  playwright tests
```

Service convention (all tasks): `export async function verbNoun(args): Promise<T>`; read via selector hooks `useX()` in the same file; mutations call `recordAudit({ action, entity:{type,id,label}, before, after, reason? })` and return the updated entity. UI calls services through `useAction(fn, { success: string, undo?: () => Promise<void> })` which shows a sonner toast.

---

### Task 1: Shell, theme and cleanup

**Files:**
- Delete: `src/app/kiosk`, `src/app/pay`, `src/app/find-car`, `src/app/dashboard/{wallet,tokens,transactions,slots}`, kiosk/signage/gate-demo components and their API routes, payments libs.
- Create: `src/app/(console)/layout.tsx`, `src/securedpd/ui/shell/{sidebar,topbar,command-palette,notifications,theme-toggle,persona-menu}.tsx`, `src/securedpd/ui/reactbits/*`
- Modify: `src/app/globals.css` (Daylight + Obsidian tokens), `src/app/layout.tsx`, `src/app/page.tsx` (redirect to `/command-centre`), `src/middleware`/`proxy.ts` (allow new routes)
- Test: `e2e/securedpd/shell.spec.ts`

**Interfaces:**
- Produces: `<ConsoleShell>`; `NAV: NavItem[]` (`{ href, label, icon, roles: Role[], live?: boolean, badge?: () => number }`); live routes force `.dark` on the content area via `live: true`.

- [ ] Step 1: Write `shell.spec.ts`: visiting `/command-centre` shows sidebar items "Command Centre, People, Visitors, Vehicles & Parking, Zones & Access, Cameras, Incidents, Live Location, Emergency, Digital Access, Audit & Activity, Reports, Settings"; ⌘K opens palette; theme toggle switches `html.dark`.
- [ ] Step 2: Run `npx playwright test e2e/securedpd/shell.spec.ts` → FAIL.
- [ ] Step 3: Remove parking/billing/kiosk code; add tokens; add React Bits components (`npx shadcn@latest add` from reactbits registry: Aurora, ShinyText, CountUp, SpotlightCard, AnimatedList, GlareHover, StarBorder, BlurText, Magnet); build shell matching mockup `visual-style-v2.html`.
- [ ] Step 4: Run the spec + `npx tsc --noEmit` → PASS.
- [ ] Step 5: Commit `feat(shell): SecuredPD console shell and theme`.

### Task 2: Data layer, audit core and action helpers

**Files:**
- Create: `src/securedpd/data/{types,ids,store,actor,audit,errors}.ts`, `src/securedpd/data/seed/*`, `src/securedpd/ui/use-action.ts`, `src/securedpd/ui/{confirm-dialog,reason-dialog,row-actions,data-table,page-header,status-badge,empty-state}.tsx`
- Test: `tests/securedpd/audit.test.ts`, `tests/securedpd/store.test.ts`

**Interfaces:**
- Produces: `useDB` (state keyed by collection: `employees, departments, devices, sessions, logins, vehicles, vehicleSessions, parkingAreas, zones, accessPoints, rules, schedules, accessRequests, cameras, clips, incidents, visitors, visits, presence, emergencies, workstations, challenges, notifications, audit, restoreRequests, ipAllowlist, retention, settings, reports`); `resetDemo(): void`; `getActor(): Actor` (`{ personaId, name, role, ip, device:{id,model,os}, site }`); `setPersona(id)`; `recordAudit(input: AuditInput): AuditRecord`; `softDelete(collection, id, reason): void` (throws `ValidationError` on blank reason); `ValidationError`, `PermissionError`.

- [ ] Step 1: Tests — `recordAudit stamps actor ip device and site`; `softDelete with blank reason throws ValidationError`; `softDelete sets deletedAt deletedBy reason and writes DELETE audit`; `persists across store rehydrate`; `resetDemo restores seed counts (employees 120, vehicles 160, cameras 48, zones 36)`.
- [ ] Step 2: Run `npx vitest run tests/securedpd` → FAIL.
- [ ] Step 3: Implement; seed is deterministic (seeded PRNG `mulberry32(20261222)`).
- [ ] Step 4: Run → PASS.
- [ ] Step 5: Commit `feat(data): persisted demo data layer with audit trail`.

### Task 3: People, departments, biometrics

**Files:** `src/securedpd/services/{people,departments,biometrics}.ts`; routes `(console)/people`, `people/[id]`, `people/new`, `people/departments`, `people/biometric-review`; test `tests/securedpd/people.test.ts`
**Interfaces:** Produces `createEmployee, updateEmployee, setEmployeeStatus(id, status, reason), deleteEmployee(id, reason), enrolBiometrics(id, captures), resolveException(id, outcome, note), createDepartment, moveDepartment, setDepartmentHead`. Consumes Task 2.
- [ ] Step 1: Tests — `suspending revokes devices and ends sessions`; `duplicate employee id rejected`; `enrolment needs 3 captures passing quality and liveness`; `circular reporting line rejected`.
- [ ] Step 2: FAIL. Step 3: implement services + screens (table with search/filters/bulk/export; ⋮: View, Edit, Suspend/Reactivate, Revoke devices, Sign out everywhere, Re-enrol biometrics, View activity, Delete; profile tabs Overview/Biometrics/Devices/Sessions & logins/Access/Vehicles/Activity/History; 5-step create wizard with simulated camera capture + quality/liveness meters; org tree/chart; review queue side-by-side).
- [ ] Step 4: PASS + `tsc`. Step 5: Commit `feat(people): people, departments and biometric review`.

### Task 4: Devices, sessions and Audit & Activity

**Files:** `services/{devices,audit-admin,security}.ts`; routes `(console)/audit/{page,logins,sessions,devices,deleted,sensitive,risk,integrity,settings}`; test `tests/securedpd/audit-admin.test.ts`
**Interfaces:** Produces `revokeDevice, markDeviceLost, endSession(id, reason), endAllSessions(userId, reason), requestRestore(auditId, note), decideRestore(id, approve)` (throws `PermissionError("A different administrator must approve")` if same persona), `verifyIntegrity(): {ok, checked, brokenAt?}`, `setIpAllowlist, requestBreakGlass, decideBreakGlass, setRetention`.
- [ ] Step 1: Tests — `restore by same persona blocked`; `approved restore clears deletedAt and keeps id`; `verifyIntegrity detects tampered record`; `endAllSessions closes every open session`.
- [ ] Step 2–5: FAIL → implement (hash chain via `crypto.subtle` SHA-256 over canonical JSON; screens with IP/geo/device columns, map of login locations, risk detections with explanations, deleted register with restore flow) → PASS → commit `feat(audit): activity, sessions, devices and deleted-records register`.

### Task 5: Zones & Access
**Files:** `services/access.ts`; routes `(console)/zones`, `zones/[id]`, `zones/rules`, `zones/schedules`, `zones/requests`; test `tests/securedpd/access.test.ts`
**Interfaces:** Produces `evaluateAccess(personId, accessPointId, at: Date): {allow, reason}`, `createZone, updateZone, createRule, deleteRule, createSchedule, submitAccessRequest, decideAccessRequest, effectivePermissions(personId)`.
- [ ] Tests: `outside schedule denies with SCHEDULE_OUTSIDE_WINDOW`; `suspended person denied DEVICE_OR_IDENTITY_REVOKED`; `expired temporary grant denied`; `high-security grant needs two approvals`. FAIL → implement (zone tree, zone detail tabs, rule builder, schedule calendar, request inbox) → PASS → commit.

### Task 6: Vehicles & Parking
**Files:** `services/vehicles.ts`; routes `(console)/vehicles`, `vehicles/[id]`, `vehicles/sessions`, `vehicles/sessions/[id]`, `vehicles/parking`; test `tests/securedpd/vehicles.test.ts`
**Interfaces:** Produces `decideVehicleSession(input): VehicleSession` (rules BR-003/BR-004), `manualDecision(id, decision, reason)`, `createVehicle, setOwners, suspendVehicle, allocateBay`.
- [ ] Tests: `low-confidence face → manual_review`; `unknown occupant → manual_review`; `all verified + plate authorised → allowed with bay`; `unauthorised plate → manual_review`. FAIL → implement (register, session log, session detail with occupant cards + plate crop + decision trail, parking map with bays) → PASS → commit.

### Task 7: Cameras (Obsidian)
**Files:** `services/cameras.ts`; routes `(console)/cameras`, `cameras/[id]`, `cameras/registry`, `cameras/health`; components `ui/camera-tile.tsx`
**Interfaces:** Produces `createCamera, updateCamera, disableCamera(id, reason), saveClip(cameraId, from, to, label), openBarrier(accessPointId, reason)`.
- [ ] Test `disable camera raises health alert and audit`. Implement wall (1/4/9/16 layouts, full screen), detail (simulated live with moving detection boxes, timeline scrubber, clips, health), registry CRUD, health. PASS → commit.

### Task 8: Incidents (Obsidian)
**Files:** `services/incidents.ts`; routes `(console)/incidents`, `incidents/[id]`; test `tests/securedpd/incidents.test.ts`
**Interfaces:** Produces `raiseIncident, acknowledge, assign, classify(id, 'confirmed'|'false_positive'|'investigating', note)`, `escalate, addComment, closeIncident(id, note), reopen(id, reason)`, `escalationChain(incident)`.
- [ ] Tests: `unacknowledged critical escalates after SLA`; `close requires note`; `reopen requires reason`. Implement table + board + detail (timeline, evidence clips, involved people, chain). PASS → commit.

### Task 9: Visitors + pass page
**Files:** `services/visitors.ts`; routes `(console)/visitors`, `visitors/[id]`, `app/pass/[id]`; test `tests/securedpd/visitors.test.ts`
**Interfaces:** Produces `registerVisit, approveVisit, checkIn, checkOut, revokePass, sendPass(id, channel)`, `passStatus(visit, now)`.
- [ ] Tests: `pass invalid before approval`; `pass expires at end time`; `watchlist hit blocks auto-approve`. Implement today board, register dialog, approvals, QR pass (qrcode lib), register export. PASS → commit.

### Task 10: Live Location (Obsidian)
**Files:** `services/location.ts`; routes `(console)/location`, `location/people`
**Interfaces:** Produces `lastKnownLocation(personId): {zoneId, at, confidence:'confirmed'|'detected'|'estimated'}`, `occupancy(groupBy)`.
- [ ] Test `washroom zones return counts only, no person ids`. Implement floor plans with presence, people lookup, occupancy charts. PASS → commit.

### Task 11: Emergency (Obsidian)
**Files:** `services/emergency.ts`; routes `(console)/emergency`, `emergency/[id]`; test `tests/securedpd/emergency.test.ts`
**Interfaces:** Produces `startEvacuation(input, confirmText)` (requires typed "EVACUATE"), `markSafe, overrideDoors, notifyAll, closeEmergency(id, note)`, `muster(id)`.
- [ ] Tests: `start requires confirmation text`; `muster lists everyone on site not marked safe`. Implement two-step start, muster board, missing list, overrides, report. PASS → commit.

### Task 12: Digital access + workstation simulator
**Files:** `services/digital.ts`; routes `(console)/digital-access`, `app/workstation`
**Interfaces:** Produces `createChallenge(workstationId), approveChallenge(id, personId), revokeWorkstationSession(id, reason)`.
- [ ] Test `password-only sign-in rejected when mobile authorisation mandatory`. Implement workstation list/sessions, IdP settings, simulator screen (QR + waiting + approved/locked). PASS → commit.

### Task 13: Command Centre, simulation and walk-through
**Files:** `sim/{engine,scenarios}.ts`; route `(console)/command-centre`; `ui/walkthrough-panel.tsx`
**Interfaces:** Consumes services from Tasks 3–12. Produces `startSimulation(), stopSimulation(), runScenario(id)` with scenarios: `vehicle-unknown-passenger, tailgating-finance, low-confidence-face, new-device-login, bulk-delete-alert, visitor-wanders, evacuation-drill, workstation-login`.
- [ ] Test `each scenario produces its expected events and audit records`. Implement dashboard per mockup (status ring, CountUp KPIs, camera wall, AnimatedList feed, floor presence, incident card) and the walk-through panel. PASS → commit.

### Task 14: Reports
**Files:** `services/reports.ts`; route `(console)/reports`
**Interfaces:** Produces `runReport(type, filters): Rows`, `downloadCsv`, `downloadPdf` (jspdf already present), `scheduleReport`.
- [ ] Test `access report filters by zone and date`. Implement catalogue, run, history, schedules. PASS → commit.

### Task 15: Settings
**Files:** `services/settings.ts`; routes `(console)/settings/{general,facilities,roles,escalation,thresholds,notifications,integrations,retention,api-keys,appearance}`
**Interfaces:** Produces `updateSettings(section, patch)`, `testIntegration(kind): {ok, latencyMs, message}`, `createApiKey, revokeApiKey`.
- [ ] Test `threshold change applies to next vehicle decision`. Implement all sections with forms, permission matrix, integration cards. PASS → commit.

### Task 16: Login, personas, profile, notifications
**Files:** `src/app/login` (restyle), `(console)/profile`, `ui/shell/notifications.tsx`
- [ ] Test (e2e) `signing in as Receptionist hides Settings and Audit`. Implement Aurora login with persona picker, my profile & my sessions, notification centre (mark read, mark all, open target). PASS → commit.

### Task 17: Employee / officer mobile web app
**Files:** `src/app/app/{layout,page,bind,pass,zones,requests,visitors,notifications,history,officer}/...`
- [ ] Test (e2e) `binding with valid code shows rotating pass`. Implement phone-frame layout (desktop) / full screen (mobile), device binding, rotating signed QR (30 s), zones, requests, invite visitor, notifications, officer face verify + vehicle exception decisions. PASS → commit.

### Task 18: No-dead-buttons crawl and polish
**Files:** `e2e/securedpd/crawl.spec.ts`
- [ ] Step 1: Crawl test — for every route in `NAV` and every row's ⋮ menu item and every visible button: click → expect one of (dialog opened, URL changed, toast shown, DOM changed). Fail lists offending selectors.
- [ ] Step 2: Run → fix every failure → PASS. Also `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `npm run build`.
- [ ] Step 3: Commit `test(e2e): no dead buttons across SecuredPD`.
