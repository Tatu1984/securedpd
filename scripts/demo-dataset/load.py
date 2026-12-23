#!/usr/bin/env python3
"""
Loads the gate demo dataset (scripts/demo-dataset/build.py) into a running SecuredPD, through its integration
API like any real feed: employees (HRMS), face enrolment from photos, vehicle register.

    .venv-gate/bin/python scripts/demo-dataset/load.py     (SecuredPD on SPD_URL, face service running)

Uses SPD_DATASET_API_KEY from .env (scopes employees:write, biometrics:write, vehicles:write). If it is
missing and demo sign-in is on, a key is created as the Super Administrator and saved to .env (never printed).
Running it again is safe: employees and vehicles are updated, faces re-enrolled.
"""
from __future__ import annotations

import base64
import json
import os
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("DATASET_DIR", Path.home() / "sparking-demo/datasets/securedpd-demo"))
SPD = os.environ.get("SPD_URL", "http://localhost:3100").rstrip("/")
SCOPES = ["employees:write", "biometrics:write", "vehicles:write"]


def env_get(name: str) -> str:
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip().strip('"')
    return ""


def api_key() -> str:
    key = env_get("SPD_DATASET_API_KEY")
    if key:
        return key
    s = requests.Session()
    r = s.post(f"{SPD}/api/v1/auth/login", json={"personaId": "p-super"}, timeout=20)
    if r.status_code != 200:
        sys.exit(f"Could not sign in as the Super Administrator ({r.status_code}: {r.text[:200]}). Create a key with scopes {', '.join(SCOPES)} in Settings → API keys and put it in .env as SPD_DATASET_API_KEY.")
    r = s.post(f"{SPD}/api/v1/actions", json={"name": "ops.createApiKey", "args": ["Demo dataset loader", SCOPES]}, timeout=20)
    if r.status_code != 200:
        sys.exit(f"Could not create the API key ({r.status_code}: {r.text[:200]})")
    body = r.json()
    secret = (body.get("result") or body).get("secret")
    if not secret:
        sys.exit("The API key was created but its secret was not returned")
    with open(ROOT / ".env", "a") as f:
        f.write(f"\nSPD_DATASET_API_KEY={secret}\n")
    print("  created API key 'Demo dataset loader' (saved to .env as SPD_DATASET_API_KEY)")
    return secret


def post(path: str, key: str, body: dict) -> dict:
    r = requests.post(f"{SPD}/api/v1/ingest/{path}", json=body, headers={"Authorization": f"Bearer {key}"}, timeout=120)
    out = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"error": r.text[:300]}
    if r.status_code != 200:
        raise RuntimeError(f"{path}: {r.status_code} {out.get('error')} {json.dumps(out.get('issues') or out.get('photos') or '')}")
    return out["result"]


def main() -> None:
    m = json.loads((DATA / "manifest.json").read_text())
    key = api_key()

    rows = [{k: e[k] for k in ("empId", "name", "email", "departmentCode", "designation", "status")} for e in m["employees"]]
    r = post("hrms/employees", key, {"employees": rows})
    print(f"Employees: {r['created']} created, {r['updated']} updated, {r['unchanged']} unchanged" + (f", errors {r['errors']}" if r["errors"] else ""))

    ok = 0
    for e in m["employees"]:
        imgs = [base64.b64encode((DATA / p).read_bytes()).decode() for p in e["enrol"]]
        try:
            res = post("biometrics/enrol", key, {"empId": e["empId"], "consent": True, "images": imgs})
            ok += 1
            print(f"  enrolled {e['empId']} {e['name']}: {res['templates']} face templates")
        except RuntimeError as err:
            print(f"  NOT enrolled {e['empId']} {e['name']}: {err}")
    print(f"Faces: {ok}/{len(m['employees'])} enrolled")

    vrows = [{k: v[k] for k in v if k not in ("photo", "source")} for v in m["vehicles"]]
    r = post("vehicles", key, {"vehicles": vrows})
    print(f"Vehicles: {r['created']} created, {r['updated']} updated" + (f", errors {r['errors']}" if r["errors"] else ""))
    print(f"\nUnregistered (for the 'unknown car' test): {m['unregisteredPlate']}")


if __name__ == "__main__":
    main()
