from rest_framework import serializers

from .models import Race


class ConfigureRaceSerializer(serializers.Serializer):
    race_type = serializers.ChoiceField(choices=Race.Type.choices)
    distance_m = serializers.IntegerField(min_value=1, max_value=2_147_483_647)
    track_length_m = serializers.IntegerField(min_value=1, max_value=2_147_483_647, default=None, allow_null=True)
    crossings_required = serializers.IntegerField(min_value=1, max_value=2_147_483_647, default=None, allow_null=True)
    first_crossing_m = serializers.IntegerField(min_value=1, max_value=2_147_483_647, default=None, allow_null=True)
    min_lap_interval_ms = serializers.IntegerField(min_value=0, max_value=600_000, default=2000)

    def validate(self, data):
        length, crossings, first = (data[key] for key in ("track_length_m", "crossings_required", "first_crossing_m"))
        if data["race_type"] == Race.Type.SINGLE:
            if any(value is not None for value in (length, crossings, first)):
                raise serializers.ValidationError("Lap settings only apply to lap races.")
            return data
        if length is None or crossings is None:
            raise serializers.ValidationError("Enter the track length and required finish-line crossings.")
        if first is not None and (first > length or first + (crossings - 1) * length != data["distance_m"]):
            raise serializers.ValidationError({
                "first_crossing_m": "Enter a first crossing within one lap that matches the distance and crossing count.",
            })
        return data


class RaceCameraSerializer(serializers.Serializer):
    device_id = serializers.UUIDField()
    name = serializers.CharField(source="device.name")
    started_ack_at = serializers.DateTimeField()
    ended_ack_at = serializers.DateTimeField()
    start_recovered_at = serializers.DateTimeField()
    end_recovered_at = serializers.DateTimeField()
    monitoring_gaps = serializers.SerializerMethodField()
    start_status = serializers.SerializerMethodField()
    end_status = serializers.SerializerMethodField()

    def get_monitoring_gaps(self, participant):
        return [{"started_at": gap.started_at.isoformat(),
                 "ended_at": gap.ended_at.isoformat() if gap.ended_at else None}
                for gap in participant.monitoring_gaps.all()]

    def get_start_status(self, participant):
        return self.ack_status(participant.started_ack_at, participant.race.start_deadline_at,
                               superseded=participant.race.ended_at is not None and
                               participant.race.ended_at < participant.race.start_deadline_at)

    def get_end_status(self, participant):
        return self.ack_status(participant.ended_ack_at, participant.race.end_deadline_at)

    def ack_status(self, acknowledged_at, deadline, superseded=False):
        if acknowledged_at is not None:
            return "acknowledged"
        if deadline is None:
            return "not_requested"
        if superseded:
            return "superseded"
        if self.context["now"] >= deadline:
            return "timed_out"
        return "pending"


class RaceSerializer(serializers.ModelSerializer):
    session_id = serializers.UUIDField()
    primary_camera_id = serializers.UUIDField()
    participants = RaceCameraSerializer(many=True)

    class Meta:
        model = Race
        fields = (
            "id", "session_id", "race_type", "distance_m", "track_length_m", "crossings_required", "first_crossing_m",
            "status", "created_at", "started_at", "ended_at", "start_command_id", "start_deadline_at",
            "end_command_id", "end_deadline_at", "participants", "primary_camera_id", "min_lap_interval_ms",
        )
