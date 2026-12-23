#!/usr/bin/env bash
# Phase 1 gate AI on this Mac: ALPR service (:8090), face service (:8091) and the gate agent.
#   scripts/gate-ai.sh start | stop | status | logs
# Keys live in .env (generated on first start, never printed). SPD_GATE_API_KEY must be a SecuredPD API key
# with the gates:write scope (Settings → API keys).
# GATE_MODE=images (default, POC): a local page at http://127.0.0.1:8092 takes a car photo and a driver photo.
# GATE_MODE=video: GATE_SOURCE (default the demo gate footage) + driver camera (default this Mac's webcam).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.gate-ai"
VENV="$ROOT/.venv-gate"
ENV_FILE="$ROOT/.env"
mkdir -p "$RUN"

env_get() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
env_ensure() { # name generator
  if [ -z "$(env_get "$1")" ]; then printf '\n%s=%s\n' "$1" "$($2)" >> "$ENV_FILE"; echo "  generated $1 in .env"; fi
}
hex24() { openssl rand -hex 24; }
b64_32() { openssl rand -base64 32; }

venv() {
  if [ ! -x "$VENV/bin/python" ]; then
    echo "Creating $VENV …"
    python3.12 -m venv "$VENV"
    "$VENV/bin/pip" install -q --upgrade pip
    "$VENV/bin/pip" install -q -r "$ROOT/alpr-service/requirements.txt" -r "$ROOT/face-service/requirements.txt" requests
    # The headless OpenCV build cannot open cameras on macOS; the gate agent needs the webcam.
    if [ "$(uname)" = Darwin ]; then
      "$VENV/bin/pip" uninstall -q -y opencv-python-headless
      "$VENV/bin/pip" install -q "opencv-python==4.10.0.84"
    fi
  fi
}

# macOS framework Python re-launches itself, so the recorded PID is not the server: find each process by a
# marker in its command line instead.
marker() { case $1 in alpr) echo "--app-dir $ROOT/alpr-service";; face) echo "$ROOT/face-service/app.py";; gate) echo "$ROOT/ai-pipeline/gate";; esac; }
pids() { pgrep -f -- "$(marker "$1")" || true; }
running() { [ -n "$(pids "$1")" ]; }

launch() { # name dir command...
  local name=$1 dir=$2; shift 2
  if running "$name"; then echo "  $name already running"; return; fi
  (cd "$dir" && nohup "$@" >> "$RUN/$name.log" 2>&1 < /dev/null &)
  echo "  started $name (log: .gate-ai/$name.log)"
}

wait_health() { # name url
  for _ in $(seq 1 60); do curl -sf "$2" >/dev/null && return 0; sleep 1; done
  echo "  $1 did not become healthy — see .gate-ai/$1.log"; return 1
}

start() {
  env_ensure ALPR_API_KEY hex24
  env_ensure FACE_API_KEY hex24
  env_ensure SPD_BIOMETRIC_KEY b64_32
  if [ -z "$(env_get SPD_GATE_API_KEY)" ]; then
    echo "SPD_GATE_API_KEY is missing: create a key with the gates:write scope in SecuredPD (Settings → API keys) and add it to .env"; exit 1
  fi
  venv
  export ALPR_API_KEY FACE_API_KEY SPD_GATE_API_KEY
  ALPR_API_KEY="$(env_get ALPR_API_KEY)"; FACE_API_KEY="$(env_get FACE_API_KEY)"; SPD_GATE_API_KEY="$(env_get SPD_GATE_API_KEY)"
  launch alpr "$ROOT/alpr-service" "$VENV/bin/python" -m uvicorn app:app --app-dir "$ROOT/alpr-service" --host 127.0.0.1 --port 8090
  launch face "$ROOT/face-service" "$VENV/bin/python" "$ROOT/face-service/app.py"
  wait_health alpr http://127.0.0.1:8090/health
  wait_health face http://127.0.0.1:8091/health
  export SPD_URL="${SPD_URL:-http://localhost:3100}" GATE_ID="${GATE_ID:-ap-g-2-1}" DRIVER_SOURCE="${DRIVER_SOURCE:-0}"
  if [ "${GATE_MODE:-images}" = video ]; then
    export GATE_SOURCE="${GATE_SOURCE:-$HOME/sparking-demo/media/gate.mp4}"
    launch gate "$ROOT/ai-pipeline" "$VENV/bin/python" "$ROOT/ai-pipeline/gate.py"
  else
    launch gate "$ROOT/ai-pipeline" "$VENV/bin/python" "$ROOT/ai-pipeline/gate_images.py"
    wait_health gate http://127.0.0.1:8092/health
    echo "Gate check page: http://127.0.0.1:8092"
  fi
  echo "Gate AI running → $SPD_URL (gate $GATE_ID). Stop with: scripts/gate-ai.sh stop"
}

stop() {
  for n in gate face alpr; do
    p=$(pids "$n")
    if [ -n "$p" ]; then kill $p && echo "  stopped $n"; fi
  done
  for _ in $(seq 1 20); do running alpr || running face || running gate || return 0; sleep 0.5; done
}

status() { for n in alpr face gate; do if running "$n"; then echo "  $n: running (pid $(pids "$n" | tr '\n' ' '))"; else echo "  $n: stopped"; fi; done; }

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  logs) tail -n 40 "$RUN"/*.log ;;
  *) echo "usage: $0 start|stop|status|logs"; exit 2 ;;
esac
