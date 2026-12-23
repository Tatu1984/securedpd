# SecuredPD: admin guide and runbook

For whoever installs, runs and looks after SecuredPD. Updated 2026-12-23. Operators: [USER_MANUAL.md](USER_MANUAL.md).
Integrations and device APIs: [integration-api.md](integration-api.md). Status and QA: [ROADMAP.md](ROADMAP.md).

---

## 1. What runs where

| Part | Where | Port | Start |
|---|---|---|---|
| SecuredPD (console, phone app, stations, API, scheduler) | Next.js app in this repo | 3100 (dev) / `PORT` | `pnpm next dev -p 3100`, or `node server.js` (verifies client IPs) |
| Database | Postgres (Neon) | — | `DATABASE_URL` |
| ALPR service (plates) | `alpr-service/` (fast-alpr, ONNX) | 8090 | `scripts/gate-ai.sh start` |
| Vision service (faces, liveness, people, camera health) | `face-service/` (OpenCV YuNet + SFace, MiniFAS, YOLOX-S) | 8091 | `scripts/gate-ai.sh start` |
| Gate image page / video gate agent | `ai-pipeline/gate_images.py` (8092) or `gate.py` (`GATE_MODE=video`) | 8092 | `scripts/gate-ai.sh start` |

**Several SecuredPD servers may share one database** (since 2026-12-23):
- Each server keeps the state in memory. A write is accepted only if the database is still at the version that
  server last saw (optimistic concurrency, one SQL statement). If another server wrote first, this server catches up
  and runs the action again against the fresh state. No update is lost or doubled, and the audit chain stays linear.
- The servers follow each other's writes through Postgres `LISTEN spd_version`, on a direct (unpooled) connection.
  For Neon, the `-pooler` host is swapped automatically; elsewhere set `SPD_LISTEN_URL`. If notifications are
  unavailable, the server polls the version every 3 s instead.
- Exactly one server runs the scheduler: the one holding the advisory lock on that connection. If it stops, another
  server takes over within about 10–30 s.
- Schema setup takes a database lock, so servers can start together.
- Per-key API rate limits are counted per server.

Measured on 2026-12-23 with two servers on the Neon demo database:
- 40 simultaneous door taps split across both servers: 40 recorded, no duplicate sequence numbers, the same audit head
  on both servers, and the chain verifies.
- The same offline events sent to both servers at once are recorded exactly once.
- A change on one server shows on the other in 0.6–1.2 s.
- Scheduler failover took 10 s.

Throughput is bounded by the database round trip: each write is one round trip, and writes queue per server. Put the
database in the same region as the servers.

`scripts/gate-ai.sh start | stop | status | logs` manages the three AI processes (venv `.venv-gate`, logs in
`.gate-ai/`). Models download on first use and are checksum-verified (`face-service/models.py`). Don't leave them
running unattended in video mode: the webcam stays on and the CPU stays busy.

## 2. Configuration (`.env`)

Never commit `.env`. Keys marked *generated* are created by `scripts/gate-ai.sh` on first start.

| Variable | What |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `SPD_BIOMETRIC_KEY` | 32-byte base64 key that encrypts face templates and captures (*generated*). Losing it makes every template unreadable: back it up with the database. |
| `ALPR_API_KEY`, `FACE_API_KEY` | Keys between SecuredPD and the local AI services (*generated*) |
| `ALPR_URL`, `FACE_URL` | Default `http://127.0.0.1:8090` / `:8091` |
| `SPD_GATE_API_KEY` | The gate agent's SecuredPD key (scope `gates:write`) |
| `SPD_DATASET_API_KEY` | The demo dataset loader's key (created by the loader) |
| `SPD_DEMO_LOGIN` | `on` shows one-click demo personas at `/login`; turn off for a pilot |
| `SPD_SIMULATION` | `on` lets the console simulate cameras, arrivals and scenarios; turn off for a pilot |
| `SPD_JOBS` | `off` disables the 30-second scheduler (expiries, escalation, idle sessions, retention, reports) |
| `SPD_TRUSTED_PROXY_HOPS` | Behind a reverse proxy: how many hops to trust for the client IP |
| `SPD_AUDIT_WINDOW` | Audit records held in memory (default 5000); the full trail stays in Postgres |
| `SPD_PUBLIC_URL` | Base URL used in links inside emails (default `http://localhost:3100`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email for alerts, visitor passes, scheduled reports |
| `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` | SMS (MSG91 Flow API; a DLT-approved template with `##title##` and `##body##`) |
| `SPD_AUDIT_SIGNING_KEY` | ECDSA P-256 private key (PKCS#8 PEM, `\n`-escaped) that signs audit anchors. Generated into `.env` in development only; in production it must come from the key vault and is required. Keep it out of the database and its backups. |
| `SPD_BACKUP_KEY` | 32-byte base64 key that encrypts backups (`scripts/backup`). Generated in development; keep a copy in the key vault: without it no backup can be read. |
| `SPD_LISTEN_URL` | Direct (unpooled) Postgres URL for change notifications and the scheduler lock (default: `DATABASE_URL`, with Neon's `-pooler` host swapped for the direct one) |
| `NEXT_DIST_DIR` | Build directory (default `.next`); the recovery drill uses `.next-drill` |
| `DATASET_DIR` | Demo dataset folder (default `~/sparking-demo/datasets/securedpd-demo`) |

A channel without its settings is not an error: the outbox records "not sent — provider not configured".

## 3. First-time setup

1. `pnpm install`; set `DATABASE_URL`; start SecuredPD. The first request creates the schema and seeds the demo campus.
2. `scripts/gate-ai.sh start` (creates the AI keys and the venv). In SecuredPD create an API key with `gates:write`
   (Settings → API keys) and put it in `.env` as `SPD_GATE_API_KEY`; start again.
3. Optional demo data (16 employees with enrolled faces, 17 vehicles, gate and CCTV scenarios):
   ```
   .venv-gate/bin/python scripts/demo-dataset/build.py         # LFW faces + verified plate photos
   .venv-gate/bin/python scripts/demo-dataset/build_scenes.py  # CCTV snapshots
   .venv-gate/bin/python scripts/demo-dataset/load.py          # employees, faces, vehicles via the API
   ```
   LFW faces are real public figures under made-up names; say so when presenting.
4. Configure SMTP / MSG91 when available; test from Settings → Message outbox → Send a test.

## 4. Devices

- **Gate station** (`/gate-station`) and **door station** (`/door-station`): opened from the console (Open gate
  station / access point ⋮ → Open door station). Each gets its own API key ("Gate station · …", "Door station · …")
  passed in the link's `#fragment` and stored in that browser. To retire a screen: revoke its key in Settings → API
  keys (the screen says it was revoked), or press Unpair on the screen.
- **Door station offline mode**: decisions come from a cache signed by the server's ECDSA P-256 key (created once,
  stored server-side). The station pins the key the first time; a cache signed by another key is refused. The cache
  is valid for 8 hours; past that, or without a verified cache, the door refuses (fail-secure).
- **Phones**: bind with a code from People → person → Devices; revoke there (takes effect at once).
- Real hardware (OSDP / Wiegand panels, cameras, native app) uses the same endpoints: see integration-api.md.

## 5. Data protection

- Face templates and gate / snapshot captures are AES-256-GCM encrypted in `spd_biometrics`; embeddings never reach
  the browser. Captures are deleted when a review is decided and by retention (Settings → Retention, "Gate captures").
- Every view of a face crop or snapshot is logged as a sensitive view. Devices (gate / door stations) learn decisions
  and counts, never identities.
- Phone numbers and email addresses in sent messages stay server-side (`spd_outbox`), visible only with Settings access.
- The audit trail is append-only (a database trigger refuses UPDATE / DELETE) and hash-chained.

## 6. Backups and disaster recovery

**Take a backup:** `node scripts/backup/backup.mjs [--out backups/]`. It copies every `spd_*` table in one consistent
snapshot (REPEATABLE READ), compresses it and encrypts it with AES-256-GCM (`SPD_BACKUP_KEY`). It writes
`securedpd-<time>.spdbak` plus a `.json` manifest with row counts, the audit head and the file's SHA-256.
Short-lived secrets (rate-limit counters, nonces, pending sign-ins) are skipped. It works with any Postgres version,
including Neon (Postgres 18), where a local `pg_dump` 17 would refuse. Schedule it nightly (cron or an Azure
Container Apps job) and copy the files off the database host.

**Keys are not in the backup.** Keep these in the key vault, separately from the backups:
`SPD_BIOMETRIC_KEY` (face templates and captures), `SPD_AUDIT_SIGNING_KEY` (anchors) and `SPD_BACKUP_KEY` (the backup
files). Without the biometric key, the restored templates cannot be read. Without the signing key, the anchors cannot
be checked.

**Restore:** `node scripts/backup/restore.mjs <file.spdbak> --target <postgres url>`. It runs only into an empty
database, and checks the file against its manifest (SHA-256) and its encryption tag. A wrong key, a changed byte or a
truncated file are refused. Then start SecuredPD with `DATABASE_URL` pointing at the new database. It adds the
indexes and the append-only triggers itself.

**Drill (PLT-007):** `scripts/backup/dr-drill.sh`. It backs up the live database and restores it into a brand-new
local Postgres. It starts a second SecuredPD against the restored copy (port 3199, scheduler off), signs in and runs
the full audit check (hash chain + signed anchors). Everything is removed afterwards. Result on 2026-12-23, against the
Neon demo database: backup 2.1 MB; restore, start and verify took 6 s; 1,431 audit records and the signed anchors
intact. Run it after every schema change and before each pilot milestone.

**Point-in-time restore** (undo the last hour) comes from the database service: Neon branches / PITR today, and
Azure Database for PostgreSQL Flexible Server's PITR (7 to 35 days) in production. The scripts above are the portable,
encrypted copy that survives the loss of the whole database service.

## 7. Runbook

| Symptom | Cause | Fix |
|---|---|---|
| "Your session was ended" right after signing in; screens disagree | Dev server hot reload left two copies of the in-memory state | Restart SecuredPD (`pnpm next dev -p 3100`) |
| "The face service is not reachable" / "plate reader is not reachable" | AI services stopped | `scripts/gate-ai.sh status`, then `start`; logs: `scripts/gate-ai.sh logs` |
| Gate station "Plate not readable" | Plate too small, blurred or at a steep angle | Use a sharper capture; real cameras: aim for ≥ 100 px plate width |
| Allowed car gets no bay | Staff car parks are full | Mark exits or add bays (Vehicles → Parking) |
| Door station "This station's key was revoked" | Key revoked in Settings → API keys | Open a new door station from the console |
| Door station refuses everyone while offline | Cache expired (8 h) or never verified | Restore the network; the cache refreshes in 4 s |
| Messages show "not sent — provider not configured" | SMTP / MSG91 settings missing | Add them to `.env`, restart, send a test |
| Email "failed" in the outbox | SMTP refused (credentials, sender, TLS) | The outbox shows the server's error; fix and send a test |
| Audit → Integrity "Chain broken" | A record was altered outside SecuredPD | Treat as a security incident; Verify full archive shows the first broken record |
| Scheduler not running (no expiries / escalation) | `SPD_JOBS=off` or the server is down | Unset `SPD_JOBS`; check the server log (`.next-dev-3100.log`) |

## 8. Before a pilot (Phase 6 checklist)

Turn off `SPD_DEMO_LOGIN` and `SPD_SIMULATION`; run behind TLS with `node server.js` (or set
`SPD_TRUSTED_PROXY_HOPS`); replace the demo campus with the client's sites, floor drawings, people (HRMS) and
vehicles; configure SMTP and MSG91; remove the demo dataset; take a backup and test the restore; security review and
penetration test. Provide `SPD_AUDIT_SIGNING_KEY` and `SPD_BACKUP_KEY` from the key vault. The audit chain is SHA-256
since 2026-12-23, with the chain head signed every 5 minutes (records written before that keep the older demo digest
they were written with, and still verify).
