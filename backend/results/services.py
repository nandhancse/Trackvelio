from datetime import timedelta
from hashlib import sha256
from io import BytesIO

from django.core.files.base import ContentFile
from django.db import transaction
from django.http import Http404
from django.utils import timezone
from PIL import Image, UnidentifiedImageError
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from devices.models import Device
from races.models import Race

from .models import CrossingEvent
from .scoring import notify_score, rebuild_score

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_IMAGE_EDGE = 4096
MAX_IMAGE_PIXELS = 12_000_000
IMAGE_EXTENSIONS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}
IMAGE_CONTENT_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


class CrossingConflict(APIException):
    status_code = 409


def record_sync(camera_id):
    Device.objects.filter(pk=camera_id).update(last_sync_at=timezone.now())


@transaction.atomic
def submit_crossing(race_id, camera, data):
    if camera.role != Device.Role.CAMERA or not camera.has_active_membership():
        raise Http404()
    if data.get("device_id", camera.pk) != camera.pk:
        raise PermissionDenied("The event device must match the authenticated camera.")
    data = {field: value for field, value in data.items() if field != "device_id"}
    existing = CrossingEvent.objects.filter(pk=data["id"]).first()
    if existing:
        if existing.race_id == race_id and existing.camera_id == camera.pk and all(
            getattr(existing, field) == value for field, value in data.items()
        ):
            record_sync(camera.pk)
            return existing, False
        raise CrossingConflict("That event ID is already in use. Reuse it only to retry the same observation.")

    race = Race.objects.filter(pk=race_id, session_id=camera.session_id, participants__device=camera).first()
    if race is None:
        raise Http404()
    if race.status not in (Race.Status.RUNNING, Race.Status.ENDED):
        raise CrossingConflict("A race must have started before cameras can submit crossings.")

    crossing_time = data["crossed_at"]
    timing_review = ""
    if not race.started_at <= crossing_time <= (race.ended_at or timezone.now()):
        if not data.get("captured_offline"):
            raise ValidationError({"crossed_at": "The original crossing time must fall within the race."})
        timing_review = "Offline capture time falls outside the race window. Evidence only."
    elif data.get("captured_offline"):
        uncertainty = data.get("clock_uncertainty_ms")
        if uncertainty is None:
            timing_review = "Offline capture has no clock uncertainty estimate. Evidence only."
        else:
            margin = timedelta(milliseconds=uncertainty)
            if crossing_time - race.started_at < margin or (race.ended_at and race.ended_at - crossing_time < margin):
                timing_review = "Offline capture timing overlaps a race boundary. Evidence only."

    elapsed_ms = None if timing_review else (crossing_time - race.started_at) // timedelta(milliseconds=1)
    crossing = CrossingEvent.objects.create(
        race=race, camera=camera, estimated_elapsed_ms=elapsed_ms, timing_review=timing_review, **data,
    )
    record_sync(camera.pk)
    if race.status == Race.Status.RUNNING:
        rebuild_score(race, camera)
    else:
        notify_score(race, camera)
    return crossing, True


def read_image(upload):
    if upload.size < 1 or upload.size > MAX_IMAGE_BYTES:
        raise ValidationError({"snapshot": "Upload a photo no larger than 5 MiB."})
    content = upload.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise ValidationError({"snapshot": "Upload a photo no larger than 5 MiB."})
    try:
        with Image.open(BytesIO(content), formats=list(IMAGE_EXTENSIONS)) as image:
            extension = IMAGE_EXTENSIONS[image.format]
            width, height = image.size
            if not (0 < width <= MAX_IMAGE_EDGE and 0 < height <= MAX_IMAGE_EDGE and width * height <= MAX_IMAGE_PIXELS):
                raise ValidationError({"snapshot": "Use dimensions up to 4096 px per side and 12 million pixels."})
            if getattr(image, "n_frames", 1) != 1:
                raise ValidationError({"snapshot": "Upload a single photo."})
            image.verify()
        with Image.open(BytesIO(content), formats=list(IMAGE_EXTENSIONS)) as image:
            image.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError, ValueError) as error:
        raise ValidationError({"snapshot": "Upload a valid JPEG, PNG, or WebP photograph."}) from error
    return content, extension


def store_snapshot(event, upload, camera):
    content, extension = read_image(upload)
    digest = sha256(content).hexdigest()
    storage = event.snapshot.storage
    name = None
    try:
        with transaction.atomic():
            if camera.pk != event.camera_id or not camera.has_active_membership():
                raise Http404()
            event.refresh_from_db(fields=["snapshot", "snapshot_sha256"])
            if event.snapshot:
                if event.snapshot_sha256 != digest:
                    raise CrossingConflict("This crossing already has an original photograph.")
                record_sync(event.camera_id)
                return event, False

            name = storage.save(f"crossings/{event.pk.hex}.{extension}", ContentFile(content))
            event.snapshot.name = name
            event.snapshot_sha256 = digest
            event.save(update_fields=["snapshot", "snapshot_sha256"])
            record_sync(event.camera_id)
    except Exception:
        if name is not None:
            storage.delete(name)
        raise
    return event, True
