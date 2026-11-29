from django.urls import path

from .views import CrossingsView, SnapshotView, StandingsView

race = "sessions/<uuid:session_id>/races/<uuid:race_id>/"
urlpatterns = [
    path(race + "crossings/", CrossingsView.as_view(), name="crossings"),
    path(race + "crossings/<uuid:event_id>/snapshot/", SnapshotView.as_view(), name="crossing-snapshot"),
    path(race + "standings/", StandingsView.as_view(), name="race-standings"),
]
