from uuid import uuid4

from django.db import models


class Race(models.Model):
    class Type(models.TextChoices):
        SINGLE = "single", "Single finish"
        LAPS = "laps", "Lap race"

    class Status(models.TextChoices):
        CONFIGURED = "configured", "Configured"
        RUNNING = "running", "Running"
        ENDED = "ended", "Ended"

    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    session = models.ForeignKey("devices.CameraSession", on_delete=models.CASCADE, related_name="races")
    race_type = models.CharField(max_length=6, choices=Type.choices)
    distance_m = models.PositiveIntegerField()
    track_length_m = models.PositiveIntegerField(null=True)
    crossings_required = models.PositiveIntegerField(null=True)
    first_crossing_m = models.PositiveIntegerField(null=True)
    min_lap_interval_ms = models.PositiveIntegerField(default=2000)
    primary_camera = models.ForeignKey("devices.Device", null=True, on_delete=models.SET_NULL,
                                       related_name="primary_races")
    results_cutoff_at = models.DateTimeField(null=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.CONFIGURED)
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True)
    ended_at = models.DateTimeField(null=True)
    start_command_id = models.UUIDField(null=True, unique=True, editable=False)
    end_command_id = models.UUIDField(null=True, unique=True, editable=False)
    start_deadline_at = models.DateTimeField(null=True)
    end_deadline_at = models.DateTimeField(null=True)
    cameras = models.ManyToManyField("devices.Device", through="RaceCamera", related_name="races")

    class Meta:
        constraints = [models.UniqueConstraint(
            fields=["session"], condition=models.Q(status__in=["configured", "running"]),
            name="one_active_race_per_session",
        )]


class RaceCamera(models.Model):
    id = models.BigAutoField(primary_key=True)
    race = models.ForeignKey(Race, on_delete=models.CASCADE, related_name="participants")
    device = models.ForeignKey("devices.Device", on_delete=models.CASCADE)
    started_ack_at = models.DateTimeField(null=True)
    ended_ack_at = models.DateTimeField(null=True)
    start_recovered_at = models.DateTimeField(null=True)
    end_recovered_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["race", "device"], name="unique_race_camera")]


class MonitoringGap(models.Model):
    id = models.BigAutoField(primary_key=True)
    camera = models.ForeignKey(RaceCamera, on_delete=models.CASCADE, related_name="monitoring_gaps")
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["started_at", "pk"]
        constraints = [models.UniqueConstraint(
            fields=["camera"], condition=models.Q(ended_at__isnull=True), name="one_open_monitoring_gap",
        )]
