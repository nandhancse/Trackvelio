import asyncio
import json
import re
from collections import deque
from time import monotonic
from uuid import UUID

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from races.recovery import mark_device_loss, mark_missed_start, recover_command
from races.services import RaceConflict, acknowledge, outstanding_command, race_state, session_device

from .models import Device
from .realtime import device_group, event, live_channels, online_device_ids, role_group, session_group
from .serializers import DeviceSerializer

AUTH_TIMEOUT = 5
presence_lock = asyncio.Lock()
authenticate_device = database_sync_to_async(session_device)


@database_sync_to_async
def has_session_access(device):
    return device.has_active_membership()


@database_sync_to_async
@transaction.atomic
def record_presence(device, status, *, seen=False, summary=None, mark_loss=False):
    current = Device.objects.get(pk=device.pk, session_id=device.session_id)
    gap_changed = mark_device_loss(current) if mark_loss else False
    fields = ["connection_status"]
    current.connection_status = status
    if seen:
        current.last_seen = timezone.now()
        fields.append("last_seen")
    if current.role == Device.Role.CAMERA and isinstance(summary, dict):
        pending, failed = summary.get("pending"), summary.get("failed")
        if type(pending) is int and type(failed) is int and 0 <= failed <= pending <= 5000:
            current.queue_pending, current.queue_failed = pending, failed
            fields.extend(["queue_pending", "queue_failed"])
    current.save(update_fields=fields)
    return dict(DeviceSerializer(current).data), gap_changed


@database_sync_to_async
@transaction.atomic
def session_devices(session_id, socket_ids):
    devices = list(Device.objects.filter(session_id=session_id).order_by("role", "name", "id"))
    # Reconcile old database state if Daphne stopped without closing its sockets.
    for device in devices:
        if device.pk not in socket_ids and device.connection_status != Device.Connection.DISCONNECTED:
            mark_device_loss(device)
            device.connection_status = Device.Connection.DISCONNECTED
            device.save(update_fields=["connection_status"])
    return list(DeviceSerializer(devices, many=True).data)


@database_sync_to_async
def is_session_camera(session_id, device_id):
    return Device.valid_credentials().filter(pk=device_id, session_id=session_id, role=Device.Role.CAMERA).exists()


class SessionConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        self.session_id = self.scope["url_route"]["kwargs"]["session_id"]
        self.device = None
        self.group_names = ()
        self.registered = False
        self.revoked = False
        self.delivered = deque(maxlen=64)
        self.last_heartbeat = monotonic()
        self.warned = False
        self.authenticated = asyncio.Event()
        await self.accept()
        self.watchdog = asyncio.create_task(self.watch_idle())

    async def watch_idle(self):
        try:
            await asyncio.wait_for(self.authenticated.wait(), timeout=AUTH_TIMEOUT)
        except TimeoutError:
            await self.close(code=4401)
            return
        while True:
            await asyncio.sleep(min(1, settings.HEARTBEAT_SECONDS / 2))
            age = monotonic() - self.last_heartbeat
            if age >= settings.CONNECTION_TIMEOUT_SECONDS:
                await self.close(code=4408)
                return
            if age >= settings.CONNECTION_UNSTABLE_SECONDS and not self.warned:
                async with presence_lock:
                    if self.device.pk in online_device_ids() or monotonic() - self.last_heartbeat < settings.CONNECTION_UNSTABLE_SECONDS:
                        continue
                    self.warned = True
                    details, gap = await record_presence(self.device, Device.Connection.UNSTABLE, mark_loss=True)
                    await self.broadcast_presence("device.status", details)
                if gap:
                    await self.broadcast_race_state()

    async def receive(self, text_data=None, bytes_data=None, **kwargs):
        if not text_data or len(text_data) > 4096:
            await self.close(code=4400)
            return
        try:
            data = json.loads(text_data)
        except ValueError:
            await self.close(code=4400)
            return
        if not isinstance(data, dict):
            await self.close(code=4400)
            return
        await self.receive_json(data)

    async def receive_json(self, data, **kwargs):
        kind = data.get("type")
        if not self.registered:
            token = data.get("token")
            if kind != "authenticate" or not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
                await self.close(code=4401)
                return
            await self.authenticate(token)
            return

        if not await self.authorized():
            return
        if kind == "heartbeat":
            async with presence_lock:
                self.last_heartbeat = monotonic()
                self.warned = False
                live_channels[self.device.pk][self.channel_name] = self.last_heartbeat
                details, _ = await record_presence(self.device, Device.Connection.ONLINE, seen=True, summary=data.get("queue"))
                await self.broadcast_presence("device.status", details)
            await self.send_json(self.event("heartbeat"))
            await self.sync_race()
        elif kind == "test.message" and self.device.role == Device.Role.CONTROLLER:
            await self.send_test(data)
        elif kind == "test.acknowledged" and self.device.role == Device.Role.CAMERA:
            await self.acknowledge(data)
        elif kind in ("race.started_ack", "race.ended_ack") and self.device.role == Device.Role.CAMERA:
            await self.acknowledge_race(kind, data)
        elif kind == "race.recovered" and self.device.role == Device.Role.CAMERA:
            if await database_sync_to_async(recover_command)(self.device, data.get("race_id"), data.get("command_id")):
                await self.broadcast_race_state()
        else:
            await self.send_json(self.event("error", detail="This device cannot send that event."))

    async def authenticate(self, token):
        self.device = await authenticate_device(self.session_id, token)
        if self.device is None:
            await self.close(code=4401)
            return
        self.group_names = (
            session_group(self.session_id), role_group(self.session_id, self.device.role),
            device_group(self.session_id, self.device.pk),
        )
        for group in self.group_names:
            await self.channel_layer.group_add(group, self.channel_name)
        async with presence_lock:
            channels = live_channels.setdefault(self.device.pk, {})
            first_socket = not channels
            self.last_heartbeat = monotonic()
            channels[self.channel_name] = self.last_heartbeat
            self.registered = True
            self.authenticated.set()
            gap = False
            was_connected = (self.device.paired_at is not None and self.device.last_seen is not None
                             and self.device.last_seen > self.device.paired_at)
            if first_socket and was_connected:
                reconnecting, gap = await record_presence(self.device, Device.Connection.RECONNECTING, mark_loss=True)
                await self.broadcast_presence("device.status", reconnecting)
            details, opened_gap = await record_presence(
                self.device, Device.Connection.ONLINE, seen=True, mark_loss=first_socket and not was_connected,
            )
            gap = gap or opened_gap
            await self.send_snapshot(self.device.pk)
            if first_socket:
                await self.broadcast_presence("device.connected", details)
        await self.sync_race()
        if gap:
            await self.broadcast_race_state()

    async def sync_race(self):
        if self.device.role == Device.Role.CAMERA and await database_sync_to_async(mark_missed_start)(self.device):
            await self.broadcast_race_state()
        state = await database_sync_to_async(race_state)(self.session_id)
        await self.send_json(self.event("race.updated", state=state))
        if self.device.role == Device.Role.CAMERA and (state["current_race"] or state["latest_ended_race"]):
            pending = await database_sync_to_async(outstanding_command)(self.device)
            if pending:
                controller_id, kind, payload = pending
                await self.send_json(event(f"race.{kind}", self.session_id, controller_id, **payload))

    async def disconnect(self, close_code):
        self.watchdog.cancel()
        for group in self.group_names:
            await self.channel_layer.group_discard(group, self.channel_name)
        if self.registered:
            gap = False
            async with presence_lock:
                channels = live_channels[self.device.pk]
                del channels[self.channel_name]
                if not channels:
                    del live_channels[self.device.pk]
                    details, gap = await record_presence(self.device, Device.Connection.DISCONNECTED, mark_loss=True)
                    await self.broadcast_presence("device.disconnected", details)
            if gap:
                await self.broadcast_race_state()

    def event(self, kind, **payload):
        return event(kind, self.session_id, self.device.pk, **payload)

    async def authorized(self):
        if not self.registered or self.revoked:
            return False
        if await has_session_access(self.device):
            return True
        self.revoked = True
        await self.close(code=4401)
        return False

    async def send_snapshot(self, origin):
        devices = await session_devices(self.session_id, set(live_channels))
        await self.send_json(event(
            "session.updated", self.session_id, origin, devices=devices,
            heartbeat_interval_ms=settings.HEARTBEAT_SECONDS * 1000,
            unstable_after_ms=settings.CONNECTION_UNSTABLE_SECONDS * 1000,
            connection_timeout_ms=settings.CONNECTION_TIMEOUT_SECONDS * 1000,
        ))

    async def session_changed(self, message):
        if await self.authorized():
            async with presence_lock:
                await self.send_snapshot(message["origin"])

    async def device_revoked(self, message):
        if self.registered:
            self.revoked = True
            await self.close(code=4401)

    async def broadcast_presence(self, kind, details):
        await self.channel_layer.group_send(
            session_group(self.session_id), {"type": "wire.event", "event": self.event(kind, device=details)},
        )

    async def broadcast_race_state(self):
        state = await database_sync_to_async(race_state)(self.session_id)
        await self.channel_layer.group_send(
            session_group(self.session_id),
            {"type": "wire.event", "event": self.event("race.updated", state=state)},
        )

    async def send_test(self, data):
        text = data.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > 160:
            await self.send_json(self.event("error", detail="Test messages must contain between 1 and 160 characters."))
            return
        target = data.get("target_device_id")
        group = role_group(self.session_id, Device.Role.CAMERA)
        if target is not None:
            try:
                target = UUID(str(target))
            except ValueError:
                target = None
            if target is None or not await is_session_camera(self.session_id, target) or target not in online_device_ids():
                await self.send_json(self.event("error", detail="That camera is unavailable in this session."))
                return
            group = device_group(self.session_id, target)
        message = self.event("test.message", text=text.strip(), target_device_id=str(target) if target else None)
        await self.channel_layer.group_send(group, {"type": "wire.event", "event": message})
        await self.send_json(message)

    async def acknowledge(self, data):
        reply_to = data.get("reply_to")
        if not isinstance(reply_to, str) or reply_to not in self.delivered:
            await self.send_json(self.event("error", detail="There is no outstanding test message with that ID."))
            return
        self.delivered.remove(reply_to)
        await self.channel_layer.group_send(
            role_group(self.session_id, Device.Role.CONTROLLER),
            {"type": "wire.event", "event": self.event("test.acknowledged", reply_to=reply_to)},
        )

    async def wire_event(self, message):
        if not await self.authorized():
            return
        outgoing = message["event"]
        if outgoing["type"] == "test.message":
            self.delivered.append(outgoing["message_id"])
        await self.send_json(outgoing)

    async def acknowledge_race(self, kind, data):
        command = "start" if kind == "race.started_ack" else "end"
        try:
            result = await database_sync_to_async(acknowledge)(
                self.device, command, data.get("race_id"), data.get("command_id"),
            )
        except RaceConflict as error:
            await self.send_json(self.event("error", detail=str(error)))
            return
        if result:
            await self.channel_layer.group_send(
                role_group(self.session_id, Device.Role.CONTROLLER),
                {"type": "wire.event", "event": self.event(kind, **result)},
            )
            state = await database_sync_to_async(race_state)(self.session_id)
            await self.channel_layer.group_send(
                session_group(self.session_id),
                {"type": "wire.event", "event": self.event("race.updated", state=state)},
            )
