# SecuredPD integration API

For devices and connected systems: ALPR gates, door controllers, cameras / VMS, HRMS and SIEM.

## Keys

Create a key in **Settings → API keys** with only the scopes it needs. The secret (`spd_live_…`) is shown
once; SecuredPD keeps only its SHA-256. Send it on every call:

```
Authorization: Bearer spd_live_…
```

Revoking a key takes effect on the next call. Each key is limited to 1,200 requests a minute. Events run as
`SecuredPD · integration (<key name>)` and are recorded in the audit trail like any other action.

| Scope | Allows |
|---|---|
| `gates:write` | `POST /api/v1/ingest/gate-read` |
| `access:decide` | `POST /api/v1/ingest/door-decision` |
| `cameras:write` | `POST /api/v1/ingest/face-sighting`, `POST /api/v1/ingest/camera-health` |
| `employees:write` | `POST /api/v1/ingest/hrms/employees` |
| `audit:read` | `GET /api/v1/export/audit` |

Errors: `401` missing, unknown or revoked key · `403` missing scope or rate limit · `422` invalid body
(`issues` lists each field).

## Endpoints

### `POST /api/v1/ingest/gate-read`: plate and occupants at a vehicle gate
```json
{ "plate": "WB 02 AB 1234", "plateConfidence": 0.95, "gateId": "ap-g-2-1", "direction": "in",
  "occupants": [{ "seat": "driver", "personId": "emp-011", "visitId": null, "confidence": 0.94, "quality": 0.9, "status": "verified" }] }
```
Returns the vehicle session with the decision (`allowed`, `manual_review`, `denied`), the reasons and any bay assigned.

### `POST /api/v1/ingest/door-decision`: should this door open for this person?
```json
{ "accessPointId": "ap-ta-vlt-1", "personId": "emp-050" }
```
Returns `{ "allow": false, "reason": "No rule grants this person access to this zone", "zone": "Treasury Vault" }`.
An allowed entry also updates the person's location (just inside that door).

### `POST /api/v1/ingest/face-sighting`: a face seen by a camera
```json
{ "cameraId": "cam-16", "personId": "emp-050", "confidence": 0.93 }
```
`personId: null` for an unrecognised face. Above the face-match threshold the person is located near the
camera; a person without clearance, or an unknown face in a restricted area, opens an incident (one per
camera every 5 minutes).

### `POST /api/v1/ingest/camera-health`
```json
{ "cameraId": "cam-05", "status": "obstructed", "reason": "Lens covered" }
```
`status`: `online`, `offline`, `degraded`, `obstructed`. A change is audited, and faults alert Security.

### `POST /api/v1/ingest/hrms/employees`: up to 500 employees per call
```json
{ "employees": [{ "empId": "HQ9001", "name": "Riya Sen", "email": "riya.sen@hqcampus.in", "phone": "+91…",
  "departmentCode": "FIN", "designation": "Analyst", "status": "active", "managerEmpId": "HQ0042" }] }
```
New people get the basic `employee` role (platform roles are managed in SecuredPD). Changes apply field by
field. `terminated` or `suspended` revokes the person's phones and ends their sessions at once. Returns
counts and the rows rejected, with reasons.

### `GET /api/v1/export/audit?after=<seq>&limit=500[&format=cef]`: SIEM feed
Audit records after `seq`, oldest first, at most 1,000 per call. JSON:
`{ "records": [...], "next": 1234, "more": true }`. Poll again with `after=next`. Each record carries `hash` and
`prevHash`, so the receiver can check the chain: each `prevHash` equals the previous record's `hash`. With
`format=cef` the body is one CEF line per record, and the `x-next-after` and `x-more` headers carry the cursor.
