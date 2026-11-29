from django.urls import include, path

from devices.views import health

urlpatterns = [
    path("api/health/", health, name="health"),
    path("api/devices/", include("devices.urls")),
    path("api/races/", include("races.urls")),
    path("api/results/", include("results.urls")),
]
