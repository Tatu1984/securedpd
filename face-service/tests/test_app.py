"""Run from face-service/: python -m pytest -q"""
import cv2
import numpy as np
from fastapi.testclient import TestClient

from app import create_app

KEY = "k"
AUTH = {"Authorization": f"Bearer {KEY}"}


def jpeg(w=64, h=48) -> bytes:
    return cv2.imencode(".jpg", np.full((h, w, 3), 120, np.uint8))[1].tobytes()


def face(size, emb=0.1):
    return {"box": {"x": 0, "y": 0, "w": size, "h": size}, "detScore": 0.9, "quality": 0.8, "liveness": 0.9, "embedding": [emb] * 128}


def client(result=None):
    return TestClient(create_app(lambda frame: list(result or []), KEY))


def test_requires_the_key():
    assert client().post("/analyze", files={"image": ("a.jpg", jpeg())}).status_code == 401
    assert client().post("/analyze", files={"image": ("a.jpg", jpeg())}, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_rejects_non_images():
    assert client().post("/analyze", files={"image": ("a.txt", b"not an image")}, headers=AUTH).status_code == 400


def test_no_face_gives_an_empty_list():
    r = client().post("/analyze", files={"image": ("a.jpg", jpeg(64, 48))}, headers=AUTH)
    assert r.status_code == 200
    assert r.json() == {"faces": [], "width": 64, "height": 48}


def test_returns_faces_from_the_analyzer():
    r = client([face(80), face(40)]).post("/analyze", files={"image": ("a.jpg", jpeg())}, headers=AUTH)
    faces = r.json()["faces"]
    assert len(faces[0]["embedding"]) == 128
    assert faces[0]["box"]["w"] == 80


def test_health_needs_no_key():
    assert client().get("/health").json() == {"ok": True}
