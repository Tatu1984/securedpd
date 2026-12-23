#!/usr/bin/env python3
"""
Gate check from still images (POC mode, no video): upload a photo of the car and, optionally, a photo of the
driver. The plate is read by the ALPR service, the face by the face service, and one gate capture goes to
SecuredPD (POST /api/v1/ingest/gate-capture), exactly as the video gate agent would send it.

    open http://127.0.0.1:8092 after `scripts/gate-ai.sh start`

Same environment as gate.py (SPD_URL, SPD_GATE_API_KEY, GATE_ID, ALPR_*, FACE_*). GATE_IMAGES_PORT sets the port.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import sys
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from src.gate_agent import BestFace, GateAgent, GateConfig, build_payload, face_crop_jpeg, normalise_plate  # noqa: E402

log = logging.getLogger("gate-images")
MAX_BYTES = 8 * 1024 * 1024
DATASET = Path(os.environ.get("DATASET_DIR", Path.home() / "sparking-demo/datasets/securedpd-demo"))
MIN_PLATE_CONF = 0.5  # below this nothing is sent; between this and 0.85 SecuredPD sends the car to manual review


def decode(data: bytes, what: str) -> np.ndarray:
    if len(data) > MAX_BYTES:
        raise HTTPException(413, f"The {what} photo is larger than 8 MB")
    img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(400, f"The {what} photo is not a readable image (JPEG or PNG)")
    if img.shape[1] > 1600:
        img = cv2.resize(img, (1600, int(img.shape[0] * 1600 / img.shape[1])), interpolation=cv2.INTER_AREA)
    return img


def preview(img: np.ndarray, boxes: list[tuple[int, int, int, int, str]]) -> str:
    out = img.copy()
    t = max(2, out.shape[1] // 400)
    for x1, y1, x2, y2, label in boxes:
        cv2.rectangle(out, (x1, y1), (x2, y2), (80, 220, 120), t)
        cv2.putText(out, label, (x1, max(20, y1 - 8)), cv2.FONT_HERSHEY_SIMPLEX, 0.5 * t, (80, 220, 120), t)
    if out.shape[1] > 720:
        out = cv2.resize(out, (720, int(out.shape[0] * 720 / out.shape[1])), interpolation=cv2.INTER_AREA)
    return "data:image/jpeg;base64," + base64.b64encode(cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()).decode()


def create_app(agent: GateAgent) -> FastAPI:
    app = FastAPI(title="SecuredPD gate check (images)")

    @app.get("/health")
    def health() -> dict:
        return {"ok": True}

    @app.get("/", response_class=HTMLResponse)
    def page() -> str:
        return PAGE.replace("{{GATE}}", agent.cfg.gate_id).replace("{{SPD}}", agent.cfg.spd_url)

    def run_check(car_bytes: bytes, driver_bytes: Optional[bytes], gate_id: str) -> dict:
        car_img = decode(car_bytes, "car")
        plates = agent.read_plates(car_img)
        boxes = [(p["box"]["x1"], p["box"]["y1"], p["box"]["x2"], p["box"]["y2"], f'{p["text"]} {round(p["confidence"] * 100)}%') for p in plates if p.get("box")]
        out: dict = {"plates": [{"text": normalise_plate(p["text"]), "confidence": p["confidence"]} for p in plates], "carPreview": preview(car_img, boxes)}

        face: Optional[BestFace] = None
        if driver_bytes:
            d_img = decode(driver_bytes, "driver")
            faces = agent.analyse_faces(d_img)
            fb = [(f["box"]["x"], f["box"]["y"], f["box"]["x"] + f["box"]["w"], f["box"]["y"] + f["box"]["h"], f'q {round(f["quality"] * 100)}% live {round(f["liveness"] * 100)}%') for f in faces[:1]]
            out["driverPreview"] = preview(d_img, fb)
            if faces:
                f = faces[0]  # largest face
                face = BestFace(embedding=f["embedding"], quality=float(f["quality"]), liveness=float(f["liveness"]))
                if not face.clearly_good:
                    face.crop = face_crop_jpeg(d_img, f["box"])
                out["face"] = {"quality": face.quality, "liveness": face.liveness, "clearlyGood": face.clearly_good}
            else:
                out["face"] = None

        best = next((p for p in plates if p.get("confidence", 0) >= MIN_PLATE_CONF and len(normalise_plate(p.get("text", ""))) >= 4), None)
        if best is None:
            out["sent"] = False
            out["note"] = "No readable plate in the car photo, so nothing was sent to SecuredPD. Use a photo where the plate is sharp and not too small."
            return out
        gate = gate_id.strip() or agent.cfg.gate_id
        payload = build_payload(gate, normalise_plate(best["text"]), float(best["confidence"]), face)
        try:
            out["decision"] = agent.send_capture(payload)
        except Exception as e:
            raise HTTPException(502, str(e))
        out["sent"] = True
        out["gateId"] = gate
        log.info("gate %s plate %s → %s %s", gate, payload["plate"]["text"], out["decision"].get("status"), "; ".join(out["decision"].get("reasons", [])))
        return out

    @app.post("/check")
    async def check(car: UploadFile = File(...), driver: Optional[UploadFile] = File(None), gate_id: str = Form("")) -> dict:
        d = await driver.read() if driver is not None and driver.filename else None
        return run_check(await car.read(), d, gate_id)

    # ---- demo dataset (scripts/demo-dataset): one-click scenarios ----
    def manifest() -> Optional[dict]:
        f = DATASET / "manifest.json"
        return json.loads(f.read_text()) if f.is_file() else None

    @app.get("/scenarios")
    def scenarios() -> dict:
        m = manifest()
        if not m:
            return {"scenarios": []}
        names = {e["empId"]: e["name"] for e in m["employees"]}
        return {"scenarios": m["scenarios"], "source": m["source"], "people": len(names)}

    @app.get("/dataset/{path:path}")
    def dataset_file(path: str) -> FileResponse:
        f = (DATASET / path).resolve()
        if DATASET.resolve() not in f.parents or f.suffix.lower() not in (".jpg", ".jpeg", ".png") or not f.is_file():
            raise HTTPException(404, "Not found")
        return FileResponse(f)

    @app.post("/scenarios/{sid}")
    def run_scenario(sid: str, gate_id: str = Form("")) -> dict:
        m = manifest()
        sc = next((x for x in (m or {}).get("scenarios", []) if x["id"] == sid), None)
        if not sc:
            raise HTTPException(404, "Unknown scenario")
        out = run_check((DATASET / sc["car"]).read_bytes(), (DATASET / sc["driver"]).read_bytes() if sc.get("driver") else None, gate_id)
        out["expect"] = sc["expect"]
        return out

    return app


PAGE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gate check from images</title>
<style>
 body{font:14px/1.5 -apple-system,system-ui,sans-serif;margin:0;background:#f6f7f9;color:#14171c}
 main{max-width:980px;margin:32px auto;padding:0 20px}
 h1{font-size:22px;margin:0 0 4px} .muted{color:#5b6470}
 form{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:20px 0}
 .card{background:#fff;border:1px solid #e3e6ea;border-radius:12px;padding:16px}
 label b{display:block;margin-bottom:6px} input[type=text]{width:160px;padding:6px 8px;border:1px solid #cfd4da;border-radius:6px}
 button{background:#14171c;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:600;cursor:pointer}
 button:disabled{opacity:.5} .row{grid-column:1/-1;display:flex;gap:16px;align-items:center}
 img{max-width:100%;border-radius:8px;display:block;margin-top:8px}
 .pill{display:inline-block;padding:2px 10px;border-radius:999px;font-weight:600;font-size:13px}
 .ok{background:#dcf5e5;color:#13673a}.warn{background:#fff1d6;color:#7a4b00}.bad{background:#fde2e1;color:#9b1c17}
 #result{display:none} td{padding:6px 8px;border-top:1px solid #eef0f2;vertical-align:middle} td img{width:56px;height:42px;object-fit:cover;margin:0;display:inline-block;border-radius:4px} button.sm{padding:5px 12px;font-size:13px} .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px} ul{margin:6px 0;padding-left:18px}
</style></head><body><main>
<h1>Gate check from images</h1>
<div class="muted">Plate and driver face are read on this Mac, then sent to SecuredPD (<code>{{SPD}}</code>) as one gate capture. The decision shows up in SecuredPD under Vehicles.</div>
<form id="f" class="card" style="display:grid">
 <label><b>Car photo (plate visible)</b><input type="file" name="car" accept="image/*" required></label>
 <label><b>Driver photo (optional)</b><input type="file" name="driver" accept="image/*"></label>
 <div class="row"><label>Gate id <input type="text" name="gate_id" value="{{GATE}}"></label><button id="go">Check at the gate</button><span id="busy" class="muted"></span></div>
</form>
<div id="demo" class="card" style="display:none;margin-bottom:16px"><b>Demo scenarios</b> <span class="muted" id="src"></span>
 <table id="sc" style="width:100%;border-collapse:collapse;margin-top:8px"></table></div>
<div id="result">
 <div class="card" style="margin-bottom:16px"><div id="decision"></div></div>
 <div class="grid"><div class="card"><b>Car</b><div id="plates"></div><img id="carImg"></div>
 <div class="card"><b>Driver</b><div id="face"></div><img id="drvImg"></div></div>
</div>
<script>
const $=id=>document.getElementById(id), pct=x=>Math.round(x*100)+'%';
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const tone=s=>/^(allowed|manual_approved)$/.test(s)?'ok':s==='denied'?'bad':'warn';
const pill=s=>`<span class="pill ${tone(s)}">${esc(String(s).replace('_',' '))}</span>`;
async function post(url,fd){const r=await fetch(url,{method:'POST',body:fd});const b=await r.json();if(!r.ok) throw new Error(b.detail||'Check failed');render(b);return b;}
$('f').onsubmit=async e=>{
 e.preventDefault(); $('go').disabled=true; $('busy').textContent='Reading… (the first check loads the models, ~10–20 s)';
 try{ await post('/check',new FormData($('f'))); }catch(err){alert(err.message)}finally{$('go').disabled=false;$('busy').textContent='';}
};
fetch('/scenarios').then(r=>r.json()).then(d=>{
 if(!d.scenarios.length) return; $('demo').style.display='block'; $('src').textContent='· '+d.people+' enrolled people · '+d.source.faces;
 $('sc').innerHTML=d.scenarios.map(s=>`<tr><td><img src="/dataset/${s.car}">${s.driver?` <img src="/dataset/${s.driver}">`:''}</td><td>${esc(s.title)}</td><td>expect ${pill(s.expect)}</td><td id="r-${s.id}"></td><td><button class="sm" data-id="${s.id}">Run</button></td></tr>`).join('');
 $('sc').querySelectorAll('button').forEach(b=>b.onclick=async()=>{
  b.disabled=true; const cell=$('r-'+b.dataset.id); cell.textContent='…';
  try{ const fd=new FormData(); fd.append('gate_id',document.querySelector('[name=gate_id]').value);
   const res=await post('/scenarios/'+b.dataset.id,fd); const got=res.sent?res.decision.status:'not sent';
   cell.innerHTML=pill(got)+(got===res.expect?' ✓':' ✗'); $('result').scrollIntoView({behavior:'smooth'});
  }catch(err){cell.textContent=err.message}finally{b.disabled=false}
 });
});
function render(b){
 {
  $('result').style.display='block';
  $('plates').innerHTML=b.plates.length?'<ul>'+b.plates.map(p=>`<li><b>${esc(p.text)}</b> · ${pct(p.confidence)}</li>`).join('')+'</ul>':'<div class="muted">No plate found</div>';
  $('carImg').src=b.carPreview||'';
  $('drvImg').src=b.driverPreview||''; $('drvImg').style.display=b.driverPreview?'block':'none';
  $('face').innerHTML=b.face===undefined?'<div class="muted">No driver photo</div>':b.face===null?'<div class="muted">No face found</div>':
   `<ul><li>Quality ${pct(b.face.quality)}</li><li>Liveness ${pct(b.face.liveness)}</li><li>${b.face.clearlyGood?'Clearly good — only the embedding is sent':'Not clearly good — a 112×112 crop is sent for review'}</li></ul>`;
  if(!b.sent){$('decision').innerHTML='<span class="pill warn">Not sent</span> '+esc(b.note);}
  else{const d=b.decision,s=d.status||'?';
   $('decision').innerHTML=`<div>Gate <b>${esc(b.gateId)}</b> · plate <b>${esc(d.plate||'')}</b></div><div style="margin-top:6px">SecuredPD decision: ${pill(s)}${d.bay?' · bay '+esc(d.bay):''}${b.expect?' · expected '+pill(b.expect):''}</div>`+(d.reasons&&d.reasons.length?'<ul>'+d.reasons.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'');}
 }
}
</script></main></body></html>"""


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    cfg = GateConfig.from_env()
    missing = [n for n, v in (("SPD_GATE_API_KEY", cfg.spd_key), ("ALPR_API_KEY", cfg.alpr_key), ("FACE_API_KEY", cfg.face_key)) if not v]
    if missing:
        sys.exit(f"Missing: {', '.join(missing)}")
    uvicorn.run(create_app(GateAgent(cfg)), host="127.0.0.1", port=int(os.environ.get("GATE_IMAGES_PORT", "8092")))
