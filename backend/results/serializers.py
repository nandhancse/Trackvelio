from decimal import Decimal

from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers

from .models import CrossingEvent


class SubmitCrossingSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    device_id = serializers.UUIDField(required=False)
    runner_tracking_id = serializers.RegexField(r"\A[A-Za-z0-9_-]+\Z", max_length=64)
    chest_number = serializers.RegexField(r"\A[0-9]{1,8}\Z", max_length=8, allow_null=True, default=None)
    crossed_at = serializers.DateTimeField(input_formats=["iso-8601"])
    snapshot_expected = serializers.BooleanField(default=False)
    confidence = serializers.DecimalField(max_digits=5, decimal_places=4, min_value=Decimal(0),
                                          max_value=Decimal(1), allow_null=True, default=None)
    source = serializers.ChoiceField(choices=CrossingEvent.Source.choices)
    review_required = serializers.BooleanField(default=False)
    crossing_kind = serializers.ChoiceField(choices=CrossingEvent.Kind.choices, default=CrossingEvent.Kind.UNCLASSIFIED)
    checkpoint = serializers.RegexField(r"\A[a-z0-9_-]+\Z", max_length=32, default="finish")
    passage_id = serializers.UUIDField(default=None, allow_null=True)
    clock_uncertainty_ms = serializers.IntegerField(min_value=0, max_value=60_000, default=None, allow_null=True)
    captured_offline = serializers.BooleanField(default=False)

    def validate_crossed_at(self, value):
        original = self.initial_data["crossed_at"]
        parsed = parse_datetime(original) if isinstance(original, str) else None
        if parsed is None or timezone.is_naive(parsed):
            raise serializers.ValidationError("Include a UTC offset in the crossing timestamp.")
        return value

    def validate_chest_number(self, value):
        if value is not None and not isinstance(self.initial_data.get("chest_number"), str):
            raise serializers.ValidationError("Send the chest number as text to preserve leading zeros.")
        return value

    def validate(self, data):
        data["review_required"] = data["review_required"] or data["chest_number"] is None
        return data


class CrossingSerializer(serializers.ModelSerializer):
    race_id = serializers.UUIDField()
    camera_id = serializers.UUIDField()
    camera_name = serializers.CharField(source="camera.name")
    snapshot_available = serializers.SerializerMethodField()

    def get_snapshot_available(self, crossing):
        return bool(crossing.snapshot)

    class Meta:
        model = CrossingEvent
        fields = (
            "id", "race_id", "camera_id", "camera_name", "runner_tracking_id", "chest_number", "crossed_at",
            "received_at", "estimated_elapsed_ms", "snapshot_available", "snapshot_expected", "confidence",
            "source", "review_required", "crossing_kind", "checkpoint", "passage_id", "clock_uncertainty_ms",
            "captured_offline", "timing_review",
        )


class CorrectResultSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["identify", "apply_delayed"])
    reason = serializers.CharField(max_length=300)
    participant_id = serializers.UUIDField(required=False)
    chest_number = serializers.RegexField(r"\A[0-9]{1,8}\Z", max_length=8, required=False, allow_null=True)

    def validate(self, data):
        if data["action"] == "identify":
            if "participant_id" not in data or "chest_number" not in data:
                raise serializers.ValidationError("Provide a participant and chest number or null.")
            if data["chest_number"] is not None and not isinstance(self.initial_data["chest_number"], str):
                raise serializers.ValidationError("Send the chest number as text to preserve leading zeros.")
        elif "participant_id" in data or "chest_number" in data:
            raise serializers.ValidationError("Applying delayed evidence applies to the whole race.")
        return data
