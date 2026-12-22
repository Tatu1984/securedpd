"""Run from ai-pipeline/:  python -m unittest discover -s tests -t ."""
import asyncio
import time
import unittest

from aiohttp import web
from aiohttp.test_utils import TestServer

from src.publisher import DetectionEvent, EventPublisher


def event(track_id=1, bbox=(100, 50, 200, 100), confidence=0.8, camera="cam-1"):
    x, y, w, h = bbox
    return DetectionEvent(
        camera_id=camera, parking_lot_id="lot-1", timestamp="2026-12-21T00:00:00Z",
        detections=[{"classId": 2, "className": "car", "confidence": confidence, "trackId": track_id,
                     "bbox": {"x": x, "y": y, "width": w, "height": h}}],
        slot_updates=[], frame_number=1, frame_width=1000, frame_height=500)


class PublisherTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.requests, self.status, self.delay = [], 200, 0

        async def handler(request):
            await asyncio.sleep(self.delay)
            self.requests.append((request.headers.get("authorization"), await request.json()))
            return web.json_response({}, status=self.status)

        app = web.Application()
        app.router.add_post("/api/v1/ingest/detection", handler)
        self.server = TestServer(app)
        await self.server.start_server()
        self.pub = EventPublisher(api_endpoint=str(self.server.make_url("/api/v1/ingest/detection")),
                                  flush_interval=60, api_key="spd_live_k123", min_track_hits=3)
        await self.pub.start()

    async def asyncTearDown(self):
        await self.pub.stop()
        await self.server.close()

    async def send(self, *events):
        for e in events:
            await self.pub.publish(e)
        await self.pub._flush()

    async def test_sends_the_shape_the_api_accepts(self):
        await self.send(event(), event(), event())
        self.assertEqual(self.requests, [("Bearer spd_live_k123", {
            "cameraId": "cam-1", "eventType": "VEHICLE_DETECTED", "objectType": "vehicle", "vehicleType": "car",
            "confidence": 0.8, "trackingId": "1", "bbox": {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}})])

    async def test_ignores_flickers_and_reports_each_track_once(self):
        await self.send(event(1), event(1), event(2))
        self.assertEqual(self.requests, [])
        await self.send(*[event(1)] * 10)
        self.assertEqual(len(self.requests), 1)

    async def test_same_track_number_on_two_cameras_is_two_vehicles(self):
        await self.send(*[event(1, camera="a")] * 3, *[event(1, camera="b")] * 3)
        self.assertEqual({body["cameraId"] for _, body in self.requests}, {"a", "b"})

    async def test_box_is_clamped_to_the_frame(self):
        await self.send(*[event(bbox=(-20, 450, 2000, 100))] * 3)
        self.assertEqual(self.requests[0][1]["bbox"], {"x": 0.0, "y": 0.9, "width": 1.0, "height": 0.1})

    async def test_server_error_is_retried(self):
        self.status = 503
        await self.send(*[event()] * 3)
        self.status = 200
        await self.pub._flush()
        await self.pub._flush()
        self.assertEqual(len(self.requests), 2)

    async def test_rejected_event_is_not_retried(self):
        self.status = 401
        await self.send(*[event()] * 3)
        await self.pub._flush()
        self.assertEqual(len(self.requests), 1)

    async def test_overlapping_flushes_do_not_duplicate(self):
        for e in [event()] * 3:
            await self.pub.publish(e)
        await asyncio.gather(self.pub._flush(), self.pub._flush())
        self.assertEqual(len(self.requests), 1)

    async def test_slow_api_does_not_hold_up_detection(self):
        self.delay = 0.5
        started = time.monotonic()
        for _ in range(30):
            await self.pub.publish(event())
        self.assertLess(time.monotonic() - started, 0.2)


if __name__ == "__main__":
    unittest.main()
