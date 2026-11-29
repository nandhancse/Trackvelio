from uuid import UUID

from django.db import transaction
from django.utils import timezone

from devices.models import Device

from .models import MonitoringGap, Race, RaceCamera


def open_gap(camera, since):
    started_at = max(camera.race.started_at, since or camera.race.started_at)
    gap, created = MonitoringGap.objects.get_or_create(camera=camera, ended_at=None,
                                                        defaults={"started_at": started_at})
    if not created and gap.started_at > started_at:
        gap.started_at = started_at
        gap.save(update_fields=["started_at"])
        return True
    return created


def mark_device_loss(device):
    camera = RaceCamera.objects.select_related("race").filter(
        device=device, race__session_id=device.session_id, race__status=Race.Status.RUNNING,
    ).first()
    return open_gap(camera, device.last_seen) if camera else False


@transaction.atomic
def mark_missed_start(device):
    now = timezone.now()
    camera = RaceCamera.objects.select_related("race").filter(
        device=device, race__session_id=device.session_id, race__status=Race.Status.RUNNING,
        race__start_deadline_at__lte=now, started_ack_at__isnull=True, start_recovered_at__isnull=True,
    ).first()
    return open_gap(camera, camera.race.started_at) if camera else False


def close_gaps(cameras, at):
    gaps = MonitoringGap.objects.filter(camera__in=cameras, ended_at__isnull=True)
    return gaps.update(ended_at=at)


@transaction.atomic
def recover_command(device, race_id, command_id):
    if device.role != Device.Role.CAMERA or not device.has_active_membership():
        return False
    try:
        race_id, command_id = UUID(str(race_id)), UUID(str(command_id))
    except ValueError:
        return False
    camera = RaceCamera.objects.select_related("race").filter(
        device=device, race_id=race_id, race__session_id=device.session_id,
    ).first()
    if camera is None:
        return False
    race = camera.race
    now = timezone.now()
    if race.status == Race.Status.RUNNING and race.start_command_id == command_id:
        if camera.started_ack_at is None and camera.start_recovered_at is None:
            if race.start_deadline_at > now:
                return False
            open_gap(camera, race.started_at)
        closed = close_gaps([camera], now)
        if not closed:
            return False
        field = "start_recovered_at"
    elif (race.status == Race.Status.ENDED and race.end_command_id == command_id
          and race.end_deadline_at <= now and camera.ended_ack_at is None and camera.end_recovered_at is None):
        field = "end_recovered_at"
    else:
        return False
    setattr(camera, field, now)
    camera.save(update_fields=[field])
    return True
