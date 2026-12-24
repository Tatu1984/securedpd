# SecuredPD

The Integrated Institutional Security & Access Management Platform: gates and number plates, faces and liveness,
CCTV analytics, doors and offline stations, visitors, emergency mustering, and a full audit trail.

This repo is the **front end**: the operator console (13 modules), the gate station and door station screens,
the employee phone app (`/app`), the workstation simulator and visitor passes (`/pass/[id]`).
All data comes from the **SecuredPD API** in the [`securedpd-api`](https://github.com/Tatu1984/securedpd-api) repo.

## How the two fit together

```
Browser ──► console (this repo)  ──/api/* pass-through──►  SecuredPD API (securedpd-api)  ──►  Postgres (Neon)
                                  src/app/api/[...path]                 ▲
                                                                       └── AI services, edge agents, HRMS, SIEM (API keys)
```

- Every `/api/*` request goes to `SPD_API_URL` unchanged, so browsers only talk to the console's address:
  sign-in cookies stay first-party and live updates (SSE) stream through.
- The console passes the browser's IP to the API with `SPD_EDGE_TOKEN`, a secret both sides share.
- Business rules (`src/securedpd/{data,services,sim,lib}`) are owned by the API repo. This repo keeps an exact copy,
  because in the browser each action becomes a call to the API. After changing them in the API repo, run
  `pnpm sync-shared` here; `pnpm check-shared` fails if the copies differ.

## Run locally

Start the API first (see its README), then:

```bash
pnpm install
cp .env.example .env     # SPD_API_URL=http://localhost:4100 and the API's SPD_EDGE_TOKEN
pnpm dev                 # http://localhost:3100
```

Checks: `pnpm typecheck`, `pnpm lint`, `pnpm check-shared`.

## Deploy on Vercel

Import this repo as its own Vercel project (framework: Next.js) and set `SPD_API_URL` (the API project's
production URL) and `SPD_EDGE_TOKEN`. Every push to `main` deploys.

## Documents

`docs/securedpd/`: ROADMAP (phases and QA), USER_MANUAL, ADMIN_GUIDE, CLIENT_DEMO (the demo script).
