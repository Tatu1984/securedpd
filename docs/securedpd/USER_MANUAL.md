# SecuredPD: user manual

For security officers, supervisors, the CSO, receptionists and administrators. Updated 2026-12-23.
The proof of concept (POC) runs some devices as screens on a computer instead of real hardware; each section says
which. Administrators: see [ADMIN_GUIDE.md](ADMIN_GUIDE.md) for setup and the runbook.

---

## 1. Signing in

- **Console** (`/login`): type your work email. Your bound phone shows three numbers; tap the one the console shows.
  A wrong number refuses the sign-in and raises a risk alert. (Demo builds also offer one-click demo personas.)
- **Workstations** (`/workstation`): type your username; approve on your phone.
- **Phone app** (`/app`): bind it once with the code your administrator issues (People → person → Devices).
- Sessions end after the idle time in Settings → Security, and at once if your phone is revoked.
- From a network outside the IP allowlist the console shows the break-glass screen: ask the CSO for access.

## 2. Command Centre

The live picture: incidents by severity, people on site, held vehicles, camera health, doors overridden. Every tile
links to its module. Everything updates live without reloading.

## 3. Vehicles & Parking

### 3.1 Gate sessions (`Vehicles & Parking → Gate sessions`)
Every vehicle at a gate: plate and read confidence, driver, occupants, decision and reasons, bay.
- **Needs review** rows have ✓ (approve) and ✗ (refuse). Record how you verified the occupants. A refusal raises an
  incident.
- Open a row for the full session: occupants, matched people, and — for an unidentified face — **Show captured face**
  (each view is logged as a sensitive view; the crop is deleted once the review is decided).
- Officers can do the same from the phone app's **Gate** tab (Officer mode), including **Show captured face**.

### 3.2 The gate station (POC device screen)
The screen at the gate. Press **Open gate station** (Gate sessions or Gate cameras page), then drag the new window to
the gate's screen. It pairs itself with its own key.
1. **ANPR camera**: upload the number-plate image (or drop it). **Driver camera**: upload the driver's face (optional).
   Or click a car in **Simulate an arrival**.
2. **Capture & send**. The barrier display shows **Welcome** (barrier opens, bay if assigned), **Please wait** (an
   officer will check: the reasons are listed) or **Entry refused**.
3. **Next vehicle** clears the screen.
The station never shows who was recognised. Every capture appears at once in Gate sessions with the driver's name.

### 3.3 Gate cameras (`Vehicles & Parking → Gate cameras`)
The same check inside the console, for officers: both images, plate and face boxes, the matched person and the
decision, plus demo scenarios with the expected result.

### 3.4 Vehicle register and Parking
Register vehicles to their owners (Indian plate formats), suspend or block a vehicle with a reason, set its
validity. Parking shows bays per area; full staff car parks mean allowed cars get no bay until one exits.

## 4. Zones & Access

- Zones carry a classification (general, restricted, high-security, private), tailgating detection and escort rules.
- **Who has access**, rules, schedules and temporary access requests (approve / reject with a note).
- **Access points** (⋮ menu on each door): **Open door station**, **Open once (pulse)**, **Hold unlocked**,
  **Lock (deny all)**, **Back to normal**. Every change is audited and reaches the door within seconds.
- **Lock down** a zone (zone ⋮ menu): every door locks; only Security can open them; fire release still works.

### 4.1 The door station (POC device screen)
Stands in for a door controller and reader. Open it from the access point's ⋮ menu → **Open door station**.
- **Reader**: each button is one tap of that person's phone or badge. The door shows **Door unlocked** (relocks in
  5 s) or **Access denied** with the reason.
- **Online**, SecuredPD decides. **Offline** (press **Simulate network loss** to demonstrate), the door decides from
  its **signed permission cache** and queues the taps; **Restore network** sends them, each once, in order.
- The cache panel shows the signature check, version, door mode and validity. A suspended person, a lockdown or a
  door mode reaches the door within about 4 seconds; **Open once** from the console shows **Opened by Security**.
- **Door camera**: after people go through, upload what the camera saw. More people than credentials accepted in the
  last 2 minutes raises a **tailgating** incident.

## 5. Cameras

- **Camera wall**, **Registry**, **Health** (offline, degraded, obstructed), **Clips & evidence**.
- **Snapshots** (`Cameras → Snapshots`, POC): choose a camera, upload a snapshot (or pick a demo scenario), press
  **Analyse snapshot**. SecuredPD:
  - counts people (shown on the camera and, at muster points, on the evacuation board);
  - identifies faces: recognised people appear on **Live Location** near that camera; an unknown person, or someone
    without clearance, in a restricted zone raises an incident;
  - at a door with tailgating detection, raises **tailgating** when more people are in view than credentials;
  - sets the camera **obstructed** (covered lens) or **degraded** (dark, blurred, glare) and alerts Security.
  A snapshot that becomes evidence is attached to the incident (encrypted; **Show snapshot** is logged).

## 6. Incidents

Raise, acknowledge, assign, comment, escalate, close (with false-positive). Unacknowledged critical incidents
escalate automatically after the time in Settings → Escalation. Evidence shows clips and camera snapshots.

## 7. People

Add a person, bind their phone, **enrol biometrics** (camera, or **Upload photos**: at least 3 that pass quality and
liveness; a duplicate identity is refused), suspend, re-enrol, delete biometrics (with a reason). Biometric review
lists faces waiting for a decision.

## 8. Visitors

Register a visit (host, time, zones). Approved visitors receive their **pass by SMS and email** (when those channels
are configured). Reception checks them in and out; the host is told when their visitor arrives. Watchlisted
visitors need Security's approval.

## 9. Emergency

**Start an evacuation** (type EVACUATE): egress doors unlock, everyone on site is alerted (push, SMS, email per
Settings → Notifications). The muster board shows who is not yet accounted for, **Alert delivery** (sent / failed per
channel), **Counted on muster cameras** (from snapshots at muster points), door overrides. Mark people safe, then
**Close** with a summary: doors return to normal.

## 10. Live Location

Where people are, per floor, with the accuracy circle and the source (door tap, face camera, offline door). Private
rooms show counts only.

## 11. Audit & Activity

- **Audit trail**: who did what, to what, when, from which IP and device, with before/after values. Older records:
  **Load older records**.
- **Integrity**: **Verify now** (recent records) and **Verify full archive** (the whole hash chain in the database).
- Logins, sessions, devices, deletions (with restore by a second administrator), sensitive views, network, risk.

## 12. Reports

- **Reports**: access decisions (doors, readers including offline decisions, and the vehicle gate), vehicle entries,
  incidents, visitors, logins, devices, audit trail, occupancy, evacuations, and **Repeated violations & patterns**.
  Download as CSV or PDF; **Schedule** a report and it is emailed as CSV to the recipients.
- **Patterns** (`Reports → Patterns`): repeat tailgating and restricted-zone entries per person (30 days), repeated
  refused taps (24 h), off-hours entries (7 days), vehicles repeatedly held or refused (30 days), unknown people
  returning to a camera (7 days), first entries to high-security zones. Each finding links to its evidence. Findings
  inform; they never change anyone's access by themselves.

## 13. Settings (administrators)

Institution, facilities, floor plans (upload and trace), roles & permissions (the role matrix), escalation, AI &
security thresholds (face match, liveness, quality, ALPR, tailgating window, off-hours), **Notifications** (which
events go by push / email / SMS), **Message outbox** (every message sent or not sent, and why; send a test),
integrations, retention, **API keys** (gate and door stations appear here; revoke to unpair), appearance.
