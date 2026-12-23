"""Helpers of the real analyzer (no model files needed)."""
import numpy as np

from analyzer import letterbox, quality_score, square_crop


def test_square_crop_pads_at_the_edges():
    img = np.random.randint(0, 255, (100, 100, 3), np.uint8)
    c = square_crop(img, 80, 80, 30, 30, 1.5)
    assert c.shape == (45, 45, 3)


def test_letterbox_is_square():
    assert letterbox(np.zeros((90, 60, 3), np.uint8), 128).shape == (128, 128, 3)


def test_quality_prefers_sharp_large_frontal_faces():
    rng = np.random.default_rng(1)
    sharp = rng.integers(0, 255, (160, 160, 3), dtype=np.uint8)
    flat = np.full((40, 40, 3), 128, np.uint8)
    frontal = np.array([[50, 60], [110, 60], [80, 90], [60, 120], [100, 120]], float)
    turned = np.array([[50, 60], [110, 60], [108, 90], [60, 120], [100, 120]], float)
    assert quality_score(sharp, 160, frontal) > quality_score(flat, 40, frontal)
    assert quality_score(sharp, 160, frontal) > quality_score(sharp, 160, turned)


def test_quality_is_a_plain_float():
    """numpy scalars break the JSON response."""
    lm = np.array([[50, 60], [110, 60], [80, 90], [60, 120], [100, 120]], np.float32)
    q = quality_score(np.zeros((40, 40, 3), np.uint8), np.float32(160), lm)
    assert type(q) is float
