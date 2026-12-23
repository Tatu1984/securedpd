"""SecuredPD face service: detection, quality, liveness and embeddings. Stores nothing.

POST /analyze takes a multipart `image` and returns the faces found, largest first.
POST /scene takes a CCTV snapshot and returns people (boxes), faces (as /analyze) and image health.
Requests must carry `Authorization: Bearer <FACE_API_KEY>`.
"""
import hmac
import os
import threading
from typing import Callable

import cv2
import numpy as np
from fastapi import FastAPI, File, Header, HTTPException, UploadFile

AnalyzeFn = Callable[[np.ndarray], list[dict]]
PeopleFn = Callable[[np.ndarray], list[dict]]
MAX_BYTES = 8 * 1024 * 1024


def create_app(analyze: AnalyzeFn, api_key: str, people: PeopleFn | None = None) -> FastAPI:
    app = FastAPI(title="SecuredPD face service")
    lock = threading.Lock()  # the OpenCV models are not thread-safe

    def check_key(authorization: str | None) -> None:
        expected = f"Bearer {api_key}"
        if not api_key or not authorization or not hmac.compare_digest(authorization, expected):
            raise HTTPException(status_code=401, detail="Unauthorized")

    @app.get("/health")
    def health() -> dict:
        return {"ok": True}

    @app.post("/analyze")
    async def analyze_image(image: UploadFile = File(...), authorization: str | None = Header(default=None)) -> dict:
        check_key(authorization)
        data = await image.read()
        if len(data) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Image too large (8 MB max)")
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise HTTPException(status_code=400, detail="Not a readable image")
        with lock:
            faces = analyze(frame)
        return {"faces": faces, "width": int(frame.shape[1]), "height": int(frame.shape[0])}

    @app.post("/scene")
    async def scene(image: UploadFile = File(...), authorization: str | None = Header(default=None)) -> dict:
        check_key(authorization)
        if people is None:
            raise HTTPException(status_code=501, detail="Person detection is not available on this service")
        data = await image.read()
        if len(data) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Image too large (8 MB max)")
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise HTTPException(status_code=400, detail="Not a readable image")
        from scene import image_health
        health = image_health(frame)
        with lock:
            # A covered lens has nothing to look at.
            found = people(frame) if health["status"] != "obstructed" else []
            faces = analyze(frame) if health["status"] != "obstructed" else []
        return {"people": found, "faces": faces, "health": health, "width": int(frame.shape[1]), "height": int(frame.shape[0])}

    return app


def _lazy_app() -> FastAPI:
    holder: dict = {}

    def analyze(frame: np.ndarray) -> list[dict]:
        if "a" not in holder:
            from analyzer import Analyzer
            holder["a"] = Analyzer()
        return holder["a"].analyze(frame)

    def people(frame: np.ndarray) -> list[dict]:
        if "p" not in holder:
            from scene import PersonDetector
            holder["p"] = PersonDetector()
        return holder["p"].detect(frame)

    return create_app(analyze=analyze, api_key=os.environ.get("FACE_API_KEY", ""), people=people)


app = _lazy_app()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.environ.get("FACE_HOST", "127.0.0.1"), port=int(os.environ.get("FACE_PORT", "8091")))
