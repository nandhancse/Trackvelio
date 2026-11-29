from django.urls import path

from .views import CameraSessionCreateView, CameraSessionDetailView, DeviceRevocationView, PairingView

urlpatterns = [
    path("pair/", PairingView.as_view(), name="controller-pair"),
    path("sessions/<uuid:session_id>/cameras/", PairingView.as_view(), name="add-camera"),
    path("sessions/<uuid:session_id>/devices/<uuid:device_id>/revoke/",
         DeviceRevocationView.as_view(), name="revoke-device"),
    path("sessions/", CameraSessionCreateView.as_view(), name="camera-session-create"),
    path("sessions/<uuid:session_id>/", CameraSessionDetailView.as_view(), name="camera-session-detail"),
]
