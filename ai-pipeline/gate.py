#!/usr/bin/env python3
"""Gate agent: real plates (ALPR service) and driver faces (face service) → SecuredPD. See src/gate_agent.py."""
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from src.gate_agent import GateAgent, GateConfig  # noqa: E402

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    cfg = GateConfig.from_env()
    missing = [n for n, v in (("SPD_GATE_API_KEY", cfg.spd_key), ("GATE_SOURCE", cfg.gate_source), ("ALPR_API_KEY", cfg.alpr_key), ("FACE_API_KEY", cfg.face_key)) if not v]
    if missing:
        sys.exit(f"Missing: {', '.join(missing)}")
    GateAgent(cfg).run()
