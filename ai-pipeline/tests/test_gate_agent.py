"""Run from ai-pipeline/:  python -m unittest tests.test_gate_agent"""
import unittest

import numpy as np

from src.gate_agent import BestFace, Dedupe, GateAgent, GateConfig, PlateStabiliser, build_payload, normalise_plate


class Resp:
    def __init__(self, body, status=200):
        self.body, self.status_code, self.headers, self.text = body, status, {"content-type": "application/json"}, ""

    def json(self):
        return self.body

    def raise_for_status(self):
        pass


class StabiliserTest(unittest.TestCase):
    def test_accepts_two_strong_reads(self):
        s = PlateStabiliser()
        self.assertIsNone(s.add("AP 5BE 3663", 0.96, 0.0))
        self.assertEqual(s.add("ap5be3663", 0.99, 1.0), ("AP5BE3663", 0.99))

    def test_votes_out_a_wrong_character(self):
        s = PlateStabiliser(agree=3)
        s.add("KL47F7876", 0.96, 0.0)
        s.add("KL47F7878", 0.999, 0.3)
        self.assertEqual(s.add("KL47F7878", 0.998, 0.6), ("KL47F7878", 0.999))

    def test_weak_but_consistent_reads_go_to_review(self):
        s = PlateStabiliser()
        got = [s.add("WB02AB1234", 0.9, t * 0.3) for t in range(5)]
        self.assertEqual(got[:4], [None] * 4)
        self.assertEqual(got[4], ("WB02AB1234", 0.84))  # below SecuredPD's 0.85: an officer checks the plate

    def test_rejects_a_single_or_weak_or_old_read(self):
        s = PlateStabiliser()
        self.assertIsNone(s.add("AP5BE3663", 0.97, 0.0))
        self.assertIsNone(s.add("AP5BE3663", 0.97, 3.5))  # first read is older than 3 s
        self.assertIsNone(PlateStabiliser().add("AP5BE3663", 0.6, 0.0))
        s2 = PlateStabiliser()
        s2.add("AP5BE3663", 0.6, 0.0)
        self.assertIsNone(s2.add("AP5BE3663", 0.6, 0.5))

    def test_normalises(self):
        self.assertEqual(normalise_plate("KL.6D.827"), "KL6D827")


class DedupeTest(unittest.TestCase):
    def test_holds_the_same_plate_for_60_seconds(self):
        d = Dedupe()
        self.assertTrue(d.allow("AP5BE3663", 0))
        self.assertFalse(d.allow("AP5BE3663", 59))
        self.assertTrue(d.allow("KL6D827", 59))
        self.assertTrue(d.allow("AP5BE3663", 61))


class PayloadTest(unittest.TestCase):
    def test_good_face_has_no_crop_and_doubtful_face_has_one(self):
        good = BestFace([0.1] * 128, 0.9, 0.95, crop=b"jpg")
        p = build_payload("ap-g-2-1", "AP5BE3663", 0.93, good)
        self.assertEqual(p["plate"], {"text": "AP5BE3663", "confidence": 0.93})
        self.assertEqual(p["faces"][0]["seat"], "driver")
        self.assertNotIn("crop", p["faces"][0])
        doubtful = BestFace([0.1] * 128, 0.9, 0.3, crop=b"jpg")
        self.assertIn("crop", build_payload("ap-g-2-1", "AP5BE3663", 0.93, doubtful)["faces"][0])

    def test_no_face_sends_an_empty_list(self):
        self.assertEqual(build_payload("ap-g-2-1", "AP5BE3663", 0.93, None)["faces"], [])


class AgentTest(unittest.TestCase):
    def test_keeps_the_best_driver_face_and_sends_one_capture_per_plate(self):
        sent = []

        def http(url, **kw):
            if url.endswith("/gate-capture"):
                sent.append(kw["json"])
                return Resp({"ok": True, "result": {"status": "allowed", "bay": "A-01", "reasons": []}})
            raise AssertionError(url)

        agent = GateAgent(GateConfig(spd_key="k", face_wait=0.0), http=http)
        frame = np.zeros((240, 320, 3), np.uint8)
        box = {"x": 100, "y": 60, "w": 80, "h": 80}
        agent.on_plates([{"text": "AP5BE3663", "confidence": 0.96}], 0.0)  # opens the driver window
        agent.on_driver_faces(frame, [{"box": box, "embedding": [0.2] * 128, "quality": 0.5, "liveness": 0.5}])
        agent.on_driver_faces(frame, [{"box": box, "embedding": [0.3] * 128, "quality": 0.9, "liveness": 0.95}])
        got = agent.on_plates([{"text": "AP5BE3663", "confidence": 0.97}], 1.0)
        self.assertEqual(got, ("AP5BE3663", 0.97))
        self.assertEqual(agent.finish(*got)["status"], "allowed")
        self.assertIsNone(agent.finish(*got))  # same plate again within 60 s
        self.assertEqual(len(sent), 1)
        self.assertEqual(sent[0]["faces"][0]["embedding"], [0.3] * 128)
        self.assertNotIn("crop", sent[0]["faces"][0])


if __name__ == "__main__":
    unittest.main()
