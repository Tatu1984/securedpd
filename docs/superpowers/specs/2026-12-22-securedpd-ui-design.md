# SecuredPD — Complete UI/UX Build (stage 1) — Design

Date: 2026-12-22 · Status: approved by user ("perfect now build") · Source of truth for scope: `deliverables/SecuredPD_Developer_Document.docx` and `SecuredPD_Scope_of_Work.docx`

## Intent

SecuredPD extends the Smart-Parking product into the Integrated Institutional Security & Access Management Platform. Two product changes from Smart-Parking: **cameras replace kiosks** (no screen at the entrance; cameras read plates and faces, the gate decides) and **nothing is charged** (no billing, payments, wallet, tokens, tariffs).

The user wants the entire product to function end to end with dummy data, with a proper walk-through of every feature — biometrics, ALPR and everything else. Stage 1 (this design) is the complete UI/UX: every screen, popup, button, three-dot menu, follow-through and toast. **Nothing is left to be done later**: no dead buttons, no "coming soon", no placeholder pages.

## Goals

- Every module in the documents (13) has complete screens: list, detail, create, edit, delete, and every row/three-dot action with its dialog, confirmation and toast.
- Every action really changes data, and the change is visible everywhere and survives reload.
- Every state-changing action is recorded in the audit trail with actor, IP, device and site (Module 12 is visible across the product).
- A live simulation drives the Command Centre (vehicles arriving, face/plate detections, logins, incidents) and a guided walk-through triggers each scenario on demand.
- Empty, loading and error states exist for every list and panel.

## Non-goals (stage 1)

- Real camera streams, real face/plate models, real gate hardware (simulated with realistic data and images).
- Native React Native app (the employee/officer app is a mobile web app inside the same product).
- Production security hardening (comes with the backend stage).

## Anti-goals

- Any visible button, menu item or link that does nothing.
- Screens that look finished but do not persist changes.
- Naive / plain-looking UI (user rejected the first round as "way too naive").

## Approach (chosen: option 1 of 3)

1. **Working UI on a dummy-data layer (chosen).** Real screens in the SecuredPD Next.js app, backed by a typed client-side data layer with realistic seed data. Every action mutates data and persists (localStorage). The service layer has the same shape as the future API, so the Neon/Prisma backend replaces it later without rewriting screens.
2. Wire every screen to the real database from the start — rejected: UI stage becomes much slower.
3. Static designs (Figma/mockups) first — rejected: nothing clickable, double work.

## Visual design (approved)

Look **C**: "Daylight" (warm light glass, Infinititech orange `#F58232`, soft depth) for admin pages; "Obsidian" (dark glass, violet/cyan/orange aurora, neon detections) for live screens — Command Centre, Cameras, Incidents, Emergency, Live Location. A light/dark toggle for everyone. Reference mockup: `.superpowers/brainstorm/*/content/visual-style-v2.html`.

- Components: shadcn/ui (new-york, already in repo) + React Bits (Aurora, Shiny Text, Count Up, Spotlight Card, Animated List, Glare Hover, Star Border, Blur Text, Magnet).
- Bento grids, glass cards, sparkline charts (recharts), detection boxes over camera stills, sonner toasts with Undo, three-dot menus with icons and shortcuts, ⌘K command palette.
- Font: Geist / Geist Mono (already configured).

## Architecture of the UI stage

- Stack (existing): Next.js 16 App Router, React 19, Tailwind 4, shadcn, zustand, recharts, sonner, react-hook-form + zod, lucide.
- `src/securedpd/` holds the new product code:
  - `data/types.ts` — domain types for all modules.
  - `data/seed/*` — deterministic realistic dummy data (Indian institution context: Kolkata HQ campus, departments, ~120 employees, vehicles with Indian plates, cameras, zones, visitors, incidents, logins with IPs and devices, audit history).
  - `data/store.ts` — zustand store with `persist` (localStorage), plus `reset demo data`.
  - `data/services/*` — async service functions per module (`people.suspend(id, reason)` …). Every mutation goes through `audit.record()` which stamps actor, role, simulated client IP, device, site and before/after diff.
  - `sim/` — simulation engine (interval events) + scenario scripts for the walk-through.
- Routes: replace parking pages under `src/app/dashboard/*` with SecuredPD routes; remove kiosk, pay, find-car, wallet, tokens, transactions, slots pricing. Keep login (restyled) with demo persona sign-in (role decides what is visible).
- Mobile web app at `/app/*` (employee + officer mode), visitor pass at `/pass/[id]`, workstation sign-in simulator at `/workstation`.

## Screen inventory (stage 1 scope)

1. **Command Centre** (dark): status ring, KPIs (count-up), live camera wall with detections, live event feed, floor presence, open incidents, quick actions.
2. **People**: table (search, filters, bulk select, export), row ⋮ (view, edit, suspend/reactivate, revoke devices, sign out sessions, re-enrol biometrics, activity, delete with reason); profile tabs: Overview, Biometrics, Devices, Sessions & logins, Access, Vehicles, Activity, History; create wizard (details → department/manager → face capture with quality/liveness simulation → device binding code → review).
3. **Departments & hierarchy**: tree + org chart, CRUD, move, set head/manager.
4. **Biometric review queue**: side-by-side capture vs reference, score, reason; approve / reject / request re-enrol.
5. **Vehicles & Parking**: vehicle register, owners, vehicle sessions (entry/exit log), session detail (driver, occupants, plate read, snapshots, decision trail), manual approve/deny, exceptions, parking areas/bays map and allocation.
6. **Zones & Access**: facility → building → floor → zone tree, zone detail (access points, cameras, who has access), permission rules, schedules & holidays, access requests (approve/reject), effective-permissions preview, anti-passback/tailgating settings.
7. **Cameras** (dark): camera wall, camera detail (simulated live view with detections, timeline, clips, health), registry CRUD, health dashboard, ⋮ (full screen, open barrier, save clip, raise incident, disable).
8. **Incidents** (dark): list + board by status, detail (timeline, evidence, involved people, escalation chain, comments), acknowledge, assign, classify (confirmed / false positive / investigating), escalate, close, reopen.
9. **Visitors**: today board, register visit, host approval, check-in/out, QR pass preview + send (SMS/email simulated), escort, watchlist check, revoke, visitor register export.
10. **Live Location** (dark): floor plans with presence, people search → last confirmed location with confidence, department/room occupancy, washroom aggregate counts only.
11. **Emergency** (dark): start evacuation (two-step confirm), muster dashboard, missing list, mark safe, door overrides, notify, close + report, drill history.
12. **Digital access**: workstations, workstation sessions, sign-in challenges, IdP/SSO settings, revoke.
13. **Audit & Activity** (new module): audit search, login activity (IP, geo, device, result), active sessions, device inventory, deleted-records register + maker-checker restore, sensitive-data access log, risk detections, integrity verification, IP allowlist, break-glass, retention policies.
14. **Reports**: catalogue, run with filters, real CSV/PDF download, schedules.
15. **Settings**: institution & facilities, roles & permission matrix, escalation policies, AI thresholds (face, ALPR), notification preferences, integrations (HRMS, Entra ID/AD, MDM, SIEM, SMS/email) with test connection, retention, API keys, appearance.
16. Global: ⌘K palette, notifications centre, profile & my sessions, theme toggle, simulation/walk-through panel, reset demo data.
17. **Employee/officer mobile web app**: sign-in + device binding, rotating access QR, my zones, access requests, invite visitor, notifications, history; officer mode: face verify, vehicle exception decisions.
18. **Workstation sign-in simulator** and **visitor pass page**.

## Decisions made by Claude (user may override)

- Visitors are registered by receptionist or host in the portal (no self-service kiosk); pass sent by SMS/email; cameras recognise at the gate.
- Look C chosen (user said "perfect" to both directions without picking one; C combines them, as recommended).
- Demo sign-in by persona (Super Admin, CSO, Security Officer, Department Head, Receptionist, Auditor, Employee) so role-based views can be walked through.
- Dummy data persisted in the browser for stage 1; Neon DB (credentials in `.env`, git-ignored) is wired in the backend stage.

## Left to the builder

Component-level layout details, exact seed volumes, simulation timings, and which React Bits component goes on which card, within the look above.
