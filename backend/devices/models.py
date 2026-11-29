import hashlib
import secrets
import uuid

from django.conf import settings
from datetime import timedelta
from math import ceil

from django.core.validators import RegexValidator
from django.db import models, transaction
from django.utils import timezone

CODE_LIFETIME = timedelta(minutes=5)
CODE_ATTEMPTS = 32
PAIRING_LIMIT_PER_CLIENT = 10
PAIRING_LIMIT_TOTAL = 120


class CodeUnavailable(Exception):
    pass


class PairingRejected(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def credential_digest(credential):
    return hashlib.sha256(credential.encode("utf-8")).hexdigest()


class CameraSession(models.Model):
    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting for connection"
        PAIRED = "paired", "Controller paired"
        JOINED = "joined", "Camera joined another session"
        EXPIRED = "expired", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection_code = models.CharField(max_length=6, validators=[RegexValidator(r"\A[0-9]{6}\Z")])
    status = models.CharField(max_length=7, choices=Status, default=Status.WAITING)
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    code_expires_at = models.DateTimeField()
    is_active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["connection_code"],
                condition=models.Q(is_active=True, status="waiting"),
                name="devices_unique_waiting_connection_code",
            ),
        ]
        indexes = [
            models.Index(fields=["connection_code", "-created_at"], name="devices_code_history_idx"),
        ]

    @classmethod
    def issue(cls):
        credential = secrets.token_urlsafe(32)
        with transaction.atomic():
            now = timezone.now()
            cls.objects.filter(is_active=True, status=cls.Status.WAITING, code_expires_at__lte=now).update(
                is_active=False, status=cls.Status.EXPIRED,
            )
            # A consumed code stays reserved until its original deadline.
            reserved = cls.objects.filter(code_expires_at__gt=now)
            for _ in range(CODE_ATTEMPTS):
                code = f"{secrets.randbelow(1_000_000):06d}"
                if not reserved.filter(connection_code=code).exists():
                    session = cls.objects.create(
                        connection_code=code,
                        created_at=now,
                        code_expires_at=now + CODE_LIFETIME,
                    )
                    Device.objects.create(
                        session=session, origin_session=session, role=Device.Role.CAMERA,
                        name="Camera 01", credential_digest=credential_digest(credential), last_seen=now,
                    )
                    return session, credential

        raise CodeUnavailable

    def expire_if_due(self):
        if self.is_active and self.status == self.Status.WAITING and self.code_expires_at <= timezone.now():
            type(self).objects.filter(pk=self.pk, is_active=True, status=self.Status.WAITING).update(
                is_active=False, status=self.Status.EXPIRED,
            )
            self.refresh_from_db()


    @classmethod
    def available_code(cls, code, now):
        session = cls.objects.filter(connection_code=code).order_by("-created_at", "-pk").first()
        if session is None:
            raise PairingRejected("invalid_code")
        if session.status in (cls.Status.PAIRED, cls.Status.JOINED):
            raise PairingRejected("code_used")
        if session.code_expires_at <= now or session.status == cls.Status.EXPIRED:
            raise PairingRejected("code_expired")
        if not session.is_active or session.status != cls.Status.WAITING:
            raise PairingRejected("session_unavailable")
        return session


def credential_expiration():
    return timezone.now() + timedelta(days=settings.DEVICE_CREDENTIAL_DAYS)


class Device(models.Model):
    class Role(models.TextChoices):
        CAMERA = "CAMERA", "Camera"
        CONTROLLER = "CONTROLLER", "Controller"

    class Connection(models.TextChoices):
        ONLINE = "online", "Online"
        UNSTABLE = "unstable", "Connection unstable"
        DISCONNECTED = "disconnected", "Disconnected"
        RECONNECTING = "reconnecting", "Reconnecting"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(CameraSession, on_delete=models.CASCADE, related_name="devices")
    origin_session = models.OneToOneField(
        CameraSession, on_delete=models.SET_NULL, null=True, blank=True, related_name="issued_camera",
    )
    name = models.CharField(max_length=80, default="Teacher Dashboard")
    role = models.CharField(max_length=10, choices=Role, default=Role.CONTROLLER)
    credential_digest = models.CharField(max_length=64, editable=False)
    credential_expires_at = models.DateTimeField(default=credential_expiration, editable=False)
    revoked_at = models.DateTimeField(null=True, editable=False)
    paired_at = models.DateTimeField(null=True, editable=False)
    connection_status = models.CharField(max_length=12, choices=Connection, default=Connection.DISCONNECTED)
    last_seen = models.DateTimeField(null=True, editable=False)
    last_sync_at = models.DateTimeField(null=True, editable=False)
    queue_pending = models.PositiveIntegerField(null=True, editable=False)
    queue_failed = models.PositiveIntegerField(null=True, editable=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["session"], condition=models.Q(role="CONTROLLER"), name="devices_primary_controller",
            ),
        ]

    @classmethod
    def valid_credentials(cls):
        return cls.objects.filter(revoked_at__isnull=True, credential_expires_at__gt=timezone.now())

    def has_active_membership(self):
        return self.valid_credentials().filter(
            pk=self.pk, session_id=self.session_id, credential_digest=self.credential_digest,
            session__is_active=True, session__status=CameraSession.Status.PAIRED,
        ).exists()

    @classmethod
    @transaction.atomic
    def pair(cls, code):
        now = timezone.now()
        session = CameraSession.available_code(code, now)
        if not cls.objects.filter(session=session, origin_session=session, role=cls.Role.CAMERA).exists():
            raise PairingRejected("session_unavailable")

        credential = secrets.token_urlsafe(32)
        controller = cls.objects.create(
            session=session, credential_digest=credential_digest(credential), paired_at=now, last_seen=now,
        )
        cls.objects.filter(session=session, role=cls.Role.CAMERA).update(paired_at=now)
        session.status = CameraSession.Status.PAIRED
        session.save(update_fields=["status"])
        return controller, credential

    @classmethod
    @transaction.atomic
    def add_camera(cls, session_id, credential, code):
        controller = cls.valid_credentials().filter(
            session_id=session_id, session__is_active=True, session__status=CameraSession.Status.PAIRED,
            role=cls.Role.CONTROLLER, credential_digest=credential_digest(credential),
        ).first()
        if controller is None:
            raise PairingRejected("invalid_controller")

        now = timezone.now()
        source = CameraSession.available_code(code, now)
        camera = cls.objects.filter(session=source, origin_session=source, role=cls.Role.CAMERA).first()
        if camera is None or source.devices.exclude(pk=camera.pk).exists():
            raise PairingRejected("session_unavailable")

        camera_count = cls.objects.filter(session_id=session_id, role=cls.Role.CAMERA).count()
        camera.session_id = session_id
        camera.name = f"Camera {camera_count + 1:02d}"
        camera.paired_at = now
        camera.save(update_fields=["session", "name", "paired_at"])
        source.status = CameraSession.Status.JOINED
        source.is_active = False
        source.save(update_fields=["status", "is_active"])
        return camera, controller


class PairingRateBucket(models.Model):
    key = models.CharField(max_length=72, primary_key=True)
    window_start = models.DateTimeField()
    attempts = models.PositiveIntegerField()

    @classmethod
    @transaction.atomic
    def record_attempt(cls, client_address):
        now = timezone.now()
        start = now.replace(second=0, microsecond=0)
        cls.objects.filter(window_start__lt=start).delete()
        limits = {f"client:{client_address}": PAIRING_LIMIT_PER_CLIENT, "total": PAIRING_LIMIT_TOTAL}
        counts = dict(cls.objects.filter(pk__in=limits).values_list("key", "attempts"))
        if any(counts.get(key, 0) >= limit for key, limit in limits.items()):
            return ceil((start + timedelta(minutes=1) - now).total_seconds())

        for key in limits:
            cls.objects.update_or_create(pk=key, defaults={
                "window_start": start, "attempts": counts.get(key, 0) + 1,
            })
        return None
