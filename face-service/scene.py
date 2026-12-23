"""
Scene analysis for one CCTV snapshot: people (YOLOX, COCO "person"), and image health (dark, blurred,
covered). Faces come from the face Analyzer. Stores nothing.

YOLOX-S from the OpenCV model zoo (Apache-2.0): 640x640 letterboxed RGB input, raw 0-255 values, decoded on
strides 8/16/32 (8400 anchors), then NMS.
"""
from __future__ import annotations

import cv2
import numpy as np

from models import model_path

SIZE = 640
STRIDES = (8, 16, 32)
PERSON_MIN = 0.45
NMS_IOU = 0.45


def _grids() -> tuple[np.ndarray, np.ndarray]:
    grids, strides = [], []
    for s in STRIDES:
        n = SIZE // s
        xv, yv = np.meshgrid(np.arange(n), np.arange(n))
        grids.append(np.stack((xv, yv), 2).reshape(-1, 2))
        strides.append(np.full((n * n, 1), s))
    return np.concatenate(grids).astype(np.float32), np.concatenate(strides).astype(np.float32)


GRIDS, EXPANDED = _grids()


def letterbox(img_bgr: np.ndarray) -> tuple[np.ndarray, float]:
    rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    r = min(SIZE / rgb.shape[0], SIZE / rgb.shape[1])
    resized = cv2.resize(rgb, (int(rgb.shape[1] * r), int(rgb.shape[0] * r)), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    out = np.full((SIZE, SIZE, 3), 114.0, np.float32)
    out[: resized.shape[0], : resized.shape[1]] = resized
    return out, r


def decode_people(raw: np.ndarray, ratio: float, w: int, h: int, min_score: float = PERSON_MIN) -> list[dict]:
    """YOLOX raw output (8400 x 85) → person boxes in image pixels, after NMS."""
    d = raw.copy()
    d[:, :2] = (d[:, :2] + GRIDS) * EXPANDED
    d[:, 2:4] = np.exp(d[:, 2:4]) * EXPANDED
    score = d[:, 4] * d[:, 5]  # objectness x P(person)
    keep = score >= min_score
    if not keep.any():
        return []
    b, score = d[keep, :4] / ratio, score[keep]
    xywh = np.stack([b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2, b[:, 2], b[:, 3]], 1)
    idx = cv2.dnn.NMSBoxes(xywh.tolist(), score.tolist(), min_score, NMS_IOU)
    out = []
    for i in np.array(idx).flatten():
        x, y, bw, bh = xywh[i]
        x0, y0 = max(0.0, x), max(0.0, y)
        x1, y1 = min(float(w), x + bw), min(float(h), y + bh)
        if x1 - x0 < 8 or y1 - y0 < 8:
            continue
        out.append({"box": {"x": round(x0), "y": round(y0), "w": round(x1 - x0), "h": round(y1 - y0)}, "score": round(float(score[i]), 4)})
    out.sort(key=lambda p: p["score"], reverse=True)
    return out


def image_health(img_bgr: np.ndarray) -> dict:
    """Is the view usable? brightness (0-255 mean), sharpness (Laplacian variance at 640 px), and how much of the
    frame is one flat, featureless area (a lens covered by a hand, tape or a bag)."""
    h, w = img_bgr.shape[:2]
    small = cv2.resize(img_bgr, (640, max(1, int(h * 640 / w))), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    brightness = float(gray.mean())
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    # Covered: nearly every 32x32 tile has no texture relative to its brightness, and the frame as a whole is one
    # even tone (a dark or blurred scene still varies across the frame).
    tiles = [gray[y:y + 32, x:x + 32] for y in range(0, gray.shape[0] - 31, 32) for x in range(0, gray.shape[1] - 31, 32)]
    flat = sum(1 for t in tiles if float(t.std()) / (float(t.mean()) + 20.0) < 0.03) / max(1, len(tiles))
    if flat >= 0.85 and float(gray.std()) < 15.0:
        status, reason = "obstructed", "View blocked: most of the frame is a flat, featureless area (covered lens?)"
    elif brightness < 35:
        status, reason = "degraded", "Too dark to see people (check lighting or IR)"
    elif brightness > 235:
        status, reason = "degraded", "Washed out: too bright (glare or sun in the lens)"
    elif sharpness < 25:
        status, reason = "degraded", "Blurred view (focus, dirt or moisture on the lens)"
    else:
        status, reason = "online", None
    return {"status": status, "reason": reason, "brightness": round(brightness, 1), "sharpness": round(sharpness, 1), "flat": round(flat, 3)}


class PersonDetector:
    def __init__(self):
        self.net = cv2.dnn.readNet(str(model_path("people")))

    def detect(self, img_bgr: np.ndarray) -> list[dict]:
        blob, ratio = letterbox(img_bgr)
        self.net.setInput(blob.transpose(2, 0, 1)[None])
        raw = self.net.forward(self.net.getUnconnectedOutLayersNames())[0][0]
        return decode_people(raw, ratio, img_bgr.shape[1], img_bgr.shape[0])
