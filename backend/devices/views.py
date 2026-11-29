import re
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (
    CameraSession, CodeUnavailable, Device, PairingRateBucket, PairingRejected,
    credential_digest,
)
from .realtime import device_group, session_group
from .serializers import DeviceSerializer, PairingSerializer, session_details

PAIRING_ERRORS = {
    "invalid_code": (status.HTTP_404_NOT_FOUND, "No camera session matches that code."),
    "code_expired": (status.HTTP_410_GONE, "That code has expired. Ask the camera for a new code."),
    "session_unavailable": (status.HTTP_409_CONFLICT, "That camera session is unavailable."),
    "code_used": (status.HTTP_409_CONFLICT, "That code was already used. Ask the camera for a new code."),
}


def bearer_credential(request):
    parts = request.headers.get("Authorization", "").split()
    if len(parts) == 2 and parts[0].lower() == "bearer" and re.fullmatch(r"[A-Za-z0-9_-]{43}", parts[1]):
        return parts[1]
    return None


def credential_required():
    return Response(
        {"detail": "Send the session credential as a Bearer token."},
        status=status.HTTP_401_UNAUTHORIZED, headers={"WWW-Authenticate": "Bearer"},
    )


@api_view(["GET"])
def health(request):
    return Response({"status": "ok"})


@method_decorator(never_cache, name="dispatch")
class CameraSessionCreateView(APIView):
    def post(self, request):
        if request.data != {}:
            raise ValidationError({"detail": "Send an empty JSON object."})

        try:
            session, credential = CameraSession.issue()
        except CodeUnavailable:
            return Response(
                {"detail": "Could not allocate a connection code. Try again shortly."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        data = session_details(session, session.issued_camera)
        return Response({**data, "session_token": credential}, status=status.HTTP_201_CREATED)


@method_decorator(never_cache, name="dispatch")
class CameraSessionDetailView(APIView):
    def get(self, request, session_id):
        credential = bearer_credential(request)
        if credential is None:
            return credential_required()
        device = Device.valid_credentials().select_related("session", "origin_session").filter(
            Q(session_id=session_id) | Q(origin_session_id=session_id),
            credential_digest=credential_digest(credential),
        ).first()
        if device is None or (device.session.status == CameraSession.Status.PAIRED and not device.session.is_active):
            raise NotFound()
        session = device.session if device.session_id == session_id else device.origin_session
        session.expire_if_due()
        return Response(session_details(session, device))


@method_decorator(never_cache, name="dispatch")
class PairingView(APIView):
    def post(self, request, session_id=None):
        credential = bearer_credential(request) if session_id is not None else None
        if session_id is not None and credential is None:
            return credential_required()
        serializer = PairingSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {"code": "invalid_format", "detail": "Enter exactly six digits as a string."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Use the direct connection address, which clients cannot set with a request header.
        retry_after = PairingRateBucket.record_attempt(request.META.get("REMOTE_ADDR") or "unknown")
        if retry_after is not None:
            return Response(
                {"code": "rate_limited", "detail": "Too many pairing attempts. Try again shortly."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(retry_after)},
            )

        try:
            code = serializer.validated_data["connection_code"]
            if session_id is not None:
                camera, controller = Device.add_camera(session_id, credential, code)
                async_to_sync(get_channel_layer().group_send)(
                    session_group(session_id), {"type": "session.changed", "origin": str(controller.pk)},
                )
                return Response({"session_id": str(session_id), "device": DeviceSerializer(camera).data})
            controller, credential = Device.pair(code)
        except PairingRejected as error:
            if error.reason == "invalid_controller":
                raise NotFound() from error
            response_status, detail = PAIRING_ERRORS[error.reason]
            return Response({"code": error.reason, "detail": detail}, status=response_status)

        data = session_details(controller.session, controller)
        return Response({**data, "controller_id": str(controller.pk), "controller_token": credential})


@method_decorator(never_cache, name="dispatch")
class DeviceRevocationView(APIView):
    @transaction.atomic
    def post(self, request, session_id, device_id):
        credential = bearer_credential(request)
        if credential is None:
            return credential_required()
        actor = get_object_or_404(Device.valid_credentials(),
                                  session_id=session_id, credential_digest=credential_digest(credential),
                                  session__is_active=True, session__status=CameraSession.Status.PAIRED)
        if actor.role != Device.Role.CONTROLLER:
            raise PermissionDenied("Only the session controller can revoke a device.")
        target = get_object_or_404(Device, session_id=session_id, pk=device_id)
        if request.data != {}:
            raise ValidationError({"detail": "Send an empty JSON object."})
        selected = Device.objects.filter(session_id=session_id, revoked_at__isnull=True)
        if target.role == Device.Role.CAMERA:
            selected = selected.filter(pk=target.pk)
        else:
            if actor.session.races.filter(status="running").exists():
                return Response({"detail": "End the active race before closing the session."}, status=409)
            CameraSession.objects.filter(pk=session_id).update(is_active=False)
        revoked = list(selected.values_list("pk", flat=True))
        selected.update(revoked_at=timezone.now(), connection_status=Device.Connection.DISCONNECTED)

        def notify():
            send = async_to_sync(get_channel_layer().group_send)
            for identifier in revoked:
                send(device_group(session_id, identifier), {"type": "device.revoked"})
            send(session_group(session_id), {"type": "session.changed", "origin": str(actor.pk)})

        transaction.on_commit(notify, robust=True)
        return Response(status=status.HTTP_204_NO_CONTENT)
