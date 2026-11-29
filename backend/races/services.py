from datetime import timedelta
from uuid import UUID, uuid4

from django.db import models, transaction
from django.utils import timezone

from devices.models import CameraSession, Device, credential_digest

from .models import Race, RaceCamera
from .recovery import close_gaps, open_gap
from .serializers import RaceSerializer

ACK_WINDOW = timedelta(seconds=15)
ACK_FIELDS = {"start": "started_ack_at", "end": "ended_ack_at"}
ACTIVE = (Race.Status.CONFIGURED, Race.Status.RUNNING)


class RaceConflict(Exception):
    pass


def session_device(session_id, token):
    return Device.valid_credentials().filter(
        session_id=session_id, credential_digest=credential_digest(token),
        session__is_active=True, session__status=CameraSession.Status.PAIRED,
    ).first()


def races_for(session_id):
    return Race.objects.filter(session_id=session_id).prefetch_related(models.Prefetch(
        "participants", queryset=RaceCamera.objects.select_related("device").prefetch_related(
            "monitoring_gaps",
        ).order_by("device__name", "device_id"),
    ))


def race_data(race, now=None):
    return RaceSerializer(race, context={"now": now or timezone.now()}).data if race else None


@transaction.atomic
def race_state(session_id):
    races = races_for(session_id)
    current = races.filter(status__in=ACTIVE).first()
    latest = races.filter(status=Race.Status.ENDED).order_by("-ended_at", "-id").first()
    now = timezone.now()
    return {"current_race": race_data(current, now), "latest_ended_race": race_data(latest, now),
            "server_time": now.isoformat(timespec="microseconds")}


@transaction.atomic
def configure_race(session_id, config, actor=None):
    if actor is not None and (actor.role != Device.Role.CONTROLLER or actor.session_id != session_id
                              or not actor.has_active_membership()):
        raise Race.DoesNotExist()
    existing = Race.objects.filter(session_id=session_id, status__in=ACTIVE).first()
    if existing:
        if all(getattr(existing, field) == value for field, value in config.items()):
            return existing, False
        raise RaceConflict("This session already has a configured or running race.")

    camera_ids = list(Device.valid_credentials().filter(session_id=session_id, role=Device.Role.CAMERA)
                      .order_by("paired_at", "name", "id").values_list("pk", flat=True))
    if not camera_ids:
        raise RaceConflict("Pair at least one camera before configuring a race.")
    race = Race.objects.create(session_id=session_id, primary_camera_id=camera_ids[0], **config)
    RaceCamera.objects.bulk_create([RaceCamera(race=race, device_id=device_id) for device_id in camera_ids])
    return race, True


@transaction.atomic
def issue_command(session_id, race_id, kind, online_ids, actor=None):
    if actor is not None and (actor.role != Device.Role.CONTROLLER or actor.session_id != session_id
                              or not actor.has_active_membership()):
        raise Race.DoesNotExist()
    race = Race.objects.get(session_id=session_id, pk=race_id)
    command_field = f"{kind}_command_id"
    if getattr(race, command_field) is not None:
        return race, False

    if kind == "start":
        if race.status != Race.Status.CONFIGURED:
            raise RaceConflict("Only a configured race can start.")
        online = set(Device.valid_credentials().filter(pk__in=online_ids()).values_list("pk", flat=True))
        if not race.participants.filter(device_id__in=online).exists():
            raise RaceConflict("Connect at least one participating camera before starting the race.")
        race.status = Race.Status.RUNNING
        time_field = "started_at"
    else:
        if race.status != Race.Status.RUNNING:
            raise RaceConflict("Only a running race can end.")
        race.status = Race.Status.ENDED
        time_field = "ended_at"

    now = timezone.now()
    deadline_field = f"{kind}_deadline_at"
    setattr(race, time_field, now)
    setattr(race, command_field, uuid4())
    setattr(race, deadline_field, now + ACK_WINDOW)
    race.save(update_fields=["status", time_field, command_field, deadline_field])
    if kind == "start":
        for camera in race.participants.exclude(device_id__in=online):
            open_gap(camera, now)
    else:
        from results.scoring import rebuild_score

        for camera in race.participants.filter(started_ack_at__isnull=True, start_recovered_at__isnull=True):
            open_gap(camera, race.started_at)
        close_gaps(race.participants.all(), now)
        race.results_cutoff_at = now
        race.save(update_fields=["results_cutoff_at"])
        rebuild_score(race, actor)
    return race, True


def command_data(race, kind):
    occurred_at = race.started_at if kind == "start" else race.ended_at
    return {
        "race_id": str(race.pk), "command_id": str(getattr(race, f"{kind}_command_id")),
        "issued_at": occurred_at.isoformat(), "deadline_at": getattr(race, f"{kind}_deadline_at").isoformat(),
    }


def outstanding_command(device):
    if device.role != Device.Role.CAMERA:
        return None
    participant = RaceCamera.objects.select_related("race").filter(
        device=device, race__session_id=device.session_id, race__status__in=[Race.Status.RUNNING, Race.Status.ENDED],
    ).order_by("-race__started_at").first()
    if participant is None:
        return None
    race = participant.race
    kind = "start" if race.status == Race.Status.RUNNING else "end"
    if getattr(participant, ACK_FIELDS[kind]) is None and timezone.now() < getattr(race, f"{kind}_deadline_at"):
        controller_id = Device.objects.values_list("pk", flat=True).get(
            session_id=device.session_id, role=Device.Role.CONTROLLER,
        )
        return controller_id, kind, command_data(race, kind)
    return None


@transaction.atomic
def acknowledge(device, kind, race_id, command_id):
    if device.role != Device.Role.CAMERA or not device.has_active_membership():
        raise RaceConflict("This camera cannot acknowledge race commands.")
    try:
        race_id, command_id = UUID(str(race_id)), UUID(str(command_id))
    except ValueError as error:
        raise RaceConflict("Send a valid race ID and command ID.") from error
    participant = RaceCamera.objects.select_related("race").filter(
        device=device, race_id=race_id, race__session_id=device.session_id,
    ).first()
    if participant is None or getattr(participant.race, f"{kind}_command_id") != command_id:
        raise RaceConflict("This camera has no matching race command.")
    field = ACK_FIELDS[kind]
    if getattr(participant, field) is not None:
        return None
    now = timezone.now()
    if now >= getattr(participant.race, f"{kind}_deadline_at"):
        raise RaceConflict("The race command acknowledgment deadline has passed.")
    if kind == "start" and participant.race.status != Race.Status.RUNNING:
        raise RaceConflict("The start command is no longer active.")
    setattr(participant, field, now)
    participant.save(update_fields=[field])
    if kind == "start":
        close_gaps([participant], now)
    return {"race_id": str(race_id), "command_id": str(command_id), "acknowledged_at": now.isoformat()}
