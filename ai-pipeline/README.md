# SecuredPD vehicle detection

Watches camera streams with YOLOv8, follows each car, motorcycle, bus or truck,
and sends one `VEHICLE_DETECTED` event per vehicle to SecuredPD
(`POST /api/v1/ingest/detection`, see `docs/securedpd/integration-api.md`).
It runs on a PC that can reach the cameras.

## Run

```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt

export SPD_API_KEY=spd_live_…           # SecuredPD → Settings → API keys, scope cameras:write
export API_ENDPOINT=http://localhost:3000/api/v1/ingest/detection
export CAMERA_URLS='rtsp://user:pass@192.168.1.10:554/stream'   # comma-separated
export CAMERA_IDS=cam-02                # same order; SecuredPD camera ids
export OPENCV_FFMPEG_CAPTURE_OPTIONS='rtsp_transport;tcp'
.venv/bin/python run.py
```

For a hosted SecuredPD, change `API_ENDPOINT` to `https://<site>/api/v1/ingest/detection` and use that
site's own key and camera ids. `DETECTION_API_KEY` is still read if `SPD_API_KEY` is not set.

`401` in the log means the key is unknown or revoked; `403` means it lacks the `cameras:write` scope;
`422` names the field that was rejected (an unknown camera id, for example). Events are kept and retried
while SecuredPD is unreachable.

## Not working yet

Slot occupancy from cameras: SecuredPD has no per-camera slot areas, so slot events are accepted and
counted but not mapped to bays.

## Test

```bash
python -m unittest discover -s tests -t .
```
