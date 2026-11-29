from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from devices.models import Device
from devices.realtime import device_group, online_device_ids, publish, session_group
from devices.views import bearer_credential, credential_required

from .models import Race
from .serializers import ConfigureRaceSerializer
from .services import (RaceConflict, command_data, configure_race, issue_command, race_data, race_state,
                       races_for, session_device)


@method_decorator(never_cache, name="dispatch")
class RaceView(APIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        token = bearer_credential(request)
        self.device = session_device(kwargs["session_id"], token) if token else None
        if self.device is None and token:
            raise NotFound()
        if self.device is not None and request.method == "POST" and self.device.role != Device.Role.CONTROLLER:
            raise PermissionDenied("Only this session’s teacher controller can change a race.")

    def handle_exception(self, error):
        if isinstance(error, RaceConflict):
            return Response({"detail": str(error)}, status=409)
        if isinstance(error, Race.DoesNotExist):
            error = NotFound()
        return super().handle_exception(error)

    def result(self, session_id, race, kind=None):
        state = race_state(session_id)
        if kind:
            publish(session_group(session_id), kind, self.device, state=state)
        return {"race": race_data(races_for(session_id).get(pk=race.pk)), "state": state}


class ConfigureRaceView(RaceView):
    def post(self, request, session_id):
        if self.device is None:
            return credential_required()
        serializer = ConfigureRaceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        race, created = configure_race(session_id, serializer.validated_data, self.device)
        return Response(self.result(session_id, race, "race.configured" if created else None),
                        status=201 if created else 200)


class CurrentRaceView(RaceView):
    def get(self, request, session_id):
        if self.device is None:
            return credential_required()
        return Response(race_state(session_id))


class RaceHistoryView(RaceView):
    def get(self, request, session_id):
        if self.device is None:
            return credential_required()
        races = races_for(session_id).filter(status=Race.Status.ENDED).order_by("-ended_at", "-id")
        return Response([race_data(race) for race in races])


class RaceCommandView(RaceView):
    def post(self, request, session_id, race_id, command):
        if self.device is None:
            return credential_required()
        race, issued = issue_command(session_id, race_id, command, online_device_ids, self.device)
        if issued:
            for device_id in race.participants.values_list("device_id", flat=True):
                publish(device_group(session_id, device_id), f"race.{command}", self.device,
                        **command_data(race, command))
        return Response(self.result(session_id, race, "race.updated" if issued else None))
