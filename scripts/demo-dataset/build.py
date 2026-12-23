#!/usr/bin/env python3
"""
Builds the gate demo dataset from public data (nothing here is trained: the plate and face models are already
trained; this makes the *registered population* the demo recognises).

- Faces: LFW (Labeled Faces in the Wild, http://vis-www.cs.umass.edu/lfw/), a public face-recognition
  benchmark with several photos per person. Each demo employee gets 3 enrolment photos and different photos
  for the gate, so a "match" is a genuine match on an unseen photo. People get made-up names and employee
  numbers; the LFW identity is kept only in the manifest.
- Plates: the real plate photos from the demo gate footage, plus synthetic Indian (HSRP-style) plates rendered
  onto those photos. Every car photo is kept only if the ALPR service reads its plate back exactly.

    .venv-gate/bin/python scripts/demo-dataset/build.py   (needs scripts/gate-ai.sh start for ALPR + face)

Writes DATASET_DIR (default ~/sparking-demo/datasets/securedpd-demo): people/, gate/, manifest.json.
"""
from __future__ import annotations

import json
import os
import random
import re
import shutil
import sys
from pathlib import Path

import cv2
import numpy as np
import requests
from PIL import Image, ImageDraw, ImageFont

HOME = Path.home()
ROOT = Path(__file__).resolve().parents[2]
LFW = Path(os.environ.get("LFW_DIR", HOME / "sparking-demo/datasets/lfw/lfw"))
GATE_VIDEO = Path(os.environ.get("GATE_VIDEO", HOME / "sparking-demo/media/gate.mp4"))
OUT = Path(os.environ.get("DATASET_DIR", HOME / "sparking-demo/datasets/securedpd-demo"))
FONT = "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf"
FONT_SMALL = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
N_EMPLOYEES = 16
N_STRANGERS = 4
# LFW people who would distract in a client demo.
EXCLUDE = {"Saddam_Hussein", "Tariq_Aziz", "Osama_bin_Laden", "Kim_Jong-Il", "Slobodan_Milosevic", "Charles_Taylor", "Zacarias_Moussaoui", "Richard_Reid", "John_Allen_Muhammad", "Augusto_Pinochet", "Muammar_Gaddafi", "Robert_Mugabe", "Atal_Bihari_Vajpayee"}


def env(name: str) -> str:
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip().strip('"')
    sys.exit(f"{name} missing from .env (run scripts/gate-ai.sh start once)")


FACE_KEY, ALPR_KEY = env("FACE_API_KEY"), env("ALPR_API_KEY")


def faces(data: bytes) -> list[dict]:
    r = requests.post("http://127.0.0.1:8091/analyze", files={"image": ("f.jpg", data, "image/jpeg")}, headers={"Authorization": f"Bearer {FACE_KEY}"}, timeout=30)
    r.raise_for_status()
    return r.json()["faces"]


def plates(img: np.ndarray) -> list[dict]:
    data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()
    r = requests.post("http://127.0.0.1:8090/read", files={"image": ("f.jpg", data, "image/jpeg")}, headers={"Authorization": f"Bearer {ALPR_KEY}"}, timeout=30)
    r.raise_for_status()
    return r.json()["plates"]


def compact(p: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", p.upper())


# ---------------------------------------------------------------- faces
def good_photos(person: str) -> list[Path]:
    """Photos with exactly one clearly good face (quality >= 0.7, liveness >= 0.9)."""
    out = []
    for f in sorted((LFW / person).iterdir()):
        fs = faces(f.read_bytes())
        if fs and (len(fs) == 1 or fs[1]["box"]["w"] * fs[1]["box"]["h"] < 0.4 * fs[0]["box"]["w"] * fs[0]["box"]["h"]):
            if fs[0]["quality"] >= 0.7 and fs[0]["liveness"] >= 0.9:
                out.append(f)
        if len(out) >= 6:
            break
    return out


def pick_people(rng: random.Random) -> tuple[list[tuple[str, list[Path]]], list[tuple[str, list[Path]]]]:
    pool = [d.name for d in LFW.iterdir() if d.is_dir() and d.name not in EXCLUDE and 6 <= len(list(d.iterdir())) <= 60]
    rng.shuffle(pool)
    staff, strangers = [], []
    for person in pool:
        if len(staff) < N_EMPLOYEES:
            ph = good_photos(person)
            if len(ph) >= 5:
                staff.append((person, ph[:5]))
                print(f"  employee face: {person} ({len(ph)} good photos)")
        elif len(strangers) < N_STRANGERS:
            ph = good_photos(person)
            if len(ph) >= 1:
                strangers.append((person, ph[:1]))
                print(f"  stranger face: {person}")
        else:
            break
    return staff, strangers


# ---------------------------------------------------------------- plates
def render_plate(text: str, w: int = 1000, h: int = 220) -> Image.Image:
    """An HSRP-style Indian plate: white, black border, IND badge, black letters."""
    im = Image.new("RGB", (w, h), (246, 246, 242))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([6, 6, w - 7, h - 7], radius=22, outline=(20, 20, 20), width=8)
    d.rectangle([34, 40, 86, 92], fill=(40, 110, 200))
    d.text((60, 150), "IND", font=ImageFont.truetype(FONT_SMALL, 34), fill=(20, 40, 140), anchor="mm")
    m = re.match(r"^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$", text)
    spaced = f"{m[1]} {m[2]} {m[3]} {m[4]}" if m else text
    font = ImageFont.truetype(FONT, 200)
    tw = d.textlength(spaced, font=font)
    if tw > w - 150:
        font = ImageFont.truetype(FONT, int(200 * (w - 150) / tw))
    d.text((110 + (w - 110) / 2, h / 2 + 8), spaced, font=font, fill=(15, 15, 15), anchor="mm")
    return im


def plate_photo(text: str, bg: np.ndarray, rng: random.Random) -> np.ndarray:
    """The rendered plate on a blurred real background, slightly rotated and lit, like a close-up gate shot."""
    H, W = bg.shape[:2]
    canvas = cv2.GaussianBlur(bg, (0, 0), 18)
    plate = cv2.cvtColor(np.array(render_plate(text)), cv2.COLOR_RGB2BGR)
    pw = int(W * rng.uniform(0.55, 0.75))
    plate = cv2.resize(plate, (pw, int(pw * plate.shape[0] / plate.shape[1])), interpolation=cv2.INTER_AREA)
    ph = plate.shape[0]
    angle = rng.uniform(-6, 6)
    M = cv2.getRotationMatrix2D((pw / 2, ph / 2), angle, 1.0)
    pad = int(0.15 * pw)
    M[0, 2] += pad
    M[1, 2] += pad
    size = (pw + 2 * pad, ph + 2 * pad)
    rot = cv2.warpAffine(plate, M, size, borderValue=(0, 0, 0))
    mask = cv2.warpAffine(np.full(plate.shape[:2], 255, np.uint8), M, size)
    x0, y0 = (W - size[0]) // 2 + rng.randint(-40, 40), (H - size[1]) // 2 + rng.randint(-40, 40)
    x0, y0 = max(0, min(W - size[0], x0)), max(0, min(H - size[1], y0))
    roi = canvas[y0:y0 + size[1], x0:x0 + size[0]]
    m3 = cv2.merge([mask] * 3).astype(np.float32) / 255
    canvas[y0:y0 + size[1], x0:x0 + size[0]] = (rot * m3 + roi * (1 - m3)).astype(np.uint8)
    out = cv2.convertScaleAbs(canvas, alpha=rng.uniform(0.85, 1.1), beta=rng.uniform(-15, 15))
    return cv2.GaussianBlur(out, (3, 3), 0.6)


def random_plate(rng: random.Random) -> str:
    states = ["WB", "WB", "WB", "OD", "JH", "BR", "AS", "DL", "MH", "KA", "TN"]
    return f"{rng.choice(states)}{rng.randint(1, 99):02d}{''.join(rng.choice('ABCDEFGHJKLMNPRSTUVWXYZ') for _ in range(rng.choice([1, 2])))}{rng.randint(1000, 9999)}"


def real_cars() -> list[tuple[str, np.ndarray]]:
    """One frame per plate from the demo gate footage."""
    cap = cv2.VideoCapture(str(GATE_VIDEO))
    n, fps = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)), int(cap.get(cv2.CAP_PROP_FPS) or 25)
    seen: dict[str, tuple[float, np.ndarray]] = {}
    for i in range(0, n, fps):
        cap.set(cv2.CAP_PROP_POS_FRAMES, i)
        ok, f = cap.read()
        if not ok:
            break
        for p in plates(f)[:1]:
            t = compact(p["text"])
            if p["confidence"] >= 0.95 and re.match(r"^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{1,4}$", t) and (t not in seen or seen[t][0] < p["confidence"]):
                seen[t] = (p["confidence"], f)
    # A plate read differently in a few frames (KL47F7876 / KL47F7878): keep the most confident reading only.
    return [(t, f) for t, (_, f) in seen.items()]


def cars(rng: random.Random, needed: int) -> list[tuple[str, np.ndarray, str]]:
    out: list[tuple[str, np.ndarray, str]] = []
    real = real_cars()
    for t, f in real:
        out.append((t, f, "real"))
        print(f"  real car: {t}")
    backgrounds = [f for _, f in real]
    tries = 0
    while len(out) < needed and tries < needed * 6:
        tries += 1
        t = random_plate(rng)
        if any(t == x[0] for x in out):
            continue
        img = plate_photo(t, rng.choice(backgrounds), rng)
        got = plates(img)
        if got and compact(got[0]["text"]) == t and got[0]["confidence"] >= 0.9:
            out.append((t, img, "synthetic"))
            print(f"  synthetic car: {t} (read {got[0]['confidence']:.2f})")
    if len(out) < needed:
        sys.exit(f"Only {len(out)} readable car photos; need {needed}")
    return out


# ---------------------------------------------------------------- dataset
FIRST = ["Aarav", "Ananya", "Rohan", "Ishita", "Kabir", "Meera", "Arjun", "Diya", "Vivaan", "Priya", "Aditya", "Sneha", "Rahul", "Kavya", "Siddharth", "Nandini", "Farhan", "Tanvi", "Nikhil", "Riya"]
LAST = ["Mukherjee", "Sharma", "Das", "Iyer", "Ghosh", "Reddy", "Bose", "Kapoor", "Nair", "Chatterjee", "Mehta", "Rao", "Sen", "Pillai", "Banerjee", "Joshi"]
DEPTS = [("SEC", "Security Officer"), ("FIN", "Financial Analyst"), ("IT", "Systems Engineer"), ("FAC", "Facilities Coordinator"), ("LGL", "Legal Associate")]
MAKES = [("Maruti Suzuki", "Swift", "car"), ("Hyundai", "Creta", "suv"), ("Tata", "Nexon", "suv"), ("Honda", "City", "car"), ("Mahindra", "XUV700", "suv"), ("Toyota", "Innova", "van"), ("Kia", "Seltos", "suv"), ("Maruti Suzuki", "Baleno", "car")]
COLOURS = ["White", "Silver", "Grey", "Red", "Blue", "Black"]


def save_jpg(path: Path, img) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(img, Path):
        shutil.copy(img, path)
    else:
        cv2.imwrite(str(path), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    return str(path.relative_to(OUT))


def main() -> None:
    if not LFW.is_dir():
        sys.exit(f"LFW not found at {LFW}")
    rng = random.Random(20261223)
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    print("Choosing faces from LFW …")
    staff, strangers = pick_people(rng)
    if len(staff) < N_EMPLOYEES or len(strangers) < N_STRANGERS:
        sys.exit("Not enough usable LFW identities")
    print("Making car photos …")
    car_list = cars(rng, N_EMPLOYEES + 2)  # one per employee, plus a blocked car and an unregistered car

    names = rng.sample([f"{a} {b}" for a in FIRST for b in LAST], N_EMPLOYEES)
    employees, vehicles = [], []
    for i, ((lfw_name, photos), name) in enumerate(zip(staff, names)):
        emp = f"DEMO-{i + 1:03d}"
        dep, desig = DEPTS[i % len(DEPTS)]
        plate, img, src = car_list[i]
        make, model, kind = MAKES[i % len(MAKES)]
        employees.append({
            "empId": emp, "name": name, "email": f"{name.lower().replace(' ', '.')}.demo{i + 1}@hqcampus.in", "departmentCode": dep, "designation": desig,
            "status": "active", "lfw": lfw_name,
            "enrol": [save_jpg(OUT / f"people/{emp}/enrol_{k + 1}.jpg", p) for k, p in enumerate(photos[:3])],
            "gate": [save_jpg(OUT / f"people/{emp}/gate_{k + 1}.jpg", p) for k, p in enumerate(photos[3:5])],
        })
        vehicles.append({"plate": plate, "make": make, "model": model, "color": COLOURS[i % len(COLOURS)], "kind": kind, "ownerEmpIds": [emp],
                         "status": "authorised", "validTill": "2027-12-31", "schedule": "any_time", "photo": save_jpg(OUT / f"cars/{plate}.jpg", img), "source": src})
    blocked_plate, blocked_img, blocked_src = car_list[N_EMPLOYEES]
    vehicles.append({"plate": blocked_plate, "make": "Maruti Suzuki", "model": "Alto", "color": "Red", "kind": "car", "ownerEmpIds": [employees[5]["empId"]],
                     "status": "blocked", "statusReason": "Parking sticker revoked after repeated violations", "validTill": "2027-12-31", "schedule": "any_time",
                     "photo": save_jpg(OUT / f"cars/{blocked_plate}.jpg", blocked_img), "source": blocked_src})
    unreg_plate, unreg_img, _ = car_list[N_EMPLOYEES + 1]
    unreg_photo = save_jpg(OUT / f"cars/{unreg_plate}.jpg", unreg_img)
    stranger_photos = [{"lfw": n, "photo": save_jpg(OUT / f"strangers/stranger_{k + 1}.jpg", p[0])} for k, (n, p) in enumerate(strangers)]
    # An employee who is suspended in HR: enrolled face, own authorised car, but the identity is not active.
    employees[7]["status"] = "suspended"
    # An authorisation that has run out.
    vehicles[9]["validTill"] = "2026-06-30"

    e, v = employees, vehicles
    car = lambda k: v[k]["photo"]  # noqa: E731
    scenarios = [
        {"id": "allowed-1", "title": f"{e[0]['name']} drives their own car", "car": car(0), "driver": e[0]["gate"][0], "expect": "allowed"},
        {"id": "allowed-2", "title": f"{e[1]['name']} drives their own car", "car": car(1), "driver": e[1]["gate"][0], "expect": "allowed"},
        {"id": "allowed-3", "title": f"{e[2]['name']} drives their own car (another photo)", "car": car(2), "driver": e[2]["gate"][1], "expect": "allowed"},
        {"id": "wrong-driver", "title": f"{e[3]['name']} drives {e[4]['name']}'s car", "car": car(4), "driver": e[3]["gate"][0], "expect": "manual_review"},
        {"id": "unknown-driver", "title": f"A stranger drives {e[6]['name']}'s car", "car": car(6), "driver": stranger_photos[0]["photo"], "expect": "manual_review"},
        {"id": "no-driver-photo", "title": f"{e[8]['name']}'s car, no driver photo", "car": car(8), "driver": None, "expect": "manual_review"},
        {"id": "blocked-car", "title": f"Blocked car ({v[N_EMPLOYEES]['plate']})", "car": v[N_EMPLOYEES]["photo"], "driver": e[5]["gate"][0], "expect": "denied"},
        {"id": "unregistered-car", "title": "Unregistered car, stranger driving", "car": unreg_photo, "driver": stranger_photos[1]["photo"], "expect": "manual_review"},
        {"id": "suspended-employee", "title": f"{e[7]['name']} (suspended in HR) drives their own car", "car": car(7), "driver": e[7]["gate"][0], "expect": "manual_review"},
        {"id": "expired-permit", "title": f"{e[9]['name']}'s car, parking permit expired", "car": car(9), "driver": e[9]["gate"][0], "expect": "manual_review"},
    ]
    manifest = {
        "source": {"faces": "LFW — Labeled Faces in the Wild (University of Massachusetts Amherst), public research benchmark; names in SecuredPD are made up",
                   "plates": "Plate photos from the demo gate footage plus synthetic HSRP-style plates, each verified with the ALPR service"},
        "employees": employees, "vehicles": vehicles, "strangers": stranger_photos, "unregisteredPlate": unreg_plate, "scenarios": scenarios,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"\nDataset: {OUT}\n  {len(employees)} employees, {len(vehicles)} vehicles, {len(stranger_photos)} strangers, {len(scenarios)} gate scenarios")


if __name__ == "__main__":
    main()
