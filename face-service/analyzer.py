"""Face detection (YuNet), quality, liveness (MiniFAS) and 128-d embeddings (SFace) for one image."""
import math

import cv2
import numpy as np

from models import model_path

FAS_SIZE = 128
FAS_EXPANSION = 1.5


def quality_score(face_bgr: np.ndarray, box_h: float, landmarks: np.ndarray) -> float:
    """0-1: size, sharpness, brightness and how frontal the face is."""
    gray = cv2.cvtColor(face_bgr, cv2.COLOR_BGR2GRAY) if face_bgr.size else np.zeros((1, 1), np.uint8)
    size = min(1.0, box_h / 160.0)
    sharp = min(1.0, float(cv2.Laplacian(gray, cv2.CV_64F).var()) / 150.0)
    bright = max(0.0, 1.0 - abs(float(gray.mean()) - 128.0) / 128.0)
    # eyes (0,1) and nose (2): the nose sits midway between the eyes when facing the camera
    (rex, _), (lex, _), (nx, _) = landmarks[0], landmarks[1], landmarks[2]
    span = abs(lex - rex) or 1.0
    frontal = max(0.0, 1.0 - abs((nx - (rex + lex) / 2.0) / span) * 2.0)
    return round(float(0.35 * size + 0.35 * sharp + 0.15 * bright + 0.15 * frontal), 4)  # plain float: JSON-safe


def square_crop(img: np.ndarray, x: float, y: float, w: float, h: float, expansion: float) -> np.ndarray:
    """Square crop around the box, expanded, edges padded by reflection (as the liveness model was trained)."""
    side = int(max(w, h) * expansion)
    cx, cy = x + w / 2, y + h / 2
    x0, y0 = int(cx - side / 2), int(cy - side / 2)
    H, W = img.shape[:2]
    pad = [max(0, -y0), max(0, y0 + side - H), max(0, -x0), max(0, x0 + side - W)]
    part = img[max(0, y0):min(H, y0 + side), max(0, x0):min(W, x0 + side)]
    if part.size == 0:
        return np.zeros((side, side, 3), img.dtype)
    return cv2.copyMakeBorder(part, pad[0], pad[1], pad[2], pad[3], cv2.BORDER_REFLECT_101)


def letterbox(img: np.ndarray, size: int) -> np.ndarray:
    h, w = img.shape[:2]
    r = size / max(h, w)
    nh, nw = int(h * r), int(w * r)
    img = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LANCZOS4 if r > 1 else cv2.INTER_AREA)
    dh, dw = size - nh, size - nw
    return cv2.copyMakeBorder(img, dh // 2, dh - dh // 2, dw // 2, dw - dw // 2, cv2.BORDER_REFLECT_101)


class Analyzer:
    """Loads the three models once; analyze() is safe to call from one worker at a time."""

    def __init__(self):
        import onnxruntime as ort
        self.detector = cv2.FaceDetectorYN.create(str(model_path("detector")), "", (320, 320), 0.8, 0.3, 50)
        self.recognizer = cv2.FaceRecognizerSF.create(str(model_path("recognizer")), "")
        self.fas = ort.InferenceSession(str(model_path("liveness")), providers=["CPUExecutionProvider"])
        self.fas_input = self.fas.get_inputs()[0].name

    def liveness(self, img_bgr: np.ndarray, x: float, y: float, w: float, h: float) -> float:
        crop = cv2.cvtColor(square_crop(img_bgr, x, y, w, h, FAS_EXPANSION), cv2.COLOR_BGR2RGB)
        batch = letterbox(crop, FAS_SIZE).transpose(2, 0, 1).astype(np.float32)[None] / 255.0
        real, spoof = self.fas.run(None, {self.fas_input: batch})[0][0]
        return round(1.0 / (1.0 + math.exp(-(float(real) - float(spoof)))), 4)

    def analyze(self, img_bgr: np.ndarray) -> list[dict]:
        h, w = img_bgr.shape[:2]
        self.detector.setInputSize((w, h))
        _, faces = self.detector.detect(img_bgr)
        out = []
        for f in faces if faces is not None else []:
            x, y, bw, bh = (float(v) for v in f[:4])
            landmarks = f[4:14].reshape(5, 2)
            aligned = self.recognizer.alignCrop(img_bgr, f)
            emb = self.recognizer.feature(aligned).flatten()
            face = img_bgr[max(0, int(y)):int(y + bh), max(0, int(x)):int(x + bw)]
            out.append({
                "box": {"x": round(x), "y": round(y), "w": round(bw), "h": round(bh)},
                "detScore": round(float(f[14]), 4),
                "quality": quality_score(face, bh, landmarks),
                "liveness": self.liveness(img_bgr, x, y, bw, bh),
                "embedding": [round(float(v), 6) for v in emb],
            })
        out.sort(key=lambda d: d["box"]["w"] * d["box"]["h"], reverse=True)
        return out
