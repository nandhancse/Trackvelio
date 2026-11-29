from uuid import uuid4
from time import monotonic

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings

# shortcut: Presence is process-local alongside the in-memory channel layer.
live_channels = {}


def online_device_ids():
    now = monotonic()
    return {
        device_id for device_id, sockets in live_channels.copy().items()
        if any(now - last_seen < settings.CONNECTION_UNSTABLE_SECONDS for last_seen in sockets.copy().values())
    }


def session_group(session_id):
    return f"session.{session_id}"


def role_group(session_id, role):
    return f"{session_group(session_id)}.{role.lower()}"


def device_group(session_id, device_id):
    return f"{session_group(session_id)}.device.{device_id}"


def event(kind, session_id, device_id, **payload):
    return {"type": kind, "session_id": str(session_id), "device_id": str(device_id),
            "message_id": str(uuid4()), **payload}


def publish(group, kind, device, **payload):
    async_to_sync(get_channel_layer().group_send)(group, {
        "type": "wire.event", "event": event(kind, device.session_id, device.pk, **payload),
    })
