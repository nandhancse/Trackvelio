from functools import partial
from pathlib import PurePosixPath

from django.db import transaction
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from rest_framework.exceptions import NotAuthenticated, NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from devices.models import Device
from devices.realtime import publish, role_group
from devices.views import bearer_credential
from races.models import Race
from races.services import session_device

from .serializers import CorrectResultSerializer, CrossingSerializer, SubmitCrossingSerializer
from .models import RaceResult
from .scoring import correct_score, scored_evidence
from .services import IMAGE_CONTENT_TYPES, MAX_IMAGE_BYTES, store_snapshot, submit_crossing


def publish_observation(kind, device, data):
    notify = partial(
        publish, role_group(device.session_id, Device.Role.CONTROLLER), kind, device,
        race_id=data["race_id"], event_id=data["id"], camera_id=data["camera_id"],
        chest_number=data["chest_number"], crossed_at=data["crossed_at"],
        snapshot_available=data["snapshot_available"], crossing=data,
    )
    transaction.on_commit(notify, robust=True)


@method_decorator(never_cache, name="dispatch")
class AuthorizedResultsView(APIView):
    def get_authenticate_header(self, request):
        return "Bearer"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        token = bearer_credential(request)
        if token is None:
            raise NotAuthenticated("Send the device credential as a Bearer token.")
        self.device = session_device(kwargs["session_id"], token)
        if self.device is None:
            raise NotFound()
        self.race = get_object_or_404(Race, pk=kwargs["race_id"], session_id=self.device.session_id)
        if self.device.role == Device.Role.CAMERA:
            if not self.race.participants.filter(device=self.device).exists():
                raise NotFound()

    def require_camera(self):
        if self.device.role != Device.Role.CAMERA:
            raise PermissionDenied("Only a participating camera can submit observations or photographs.")

    def require_teacher(self):
        if self.device.role != Device.Role.CONTROLLER:
            raise PermissionDenied("Only the teacher can read or correct race standings.")

    def visible_crossings(self):
        crossings = self.race.crossings.select_related("camera")
        if self.device.role == Device.Role.CAMERA:
            return crossings.filter(camera=self.device)
        return crossings


class CrossingsView(AuthorizedResultsView):
    def get(self, request, **kwargs):
        crossings = self.visible_crossings().order_by("crossed_at", "id")
        return Response(CrossingSerializer(crossings, many=True).data)

    def post(self, request, **kwargs):
        self.require_camera()
        serializer = SubmitCrossingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        crossing, created = submit_crossing(self.race.pk, self.device, serializer.validated_data)
        data = CrossingSerializer(crossing).data
        if created:
            publish_observation("crossing.created", self.device, data)
        return Response(data, status=201 if created else 200)


class SnapshotView(AuthorizedResultsView):
    parser_classes = [MultiPartParser]

    def post(self, request, event_id, **kwargs):
        self.require_camera()
        crossing = get_object_or_404(self.visible_crossings(), pk=event_id)
        length = str(request.META.get("CONTENT_LENGTH") or "")
        if length.isdecimal() and int(length) > MAX_IMAGE_BYTES + 128 * 1024:
            return Response({"detail": "The snapshot request is too large."}, status=413)
        uploads = request.FILES.getlist("snapshot")
        if len(uploads) != 1:
            raise ValidationError({"snapshot": "Send one photo in the multipart snapshot field."})

        crossing, created = store_snapshot(crossing, uploads[0], self.device)
        data = CrossingSerializer(crossing).data
        if created:
            publish_observation("snapshot.available", self.device, data)
            publish_observation("crossing.updated", self.device, data)
        return Response(data, status=201 if created else 200)

    def get(self, request, event_id, **kwargs):
        crossing = get_object_or_404(self.visible_crossings(), pk=event_id)
        if not crossing.snapshot:
            raise Http404()

        extension = PurePosixPath(crossing.snapshot.name).suffix.lstrip(".")
        try:
            image = crossing.snapshot.open("rb")
        except FileNotFoundError as error:
            raise Http404() from error
        return FileResponse(image, content_type=IMAGE_CONTENT_TYPES[extension],
                            filename=f"crossing-{crossing.pk}.{extension}")


@transaction.atomic
def read_standings(race_id):
    race = Race.objects.select_related("primary_camera").get(pk=race_id)
    results = RaceResult.objects.filter(participant__race=race).select_related(
        "participant", "finish__camera",
    ).prefetch_related("participant__confirmed_crossings__corroboration__camera")
    rows = []
    for result in results:
        participant = result.participant
        passages = sorted(participant.confirmed_crossings.all(), key=lambda item: item.sequence)
        finish_photo = result.finish
        if finish_photo is not None and not finish_photo.snapshot:
            finish_photo = next((item for item in passages[-1].corroboration.all() if item.snapshot), finish_photo)
        rows.append({
            "participant_id": str(participant.pk), "tracking_id": participant.tracking_id,
            "chest_number": participant.chest_number, "place": result.place,
            "status": result.status, "issues": result.issues,
            "finish": CrossingSerializer(result.finish).data if result.finish else None,
            "finish_photo": CrossingSerializer(finish_photo).data if finish_photo else None,
            "passages": [
                {"sequence": passage.sequence, "split_ms": passage.split_ms, "event_id": str(passage.observation_id),
                 "corroboration_ids": [str(item.pk) for item in passage.corroboration.all()]}
                for passage in passages
            ],
        })
    rows.sort(key=lambda row: (row["place"] is None, row["place"] or 0, row["finish"] is None,
                               row["finish"]["estimated_elapsed_ms"] or 0 if row["finish"] else 0, row["tracking_id"]))
    uncertain = scored_evidence(race).exclude(camera_id=race.primary_camera_id).exclude(
        crossing_kind="departure",
    ).filter(corroborates__isnull=True)
    cutoff = race.results_cutoff_at or race.ended_at
    delayed_count = race.crossings.filter(received_at__gt=cutoff, timing_review="").count() if cutoff else 0
    return {
        "race_id": str(race.pk), "ended": race.status == Race.Status.ENDED,
        "primary_camera_name": race.primary_camera.name if race.primary_camera else None,
        "required_crossings": race.crossings_required if race.race_type == Race.Type.LAPS else 1,
        "results": rows, "delayed_count": delayed_count,
        "timing_review_count": race.crossings.exclude(timing_review="").count(),
        "uncorroborated_observations": [str(event_id) for event_id in uncertain.values_list("pk", flat=True)],
    }


class StandingsView(AuthorizedResultsView):
    def get(self, request, **kwargs):
        self.require_teacher()
        return Response(read_standings(self.race.pk))

    def post(self, request, **kwargs):
        self.require_teacher()
        serializer = CorrectResultSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        correct_score(self.race.pk, self.device, serializer.validated_data)
        return Response(read_standings(self.race.pk))
