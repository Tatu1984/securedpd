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
2. Open http://localhost:3100 in a clean browser window, full screen. Keep a second window ready for the gate and
   door stations.
3. Click through once (Command Centre, Gate cameras, Snapshots) so the first screens are warm.

Stop afterwards with `scripts/demo.sh stop`.

## 1. Sign in (1 min)
`/login` → **Sudipto Mitra, Chief Security Officer**. The real sign-in is work email plus a number-match approval on
the bound phone; the one-click personas exist for demos.

## 2. Command Centre (2 min)
The live picture: incidents by severity, people on site, held vehicles, camera health, doors overridden. Every tile
opens its module; nothing needs a reload.

## 3. Gate with real AI (5 min)
**Vehicles & Parking → Gate cameras**, demo scenarios:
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

## If something goes wrong
- A screen looks stale: refresh it.
- A gate or snapshot upload says the reader is not reachable: `scripts/gate-ai.sh start` in `securedpd-api`.
- Anything else: `scripts/demo.sh stop && scripts/demo.sh start`.
