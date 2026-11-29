from django.urls import path

from .views import ConfigureRaceView, CurrentRaceView, RaceCommandView, RaceHistoryView

session = "sessions/<uuid:session_id>/"
urlpatterns = [
    path(session, ConfigureRaceView.as_view(), name="configure-race"),
    path(session + "current/", CurrentRaceView.as_view(), name="current-race"),
    path(session + "history/", RaceHistoryView.as_view(), name="race-history"),
    path(session + "<uuid:race_id>/start/", RaceCommandView.as_view(), {"command": "start"}, name="start-race"),
    path(session + "<uuid:race_id>/end/", RaceCommandView.as_view(), {"command": "end"}, name="end-race"),
]
