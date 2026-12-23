import cv2
import numpy as np

from scene import GRIDS, decode_people, image_health


def test_health_flags_dark_blurred_and_covered():
    rng = np.random.default_rng(0)
    busy = np.full((480, 640, 3), 60, np.uint8)  # a scene: gradient, shapes and some noise
    busy[:, :, :] += np.linspace(0, 120, 640, dtype=np.uint8)[None, :, None]
    for _ in range(25):
        x, y = rng.integers(0, 600), rng.integers(0, 440)
        cv2.rectangle(busy, (int(x), int(y)), (int(x) + 40, int(y) + 40), tuple(int(c) for c in rng.integers(0, 255, 3)), -1)
    busy = cv2.add(busy, rng.integers(0, 20, busy.shape, dtype=np.uint8))
    assert image_health(busy)["status"] == "online"
    assert image_health((busy * 0.08).astype(np.uint8))["status"] == "degraded"  # dark
    assert "Blurred" in (image_health(cv2.GaussianBlur(busy, (0, 0), 8))["reason"] or "")
    assert image_health(np.full((480, 640, 3), 90, np.uint8))["status"] == "obstructed"


def test_decode_people_keeps_confident_persons_only():
    raw = np.zeros((len(GRIDS), 85), np.float32)
    raw[:, 2:4] = -10
    i = 100  # one anchor: centre offset 0, size e^2 x stride
    raw[i, 2:4] = 2.0
    raw[i, 4], raw[i, 5] = 0.9, 0.95
    raw[i + 1, 4], raw[i + 1, 5], raw[i + 1, 6] = 0.9, 0.1, 0.9  # confident, but not a person
    out = decode_people(raw, 1.0, 640, 640)
    assert len(out) == 1 and out[0]["score"] > 0.8
