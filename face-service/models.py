"""Model files for the face service: downloaded on first run, SHA-256 checked, cached in models/."""
import hashlib
import os
import urllib.request
from pathlib import Path

MODELS_DIR = Path(os.environ.get("FACE_MODELS_DIR", Path(__file__).parent / "models"))

MODELS = {
    # OpenCV model zoo (Apache-2.0)
    "detector": ("face_detection_yunet_2023mar.onnx",
                 "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
                 "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"),
    "recognizer": ("face_recognition_sface_2021dec.onnx",
                   "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
                   "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"),
    # OpenCV model zoo YOLOX-S, COCO (Apache-2.0): people in CCTV snapshots
    "people": ("object_detection_yolox_2022nov.onnx",
               "https://github.com/opencv/opencv_zoo/raw/main/models/object_detection_yolox/object_detection_yolox_2022nov.onnx",
               "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063"),
    # facenox/face-antispoof-onnx, MiniFAS V2 SE, 128x128 (Apache-2.0)
    "liveness": ("best_model.onnx",
                 "https://raw.githubusercontent.com/facenox/face-antispoof-onnx/main/models/best/98.20/best_model.onnx",
                 "af2381b88f38769222ed93379e12444e2a50814575de1c46170de570c55a42b6"),
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def model_path(name: str) -> Path:
    """Path to a verified model file, downloading it if missing. Refuses a file whose hash does not match."""
    filename, url, digest = MODELS[name]
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    path = MODELS_DIR / filename
    if not path.exists():
        tmp = path.with_suffix(".part")
        urllib.request.urlretrieve(url, tmp)
        tmp.rename(path)
    actual = sha256(path)
    if actual != digest:
        path.unlink(missing_ok=True)
        raise RuntimeError(f"{filename}: checksum mismatch ({actual}); deleted, will re-download on next start")
    return path
