#!/usr/bin/env python3
"""
Demo CCTV snapshots for Phase 2 (Cameras → Snapshots), built from the gate demo dataset (build.py first).

Each snapshot is a rendered corridor / door view with people from the dataset placed in it (LFW photos the
system did not enrol from: enrolled employees' held-out photos, and strangers), a CCTV overlay, and for the
camera-health scenes a covered, dark or blurred version. Every scene is checked with the real vision service
(/scene) and kept only if the detector counts the people placed and finds the expected status.

    .venv-gate/bin/python scripts/demo-dataset/build_scenes.py   (face service running)

Writes DATASET_DIR/scenes/: *.jpg and manifest.json.
"""
from __future__ import annotations

import json
import os
import random
import sys
from pathlib import Path

import cv2
import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("DATASET_DIR", Path.home() / "sparking-demo/datasets/securedpd-demo"))
OUT = DATA / "scenes"
W, H = 1280, 720
WHERE = {"cam-04": "Tower A Lobby", "cam-10": "IT Floor", "cam-15": "Treasury Vault", "cam-22": "Analytics Lab", "cam-31": "Muster Point B"}


def env(name: str) -> str:
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip().strip('"')
    sys.exit(f"{name} missing from .env")


KEY = env("FACE_API_KEY")


def scene_check(img: np.ndarray) -> dict:
    data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes()
    r = requests.post("http://127.0.0.1:8091/scene", files={"image": ("s.jpg", data, "image/jpeg")}, headers={"Authorization": f"Bearer {KEY}"}, timeout=60)
    r.raise_for_status()
    return r.json()


def background(rng: random.Random, door: bool) -> np.ndarray:
    """A corridor in one-point perspective: walls, floor, ceiling lights and (optionally) a door at the end."""
    img = np.zeros((H, W, 3), np.uint8)
    wall = np.array([rng.randint(150, 190), rng.randint(160, 195), rng.randint(165, 200)], np.uint8)
    img[:] = wall
    vx, vy = W // 2 + rng.randint(-80, 80), int(H * 0.42)
    floor = np.array([[0, H], [W, H], [vx + 170, vy + 120], [vx - 170, vy + 120]], np.int32)
    cv2.fillPoly(img, [floor], tuple(int(c) for c in (wall * 0.55).astype(int)))
    ceil = np.array([[0, 0], [W, 0], [vx + 170, vy - 120], [vx - 170, vy - 120]], np.int32)
    cv2.fillPoly(img, [ceil], tuple(int(c) for c in np.minimum(255, wall * 1.15).astype(int)))
    cv2.rectangle(img, (vx - 170, vy - 120), (vx + 170, vy + 120), tuple(int(c) for c in (wall * 0.85).astype(int)), -1)
    if door:
        cv2.rectangle(img, (vx - 60, vy - 80), (vx + 60, vy + 120), (70, 85, 105), -1)
        cv2.rectangle(img, (vx + 70, vy - 10), (vx + 95, vy + 30), (40, 40, 40), -1)  # badge reader
        cv2.circle(img, (vx + 82, vy + 20), 4, (60, 200, 60), -1)
    for k in range(4):  # ceiling lights
        t = k / 4
        y = int(t * (vy - 120))
        half = int(120 * (1 - t) + 30 * t)
        cv2.rectangle(img, (vx - half, y + 6), (vx + half, y + 6 + max(3, int(14 * (1 - t)))), (245, 245, 235), -1)
    noise = np.random.default_rng(rng.randint(0, 9999)).normal(0, 4, img.shape)
    return np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)


def place_person(canvas: np.ndarray, photo: np.ndarray, cx: int, bottom: int, height: int) -> None:
    """Pastes a head-and-shoulders photo with a soft oval edge, as a person standing in the corridor."""
    p = cv2.resize(photo, (height, height), interpolation=cv2.INTER_AREA)
    mask = np.zeros((height, height), np.float32)
    cv2.ellipse(mask, (height // 2, int(height * 0.56)), (int(height * 0.40), int(height * 0.50)), 0, 0, 360, 1.0, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), height * 0.04)[..., None]
    x0, y0 = cx - height // 2, bottom - height
    x1, y1 = x0 + height, y0 + height
    sx0, sy0 = max(0, -x0), max(0, -y0)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    part = p[sy0:sy0 + (y1 - y0), sx0:sx0 + (x1 - x0)]
    m = mask[sy0:sy0 + (y1 - y0), sx0:sx0 + (x1 - x0)]
    canvas[y0:y1, x0:x1] = (part * m + canvas[y0:y1, x0:x1] * (1 - m)).astype(np.uint8)


def overlay(img: np.ndarray, label: str) -> np.ndarray:
    out = img.copy()
    cv2.rectangle(out, (0, 0), (W, 34), (0, 0, 0), -1)
    cv2.putText(out, label, (12, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (235, 235, 235), 1, cv2.LINE_AA)
    cv2.putText(out, "2026-12-23  10:42:17", (W - 230, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (235, 235, 235), 1, cv2.LINE_AA)
    return out


def compose(rng: random.Random, photos: list[Path], label: str, door: bool) -> np.ndarray:
    img = background(rng, door)
    n = len(photos)
    slots = sorted(rng.sample(range(n * 2 + 1), n))
    for k, (slot, ph) in enumerate(zip(slots, photos)):
        cx = int(W * (0.5 + slot) / (n * 2 + 1))
        size = rng.randint(250, 300) if n <= 3 else rng.randint(200, 240)
        place_person(img, cv2.imread(str(ph)), cx, H - rng.randint(10, 60), size)
    return overlay(img, label)


def main() -> None:
    m = json.loads((DATA / "manifest.json").read_text())
    emp = {e["empId"]: e for e in m["employees"]}
    strangers = [DATA / s["photo"] for s in m["strangers"]]
    held = lambda e, k=0: DATA / emp[e]["gate"][k]  # noqa: E731
    name = lambda e: emp[e]["name"]  # noqa: E731
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.jpg"):
        f.unlink()

    plans = [
        {"id": "lobby-known", "camera": "cam-04", "title": f"{name('DEMO-001')} and {name('DEMO-002')} in Tower A lobby", "people": [held("DEMO-001"), held("DEMO-002", 1)], "credentials": None, "door": False,
         "expect": "2 people; both located on Live Location; no incident"},
        {"id": "unauthorised", "camera": "cam-10", "title": f"{name('DEMO-003')} on the IT floor (no clearance)", "people": [held("DEMO-003")], "credentials": 1, "door": True,
         "expect": "Restricted-zone incident: no clearance for this zone"},
        {"id": "vault-unknown", "camera": "cam-15", "title": "Unknown person at the Treasury Vault", "people": [strangers[0]], "credentials": 1, "door": True,
         "expect": "Critical unknown-person incident with the snapshot"},
        {"id": "tailgating", "camera": "cam-22", "title": "Three people through the Analytics Lab door on one badge", "people": [held("DEMO-004"), strangers[1], strangers[2]], "credentials": 1, "door": True,
         "expect": "Tailgating incident (3 people, 1 credential), plus unknown-person incident"},
        {"id": "muster-count", "camera": "cam-31", "title": "Headcount at Muster Point B", "people": [held(e) for e in ("DEMO-005", "DEMO-006", "DEMO-009", "DEMO-010", "DEMO-011", "DEMO-012")] + [strangers[3]], "credentials": None, "door": False,
         "expect": "7 people counted; the 6 employees located at the muster point"},
    ]
    rng = random.Random(42)
    scenarios = []
    for plan in plans:
        for attempt in range(12):
            img = compose(rng, plan["people"], f"{plan['camera'].upper()}  {WHERE[plan['camera']]}", plan["door"])
            r = scene_check(img)
            if len(r["people"]) == len(plan["people"]) and len(r["faces"]) == len(plan["people"]) and r["health"]["status"] == "online":
                break
        else:
            sys.exit(f"{plan['id']}: the detector did not see {len(plan['people'])} people / faces after 12 tries")
        f = f"{plan['id']}.jpg"
        cv2.imwrite(str(OUT / f), img, [cv2.IMWRITE_JPEG_QUALITY, 90])
        print(f"  {plan['id']}: {len(r['people'])} people, {len(r['faces'])} faces (try {attempt + 1})")
        scenarios.append({k: plan[k] for k in ("id", "camera", "title", "credentials", "expect")} | {"image": f, "health": "online", "people": len(plan["people"])})

    # Camera health on the Cafeteria camera: covered, dark, blurred, then back to normal.
    base = compose(rng, [held("DEMO-007"), held("DEMO-008")], "CAM-20  Cafeteria", False)
    covered = np.full_like(base, (38, 34, 30)); covered = cv2.GaussianBlur(cv2.add(covered, np.random.default_rng(1).integers(0, 3, covered.shape, dtype=np.uint8)), (0, 0), 6)
    dark = cv2.convertScaleAbs(base, alpha=0.12, beta=0)
    blurred = cv2.GaussianBlur(base, (0, 0), 9)
    for sid, img, status, title in (("covered", overlay(covered, "CAM-20  Cafeteria"), "obstructed", "Cafeteria camera covered"),
                                    ("dark", dark, "degraded", "Cafeteria camera: lights off"),
                                    ("blurred", blurred, "degraded", "Cafeteria camera out of focus"),
                                    ("recovered", base, "online", "Cafeteria camera back to normal")):
        r = scene_check(img)
        if r["health"]["status"] != status:
            sys.exit(f"{sid}: expected {status}, the service said {r['health']}")
        cv2.imwrite(str(OUT / f"{sid}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 90])
        print(f"  {sid}: {r['health']['status']} ({r['health']['reason']})")
        scenarios.append({"id": sid, "camera": "cam-20", "title": title, "credentials": None, "image": f"{sid}.jpg", "health": status, "people": len(r["people"]),
                          "expect": {"obstructed": "Camera turns Obstructed; Security is alerted", "degraded": f"Camera turns Degraded: {r['health']['reason']}", "online": "Camera back Online"}[status]})

    (OUT / "manifest.json").write_text(json.dumps({"source": "Rendered corridor views with LFW people (enrolled employees' held-out photos and strangers); every scene checked with the vision service", "scenarios": scenarios}, indent=1))
    print(f"\n{len(scenarios)} snapshot scenarios in {OUT}")


if __name__ == "__main__":
    main()
