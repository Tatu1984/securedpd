# SecuredPD: client demo script

About 25 minutes. Everything runs on this Mac: the console (`securedpd`, :3100), the API (`securedpd-api`, :4100)
and the gate AI services (plate reader :8090, face service :8091, gate page :8092).

## Before the client joins

1. Start everything, in production mode (fast, nothing compiles while you click):

   ```bash
   cd ~/Desktop/projects/securedpd-api
   scripts/demo.sh start --build   # first time, or after any code change; later just: scripts/demo.sh start
   scripts/demo.sh status          # all five should say "up"
   ```

   If ports 3100/4100 are taken by dev servers (`pnpm dev`), stop those first, or demo on the dev servers.
2. Optional clean slate (clears all earlier activity: reviews, incidents, test captures):

   ```bash
   scripts/demo.sh reset     # base demo data + the gate demo people, faces and vehicles again (about 30 s)
   ```

   Do it before the client joins, never during the demo; afterwards sign in again.
3. Open http://localhost:3100 in a clean browser window, full screen. Keep a second window ready for the gate and
   door stations.
4. **Region**: for a US client, sign in as the CSO, click the flag button in the top bar → **United States** → confirm.
   The demo is rebuilt in about a second: US names, phone numbers, Chicago campus and Central time, US plates
   (California, Texas, New York, Illinois) on the gate demo cars, US formats and US English. Switch back the same
   way. Each switch is also a clean reset, so do it before the client joins. In the US region the CSO persona is
   **Michael Carter**.
5. Click through once (Command Centre, Gate cameras, Snapshots) so the first screens are warm.

Stop afterwards with `scripts/demo.sh stop`.

## 1. Sign in (1 min)
`/login` → click **Sudipto Mitra, Chief Security Officer**, then **Sign in as Sudipto Mitra**. The real sign-in is work email plus a number-match approval on
the bound phone; the one-click personas exist for demos.

## 2. Command Centre (2 min)
The live picture: incidents by severity, people on site, held vehicles, camera health, doors overridden. Every tile
opens its module; nothing needs a reload.

## 3. Gate with real AI (5 min)
**Vehicles & Parking → Gate cameras**. Click a demo scenario (bottom of the page): it fills both camera views
with the demo captures. Then press **Send to gate**; the decision card shows the plate read, the matched driver and
the reasons, with "expected …" ticked. Run:
- *Aarav Ghosh drives their own car*: plate read, face matched → **Allowed**, bay assigned.
- *A stranger drives Tanvi Ghosh's car* → **Manual review** (driver unidentified).
- *Blocked car* → **Denied**.

**Open gate station** → drag the window aside: the screen at the barrier. **Simulate an arrival** → **Capture &
send** → Welcome / Please wait / Entry refused. It never shows who was recognised.

**Gate sessions**: the captures are there with the driver's name; approve a *Needs review* row with ✓ and say how
the occupants were verified.

## 4. CCTV snapshots (4 min)
**Cameras → Snapshots**, demo scenarios:
- *Unknown person at the Treasury Vault* → critical incident with the snapshot as evidence.
- *Three people through the Analytics Lab door on one badge* → tailgating incident.
- *Cafeteria camera covered* → camera **Obstructed**, Security alerted. (*back to normal* restores it.)

Show them in **Incidents**.

## 5. Doors, including offline (4 min)
**Zones & Access** → a door's ⋮ menu → **Open door station**. Tap people on the reader: **Door unlocked** or
**Access denied** with the reason. **Simulate network loss**: the door keeps deciding from its signed cache.
**Restore network**: the taps sync, each once, in order. From the console, **Open once** shows *Opened by Security*.

## 6. Emergency (3 min)
**Emergency → Start an evacuation** (type EVACUATE): egress doors unlock, everyone is alerted. The muster board
shows who is unaccounted for, alert delivery and door overrides. Mark people safe → **Close** with a summary.

## 7. Audit, the closing point (3 min)
**Audit & Activity**: everything just done, with who, what, when, IP, device, before/after values.
**Integrity → Verify full archive**: the hash chain and the signed anchors check out.

## 8. Optional (2 min)
- **Reports → Patterns**: repeat tailgating, refused taps, off-hours entries, vehicles held repeatedly.
- Sign out, sign in as **Manish Paul, Security Officer**: the role sees only what an officer may.

## 9. Your own face (enrol once, then gate, door and phone)
1. **People** → open the CSO (Sudipto Mitra / Michael Carter) → **Re-capture faces** → use the webcam, at least 3
   captures that pass quality and liveness → enrol. It survives region switches.
2. **Gate**: Gate cameras (or the gate station) → pick a car scenario → driver camera **Use webcam** → Capture →
   Send to gate. Your face is matched live.
3. **Door**: open a door station → **Start face reader** → **Check face** → *Door unlocked* with your name. Hold up
   a photo or another person: refused.
4. **Phone**: `/app` → tap yourself in the list → **Tap phone** → Face ID checks you before the door opens; sign-in
   approvals from the console ask for Face ID too.

## 10. Datasent vault (Settings → Datasent vault)
Encode now (24 h of access activity, 20×+ smaller, fingerprinted), Verify all, and Restore (reason required,
audited; face data never shown). Until Datasent issues the evaluation license it runs on the labelled stand-in.

## Things to know while presenting
- **How the gate "cameras" work in this POC**: there is no live video. Each scenario is a real photo of a car (the
  plate) and a photo of the driver, kept in `securedpd-api/demo-data/`. The console sends both to the API, which runs
  the real plate reader and the real face match and liveness check, then decides. Live cameras would send the same
  two images.
- **Demo faces** come from a public research dataset (LFW), shown under Indian demo names. Some are recognisable
  public figures; if asked, say so plainly ("public research photos stand in for your staff").
- **SMS and email are not configured** on this demo, so Alert delivery and Settings → Message outbox show them as
  *not configured*; push (the phone app's inbox) is delivered.

## If something goes wrong
- A screen looks stale: refresh it.
- A gate or snapshot upload says the reader is not reachable: `scripts/gate-ai.sh start` in `securedpd-api`.
- Anything else: `scripts/demo.sh stop && scripts/demo.sh start`.
