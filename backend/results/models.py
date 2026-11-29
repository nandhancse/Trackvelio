from uuid import uuid4

from django.db import models


class CrossingEvent(models.Model):
    class Source(models.TextChoices):
        SIMULATED = "SIMULATED", "Simulated"
        CAMERA_AI = "CAMERA_AI", "Camera AI"
        RFID = "RFID", "RFID"
        HYBRID = "HYBRID", "Hybrid"

    class Kind(models.TextChoices):
        UNCLASSIFIED = "unclassified", "Unclassified"
        FINISH_PLANE = "finish_plane", "Finish plane"
        DEPARTURE = "departure", "Departure"
        ZONE = "zone", "Detection zone"

    id = models.UUIDField(primary_key=True, editable=False)
    race = models.ForeignKey("races.Race", on_delete=models.CASCADE, related_name="crossings")
    camera = models.ForeignKey("devices.Device", on_delete=models.CASCADE, related_name="crossings")
    runner_tracking_id = models.CharField(max_length=64)
    chest_number = models.CharField(max_length=8, null=True)
    crossed_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    estimated_elapsed_ms = models.PositiveBigIntegerField(null=True)
    snapshot = models.ImageField(upload_to="crossings/", blank=True)
    snapshot_sha256 = models.CharField(max_length=64, blank=True, editable=False)
    snapshot_expected = models.BooleanField(default=False)
    confidence = models.DecimalField(max_digits=5, decimal_places=4, null=True)
    source = models.CharField(max_length=9, choices=Source.choices)
    review_required = models.BooleanField(default=False)
    crossing_kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.UNCLASSIFIED)
    checkpoint = models.CharField(max_length=32, default="finish")
    passage_id = models.UUIDField(null=True)
    clock_uncertainty_ms = models.PositiveIntegerField(null=True)
    captured_offline = models.BooleanField(default=False)
    timing_review = models.CharField(max_length=150, blank=True)

    class Meta:
        indexes = [models.Index(fields=["race", "crossed_at", "id"])]


class RaceParticipant(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    race = models.ForeignKey("races.Race", on_delete=models.CASCADE, related_name="runner_participants")
    camera = models.ForeignKey("devices.Device", on_delete=models.CASCADE)
    tracking_id = models.CharField(max_length=64)
    chest_number = models.CharField(max_length=8, null=True)
    rfid_identifier = models.CharField(max_length=128, null=True)
    identity_override = models.BooleanField(default=False)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["race", "camera", "tracking_id"], name="unique_race_runner_track")]


class ConfirmedCrossing(models.Model):
    observation = models.OneToOneField(CrossingEvent, on_delete=models.CASCADE, primary_key=True)
    participant = models.ForeignKey(RaceParticipant, on_delete=models.CASCADE, related_name="confirmed_crossings")
    sequence = models.PositiveIntegerField()
    split_ms = models.PositiveBigIntegerField()
    corroboration = models.ManyToManyField(CrossingEvent, related_name="corroborates")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["participant", "sequence"], name="unique_participant_crossing_sequence")]


class RaceResult(models.Model):
    class Status(models.TextChoices):
        PROVISIONAL = "provisional", "Provisional"
        CONFIRMED = "confirmed", "Confirmed"
        REVIEW = "review_required", "Review required"
        UNFINISHED = "unfinished", "Unfinished"

    participant = models.OneToOneField(RaceParticipant, on_delete=models.CASCADE, primary_key=True, related_name="result")
    finish = models.ForeignKey(CrossingEvent, on_delete=models.SET_NULL, null=True)
    place = models.PositiveIntegerField(null=True)
    status = models.CharField(max_length=15, choices=Status.choices)
    issues = models.JSONField(default=list)


class ResultCorrection(models.Model):
    id = models.BigAutoField(primary_key=True)
    race = models.ForeignKey("races.Race", on_delete=models.CASCADE, related_name="result_corrections")
    teacher = models.ForeignKey("devices.Device", on_delete=models.SET_NULL, null=True)
    participant = models.ForeignKey(RaceParticipant, on_delete=models.SET_NULL, null=True)
    action = models.CharField(max_length=20)
    reason = models.CharField(max_length=300)
    recorded_at = models.DateTimeField(auto_now_add=True)
    before = models.JSONField()
    after = models.JSONField()
