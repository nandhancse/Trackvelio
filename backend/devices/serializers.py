import re

from rest_framework import serializers

from .models import CameraSession, Device


class CameraSessionSerializer(serializers.ModelSerializer):
    session_id = serializers.UUIDField(source="pk", read_only=True)
    connection_code = serializers.SerializerMethodField()

    class Meta:
        model = CameraSession
        fields = ("session_id", "connection_code", "status", "created_at", "code_expires_at", "is_active")
        read_only_fields = fields

    def get_connection_code(self, session):
        if session.is_active and session.status == CameraSession.Status.WAITING:
            return session.connection_code
        return None


class PairingSerializer(serializers.Serializer):
    connection_code = serializers.JSONField()

    def validate_connection_code(self, code):
        if not isinstance(code, str) or re.fullmatch(r"[0-9]{6}", code) is None:
            raise serializers.ValidationError("Enter exactly six digits as a string.")
        return code


class DeviceSerializer(serializers.ModelSerializer):
    device_id = serializers.UUIDField(source="pk", read_only=True)

    class Meta:
        model = Device
        fields = ("device_id", "name", "role", "connection_status", "last_seen",
                  "last_sync_at", "queue_pending", "queue_failed")
        read_only_fields = fields


def session_details(session, device):
    data = dict(CameraSessionSerializer(session).data)
    if session.status == CameraSession.Status.JOINED:
        data.update(status=device.session.status, is_active=device.session.is_active)
    data.update(active_session_id=str(device.session_id), device=DeviceSerializer(device).data)
    return data
