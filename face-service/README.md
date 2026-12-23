# SecuredPD face service

Face detection (OpenCV YuNet), quality, passive liveness (MiniFAS, facenox/face-antispoof-onnx) and 128-d
embeddings (OpenCV SFace), on the CPU. It stores nothing. SecuredPD does the matching against its own
encrypted templates.

## API
- `GET /health` → `{"ok": true}`
- `POST /analyze` with multipart `image` and `Authorization: Bearer $FACE_API_KEY` →
  `{"faces": [{"box": {"x","y","w","h"}, "detScore", "quality", "liveness", "embedding": [128]}], "width", "height"}`,
  largest face first. 401 without the key, 400 if it isn't an image, 413 above 8 MB.

`quality` (0–1) combines face size, sharpness, brightness and how frontal the face is. `liveness` (0–1) is the
model's probability that the face is a live person, not a printed photo or a screen.

## Run
Models download to `models/` on first start, checked against pinned SHA-256 hashes.
```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
FACE_API_KEY=... .venv/bin/python app.py      # 127.0.0.1:8091
```
`scripts/gate-ai.sh start` runs it with the ALPR service and gate agent.

## Test
```bash
.venv/bin/python -m pytest -q
```
