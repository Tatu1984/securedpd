"""
Gate agent: real plate reading and driver faces at a vehicle gate, sent to SecuredPD.

- Gate camera: frames go to the ALPR service (3 a second). Reads of the same length within 3 seconds are voted
  character by character: 2 strong reads (>= 0.95) are accepted; 5 weaker ones (>= 0.85) go to officer review.
- Driver camera (the Mac webcam in the demo): while a car is at the gate, frames go to the face service
  (4 a second); the best face (quality x liveness) is kept.
- One gate capture per car goes to SecuredPD (POST /api/v1/ingest/gate-capture): the plate and the driver's
  face embedding. SecuredPD matches the face and decides. The same plate at the same gate is ignored for 60 s.
- A face that is not clearly good (quality < 0.6 or liveness < 0.7) is sent with a 112x112 crop for the
  officer's review. Good faces never leave this machine as images.

Only OpenCV, NumPy and requests are needed (no YOLO). Configuration comes from the environment (see
GateConfig.from_env).
"""
from __future__ import annotations

import base64
import logging
import os
import re
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, Optional

import cv2
import numpy as np
import requests

log = logging.getLogger("gate-agent")

GOOD_QUALITY = 0.6
GOOD_LIVENESS = 0.7


def normalise_plate(text: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", text.upper())


class PlateStabiliser:
    """Turns a stream of plate reads into one accepted plate, voting per character (weighted by confidence).

    - Strong reads (>= strong, 0.95): `agree` of the same length within `window` s are accepted at once.
    - Weaker but consistent reads (>= min_conf, 0.85): `weak_agree` of the same length within the window are
      accepted with their confidence capped just below SecuredPD's ALPR threshold, so an officer checks the plate
      instead of the car waiting at the barrier forever.
    On the demo gate footage this turned 106/116 correct accepted reads (two agreeing reads at 0.85) into 113/113.
    """

    def __init__(self, min_conf: float = 0.85, agree: int = 2, window: float = 3.0, strong: float = 0.95, weak_agree: int = 5, review_conf: float = 0.84):
        self.min_conf, self.agree, self.window, self.strong, self.weak_agree, self.review_conf = min_conf, agree, window, strong, weak_agree, review_conf
        self.reads: deque[tuple[float, str, float]] = deque()

    @staticmethod
    def _vote(reads: list[tuple[str, float]]) -> str:
        n = len(reads[0][0])
        return "".join(max({p[i] for p, _ in reads}, key=lambda ch: sum(c for p, c in reads if p[i] == ch)) for i in range(n))

    def add(self, text: str, conf: float, now: float) -> Optional[tuple[str, float]]:
        plate = normalise_plate(text)
        while self.reads and now - self.reads[0][0] > self.window:
            self.reads.popleft()
        if len(plate) < 4 or conf < self.min_conf:
            return None
        self.reads.append((now, plate, conf))
        same = [(p, c) for (_, p, c) in self.reads if len(p) == len(plate)]
        strong = [(p, c) for p, c in same if c >= self.strong]
        if len(strong) >= self.agree:
            voted = self._vote(strong)
            out = (voted, max(c for p, c in strong if p == voted) if any(p == voted for p, _ in strong) else min(c for _, c in strong))
        elif len(same) >= self.weak_agree:
            out = (self._vote(same), min(self.review_conf, max(c for _, c in same)))
        else:
            return None
        self.reads = deque(r for r in self.reads if len(r[1]) != len(plate))
        return out[0], round(out[1], 4)


class Dedupe:
    """Ignores the same plate for `hold` seconds after it was sent."""

    def __init__(self, hold: float = 60.0):
        self.hold = hold
        self.sent: dict[str, float] = {}

    def allow(self, plate: str, now: float) -> bool:
        last = self.sent.get(plate)
        if last is not None and now - last < self.hold:
            return False
        self.sent[plate] = now
        return True


@dataclass
class BestFace:
    """The best driver face seen while a car is at the gate."""
    embedding: list[float]
    quality: float
    liveness: float
    crop: Optional[bytes] = None  # JPEG, only kept for faces that are not clearly good

    @property
    def score(self) -> float:
        return self.quality * self.liveness

    @property
    def clearly_good(self) -> bool:
        return self.quality >= GOOD_QUALITY and self.liveness >= GOOD_LIVENESS


def face_crop_jpeg(frame: np.ndarray, box: dict, size: int = 112) -> bytes:
    x, y, w, h = int(box["x"]), int(box["y"]), int(box["w"]), int(box["h"])
    side = int(max(w, h) * 1.3)
    cx, cy = x + w // 2, y + h // 2
    H, W = frame.shape[:2]
    x0, y0 = max(0, cx - side // 2), max(0, cy - side // 2)
    part = frame[y0:min(H, y0 + side), x0:min(W, x0 + side)]
    if part.size == 0:
        part = frame
    ok, buf = cv2.imencode(".jpg", cv2.resize(part, (size, size)), [cv2.IMWRITE_JPEG_QUALITY, 85])
    return buf.tobytes() if ok else b""


def build_payload(gate_id: str, plate: str, conf: float, face: Optional[BestFace]) -> dict:
    faces = []
    if face is not None:
        f = {"seat": "driver", "embedding": face.embedding, "quality": round(face.quality, 4), "liveness": round(face.liveness, 4)}
        if not face.clearly_good and face.crop:
            f["crop"] = base64.b64encode(face.crop).decode()
        faces.append(f)
    return {"gateId": gate_id, "plate": {"text": plate, "confidence": round(conf, 4)}, "faces": faces}


@dataclass
class GateConfig:
    spd_url: str = "http://localhost:3000"
    spd_key: str = ""
    gate_id: str = "ap-g-2-1"
    gate_source: str = ""
    driver_source: str = "0"
    alpr_url: str = "http://127.0.0.1:8090"
    alpr_key: str = ""
    face_url: str = "http://127.0.0.1:8091"
    face_key: str = ""
    plate_fps: float = 3.0
    face_fps: float = 4.0
    face_wait: float = 1.5  # after a plate is accepted, wait this long for a driver face

    @staticmethod
    def from_env() -> "GateConfig":
        e = os.environ.get
        return GateConfig(
            spd_url=e("SPD_URL", "http://localhost:3000").rstrip("/"), spd_key=e("SPD_GATE_API_KEY") or e("SPD_API_KEY", ""),
            gate_id=e("GATE_ID", "ap-g-2-1"), gate_source=e("GATE_SOURCE", ""), driver_source=e("DRIVER_SOURCE", "0"),
            alpr_url=e("ALPR_URL", "http://127.0.0.1:8090").rstrip("/"), alpr_key=e("ALPR_API_KEY", ""),
            face_url=e("FACE_URL", "http://127.0.0.1:8091").rstrip("/"), face_key=e("FACE_API_KEY", ""),
        )


def open_source(src: str) -> cv2.VideoCapture:
    """A camera index ("0"), a file path (looped) or an RTSP/HTTP URL."""
    if src.isdigit():
        cap = cv2.VideoCapture(int(src), cv2.CAP_AVFOUNDATION) if hasattr(cv2, "CAP_AVFOUNDATION") else cv2.VideoCapture(int(src))
    else:
        cap = cv2.VideoCapture(src)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video source {src!r}")
    return cap


def jpeg(frame: np.ndarray) -> bytes:
    return cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes()


class GateAgent:
    def __init__(self, cfg: GateConfig, http: Callable = requests.post):
        self.cfg, self.http = cfg, http
        self.stabiliser, self.dedupe = PlateStabiliser(), Dedupe()
        self.lock = threading.Lock()
        self.window_until = 0.0  # driver faces are collected while a car is at the gate
        self.best: Optional[BestFace] = None
        self.stop = threading.Event()

    # ---- services ----
    def read_plates(self, frame: np.ndarray) -> list[dict]:
        r = self.http(f"{self.cfg.alpr_url}/read", files={"image": ("f.jpg", jpeg(frame), "image/jpeg")}, headers={"Authorization": f"Bearer {self.cfg.alpr_key}"}, timeout=10)
        r.raise_for_status()
        return r.json().get("plates", [])

    def analyse_faces(self, frame: np.ndarray) -> list[dict]:
        r = self.http(f"{self.cfg.face_url}/analyze", files={"image": ("f.jpg", jpeg(frame), "image/jpeg")}, headers={"Authorization": f"Bearer {self.cfg.face_key}"}, timeout=10)
        r.raise_for_status()
        return r.json().get("faces", [])

    def send_capture(self, payload: dict) -> dict:
        r = self.http(f"{self.cfg.spd_url}/api/v1/ingest/gate-capture", json=payload, headers={"Authorization": f"Bearer {self.cfg.spd_key}"}, timeout=15)
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"error": r.text[:200]}
        if r.status_code != 200:
            raise RuntimeError(f"SecuredPD refused the gate capture ({r.status_code}): {body.get('error') or body}")
        return body.get("result", {})

    # ---- logic ----
    def on_driver_faces(self, frame: np.ndarray, faces: list[dict]) -> None:
        if not faces:
            return
        f = faces[0]  # largest face
        cand = BestFace(embedding=f["embedding"], quality=float(f["quality"]), liveness=float(f["liveness"]))
        with self.lock:
            if self.best is None or cand.score > self.best.score:
                if not cand.clearly_good:
                    cand.crop = face_crop_jpeg(frame, f["box"])
                self.best = cand

    def on_plates(self, plates: list[dict], now: float) -> Optional[tuple[str, float]]:
        accepted = None
        for p in plates:
            if p.get("confidence", 0) >= 0.5:
                with self.lock:
                    if now > self.window_until:
                        self.best = None  # a new car: forget the previous driver
                    self.window_until = now + 3.0
            got = self.stabiliser.add(p.get("text", ""), float(p.get("confidence", 0)), now)
            if got:
                accepted = got
        return accepted

    def finish(self, plate: str, conf: float) -> Optional[dict]:
        """Sends the capture for an accepted plate (once per plate per 60 s). Returns SecuredPD's decision."""
        if not self.dedupe.allow(plate, time.time()):
            return None
        deadline = time.time() + self.cfg.face_wait
        while time.time() < deadline and not self.stop.is_set():
            with self.lock:
                if self.best is not None and self.best.clearly_good:
                    break
            time.sleep(0.1)
        with self.lock:
            face = self.best
            self.best = None
        result = self.send_capture(build_payload(self.cfg.gate_id, plate, conf, face))
        log.info("gate %s plate %s → %s%s %s", self.cfg.gate_id, plate, result.get("status"), f" bay {result['bay']}" if result.get("bay") else "", "; ".join(result.get("reasons", [])))
        return result

    # ---- loops ----
    def gate_loop(self) -> None:
        cap = open_source(self.cfg.gate_source)
        is_file = not self.cfg.gate_source.isdigit() and "://" not in self.cfg.gate_source
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        step = 1.0 / self.cfg.plate_fps
        last = 0.0
        while not self.stop.is_set():
            ok, frame = cap.read()
            if not ok:
                if is_file:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)  # loop the demo footage
                    continue
                time.sleep(1)
                cap = open_source(self.cfg.gate_source)
                continue
            if is_file:
                time.sleep(1.0 / fps)  # play files at real speed
            now = time.time()
            if now - last < step:
                continue
            last = now
            try:
                got = self.on_plates(self.read_plates(frame), now)
                if got:
                    self.finish(*got)
            except Exception as e:  # keep running through service hiccups
                log.warning("gate: %s", e)

    def driver_loop(self) -> None:
        cap = None
        step = 1.0 / self.cfg.face_fps
        last = 0.0
        warned = False
        while not self.stop.is_set():
            if cap is None:
                try:
                    cap = open_source(self.cfg.driver_source)
                    log.info("driver camera open: %s", self.cfg.driver_source)
                    warned = False
                except RuntimeError as e:  # e.g. camera busy or permission not granted yet: keep trying
                    if not warned:
                        log.warning("driver camera: %s (retrying every 5 s)", e)
                        warned = True
                    time.sleep(5)
                    continue
            ok, frame = cap.read()
            if not ok:
                cap.release()
                cap = None
                time.sleep(0.5)
                continue
            if frame.shape[1] > 960:  # full-HD webcams: faces are found just as well at 960 px wide
                frame = cv2.resize(frame, (960, int(frame.shape[0] * 960 / frame.shape[1])), interpolation=cv2.INTER_AREA)
            now = time.time()
            with self.lock:
                open_window = now <= self.window_until
            if not open_window or now - last < step:
                continue
            last = now
            try:
                self.on_driver_faces(frame, self.analyse_faces(frame))
            except Exception as e:
                log.warning("driver camera: %s", e)

    def run(self) -> None:
        for name, target in (("gate", self.gate_loop), ("driver", self.driver_loop)):
            threading.Thread(target=target, name=name, daemon=True).start()
        log.info("gate agent running: gate %s ← %s, driver ← %s", self.cfg.gate_id, self.cfg.gate_source, self.cfg.driver_source)
        try:
            while not self.stop.is_set():
                time.sleep(1)
        except KeyboardInterrupt:
            self.stop.set()
