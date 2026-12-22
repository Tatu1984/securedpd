"""
Detection Event Publisher
Sends detection events to the Next.js API and optionally MQTT
"""
import asyncio
import json
import logging
from collections import deque
from typing import List, Dict, Optional
from dataclasses import dataclass
from datetime import datetime
import aiohttp

logger = logging.getLogger(__name__)

MAX_REMEMBERED_TRACKS = 5000
MAX_WAITING_EVENTS = 1000  # oldest are dropped if the API stays down


@dataclass
class DetectionEvent:
    """Detection event to be published"""
    camera_id: str
    parking_lot_id: str
    timestamp: str
    detections: List[Dict]
    slot_updates: List[Dict]
    frame_number: int
    frame_width: int
    frame_height: int
    zone_id: Optional[str] = None

    def to_dict(self) -> Dict:
        return {
            "cameraId": self.camera_id,
            "parkingLotId": self.parking_lot_id,
            "zoneId": self.zone_id,
            "timestamp": self.timestamp,
            "frameNumber": self.frame_number,
            "detections": self.detections,
            "slotUpdates": self.slot_updates
        }


class EventPublisher:
    """
    Publishes detection events to HTTP API and MQTT broker
    """

    def __init__(
        self,
        api_endpoint: str = "http://localhost:3000/api/v1/ingest/detection",
        batch_size: int = 10,
        flush_interval: float = 1.0,
        mqtt_enabled: bool = False,
        mqtt_host: str = "localhost",
        mqtt_port: int = 1883,
        mqtt_topic_prefix: str = "sparking/detection",
        api_key: str = "",
        min_track_hits: int = 3
    ):
        self.api_endpoint = api_endpoint
        self.batch_size = batch_size
        self.flush_interval = flush_interval
        self.mqtt_enabled = mqtt_enabled
        self.mqtt_host = mqtt_host
        self.mqtt_port = mqtt_port
        self.mqtt_topic_prefix = mqtt_topic_prefix

        self.api_key = api_key
        self.min_track_hits = min_track_hits

        self._queue: List[DetectionEvent] = []
        self._outbox: deque = deque(maxlen=MAX_WAITING_EVENTS)
        self._track_hits: Dict[tuple, int] = {}
        self._flush_now = asyncio.Event()
        self._flush_lock = asyncio.Lock()
        self._session: Optional[aiohttp.ClientSession] = None
        self._mqtt_client = None
        self._running = False
        self._flush_task = None

    async def start(self):
        """Start the publisher"""
        self._session = aiohttp.ClientSession(
            timeout=aiohttp.ClientTimeout(total=10),
            headers={"Content-Type": "application/json"}
        )
        self._running = True
        if not self.api_key:
            logger.warning("SPD_API_KEY is not set: SecuredPD will reject every detection")

        if self.mqtt_enabled:
            await self._connect_mqtt()

        # Start background flush task
        self._flush_task = asyncio.create_task(self._flush_loop())
        logger.info("Event publisher started")

    async def stop(self):
        """Stop the publisher and flush remaining events"""
        self._running = False

        if self._flush_task:
            self._flush_task.cancel()
            try:
                await self._flush_task
            except asyncio.CancelledError:
                pass

        # Flush remaining events
        await self._flush()

        if self._session:
            await self._session.close()

        if self._mqtt_client:
            self._mqtt_client.disconnect()

        logger.info("Event publisher stopped")

    async def publish(self, event: DetectionEvent):
        """Queue an event; the flush task sends it, so detection never waits for the network"""
        self._queue.append(event)

        if len(self._queue) >= self.batch_size:
            self._flush_now.set()

    async def publish_slot_update(
        self,
        camera_id: str,
        parking_lot_id: str,
        slot_id: str,
        is_occupied: bool,
        confidence: float = 0.0,
        vehicle_type: Optional[str] = None,
        license_plate: Optional[str] = None
    ):
        """Publish a single slot update immediately"""
        # Sent as a detection event (SLOT_OCCUPIED / SLOT_VACATED) to the same SecuredPD endpoint.
        payload = {
            "cameraId": camera_id,
            "eventType": "SLOT_OCCUPIED" if is_occupied else "SLOT_VACATED",
            "objectType": "slot",
            "confidence": max(0.0, min(1.0, confidence)),
            "bbox": {"x": 0, "y": 0, "width": 0, "height": 0},
            "trackingId": str(slot_id),
            **({"vehicleType": vehicle_type} if vehicle_type else {}),
            **({"licensePlate": license_plate} if license_plate else {}),
        }

        try:
            async with self._session.post(
                self.api_endpoint,
                json=payload,
                headers={"Authorization": f"Bearer {self.api_key}"}
            ) as response:
                if response.status != 200:
                    logger.warning(f"Slot update failed: {response.status}")
        except Exception as e:
            logger.error(f"Failed to publish slot update: {e}")

        # Also publish to MQTT if enabled
        if self.mqtt_enabled and self._mqtt_client:
            topic = f"{self.mqtt_topic_prefix}/slot/{slot_id}"
            self._mqtt_client.publish(topic, json.dumps(payload))

    async def _flush_loop(self):
        """Background task to flush events periodically"""
        while self._running:
            try:
                await asyncio.wait_for(self._flush_now.wait(), timeout=self.flush_interval)
            except asyncio.TimeoutError:
                pass
            self._flush_now.clear()
            await self._flush()

    def _to_api_events(self, event: DetectionEvent) -> List[Dict]:
        """
        One VEHICLE_DETECTED event per vehicle, in the shape of the API's
        detectionEventSchema (bbox as fractions of the frame). A track is
        reported once, when it has been seen min_track_hits times.
        """
        def fraction(value: float, size: int) -> float:
            return min(1.0, max(0.0, value / size))

        api_events = []
        for det in event.detections:
            key = (event.camera_id, det["trackId"])
            hits = self._track_hits.pop(key, 0) + 1
            self._track_hits[key] = hits  # re-insert: oldest tracks stay first
            if len(self._track_hits) > MAX_REMEMBERED_TRACKS:
                del self._track_hits[next(iter(self._track_hits))]
            if hits != self.min_track_hits:
                continue
            box = det["bbox"]
            left = fraction(box["x"], event.frame_width)
            top = fraction(box["y"], event.frame_height)
            right = fraction(box["x"] + box["width"], event.frame_width)
            bottom = fraction(box["y"] + box["height"], event.frame_height)
            api_events.append({
                "cameraId": event.camera_id,
                "eventType": "VEHICLE_DETECTED",
                "objectType": "vehicle",
                "vehicleType": det["className"],
                "confidence": det["confidence"],
                "trackingId": str(det["trackId"]),
                "bbox": {"x": left, "y": top, "width": round(right - left, 6), "height": round(bottom - top, 6)},
            })
        return api_events

    async def _send_outbox(self):
        """Send waiting events in order; keep them if the API is unreachable"""
        while self._outbox:
            body = self._outbox[0]
            label = f"{body['vehicleType']} track {body['trackingId']} on {body['cameraId']}"
            try:
                async with self._session.post(
                    self.api_endpoint, json=body, headers={"Authorization": f"Bearer {self.api_key}"}
                ) as response:
                    if response.status >= 500:
                        logger.warning(f"API returned {response.status}, will retry {label}")
                        return
                    if response.status == 200:
                        logger.info(f"Delivered {label} ({body['confidence']:.2f})")
                    else:
                        logger.warning(f"API rejected {label}: {response.status} {(await response.text())[:200]}")
            except (aiohttp.ClientError, asyncio.TimeoutError) as e:
                logger.error(f"API unreachable, will retry {label}: {e}")
                return
            self._outbox.popleft()

    async def _flush(self):
        """Flush queued events to API"""
        async with self._flush_lock:
            await self._flush_queue()

    async def _flush_queue(self):
        if not self._queue and not self._outbox:
            return

        events = self._queue.copy()
        self._queue.clear()

        for event in events:
            self._outbox.extend(self._to_api_events(event))
        await self._send_outbox()

        # Publish to MQTT if enabled
        if self.mqtt_enabled and self._mqtt_client:
            for event in events:
                topic = f"{self.mqtt_topic_prefix}/camera/{event.camera_id}"
                try:
                    self._mqtt_client.publish(topic, json.dumps(event.to_dict()))
                except Exception as e:
                    logger.error(f"MQTT publish failed: {e}")

    async def _connect_mqtt(self):
        """Connect to MQTT broker"""
        try:
            import paho.mqtt.client as mqtt

            self._mqtt_client = mqtt.Client()

            def on_connect(client, userdata, flags, rc):
                if rc == 0:
                    logger.info(f"Connected to MQTT broker at {self.mqtt_host}:{self.mqtt_port}")
                else:
                    logger.error(f"MQTT connection failed with code {rc}")

            self._mqtt_client.on_connect = on_connect
            self._mqtt_client.connect_async(self.mqtt_host, self.mqtt_port)
            self._mqtt_client.loop_start()

        except ImportError:
            logger.warning("paho-mqtt not installed, MQTT disabled")
            self.mqtt_enabled = False
        except Exception as e:
            logger.error(f"Failed to connect to MQTT: {e}")
            self.mqtt_enabled = False


class WebSocketPublisher:
    """
    Publishes events via WebSocket for real-time updates
    """

    def __init__(self, ws_url: str = "ws://localhost:3000/api/realtime/ws"):
        self.ws_url = ws_url
        self._ws = None
        self._running = False

    async def connect(self):
        """Connect to WebSocket server"""
        try:
            import websockets
            self._ws = await websockets.connect(self.ws_url)
            self._running = True
            logger.info(f"Connected to WebSocket at {self.ws_url}")
        except Exception as e:
            logger.error(f"WebSocket connection failed: {e}")
            raise

    async def disconnect(self):
        """Disconnect from WebSocket server"""
        self._running = False
        if self._ws:
            await self._ws.close()

    async def publish(self, event: DetectionEvent):
        """Publish event via WebSocket"""
        if not self._ws:
            logger.warning("WebSocket not connected")
            return

        try:
            await self._ws.send(json.dumps({
                "type": "detection",
                "data": event.to_dict()
            }))
        except Exception as e:
            logger.error(f"WebSocket send failed: {e}")
            # Try to reconnect
            await self.connect()
