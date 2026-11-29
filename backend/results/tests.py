from datetime import timedelta
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from devices.models import CameraSession, Device
from races.models import Race
from races.services import configure_race, issue_command

from .models import CrossingEvent
from .services import MAX_IMAGE_BYTES


def picture(size=(24, 18), color="gray", format="PNG"):
    buffer = BytesIO()
    Image.new("RGB", size, color).save(buffer, format=format)
    return buffer.getvalue()


class CrossingTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.media = Path(directory.name)
        settings = override_settings(MEDIA_ROOT=self.media)
        settings.enable()
        self.addCleanup(settings.disable)

        self.session, camera_token = CameraSession.issue()
        _, self.teacher_token = Device.pair(self.session.connection_code)
        self.first = self.session.issued_camera
        source, second_token = CameraSession.issue()
        self.second, _ = Device.add_camera(self.session.pk, self.teacher_token, source.connection_code)
        self.race, _ = configure_race(self.session.pk, {"race_type": "single", "distance_m": 100})
        self.url = f"/api/results/sessions/{self.session.pk}/races/{self.race.pk}/crossings/"
        self.teacher = self.client_with(self.teacher_token)
        self.camera = self.client_with(camera_token)
        self.peer = self.client_with(second_token)

    def client_with(self, token):
        return APIClient(HTTP_AUTHORIZATION=f"Bearer {token}")

    def start(self):
        self.race, _ = issue_command(self.session.pk, self.race.pk, "start", lambda: {self.first.pk})

    def data(self, **updates):
        return {"id": str(uuid4()), "runner_tracking_id": "runner-a", "chest_number": "018",
                "crossed_at": timezone.now().isoformat(), "source": "SIMULATED", "snapshot_expected": True, **updates}

    def post(self, data=None, client=None):
        return (client or self.camera).post(self.url, self.data() if data is None else data, format="json")

    def upload(self, url, content, client=None):
        upload = SimpleUploadedFile("sample.png", content, content_type="image/png")
        return (client or self.camera).post(url, {"snapshot": upload}, format="multipart")

    @patch("results.views.publish")
    def test_crossing_retries_and_multiple_camera_observations(self, publish):
        self.start()
        input_data = self.data(confidence="0.8575")
        with self.captureOnCommitCallbacks(execute=True):
            response = self.post(input_data)
            self.assertEqual(response.status_code, 201, response.json())
            self.assertEqual(response.json()["chest_number"], "018")
            self.assertEqual(response.json()["confidence"], "0.8575")
            self.assertFalse(response.json()["snapshot_available"])
            publish.assert_not_called()
        self.assertEqual(publish.call_args.args[1], "crossing.created")
        self.assertEqual(publish.call_args.kwargs["event_id"], input_data["id"])

        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.post(input_data).status_code, 200)
            self.assertEqual(self.post({**input_data, "chest_number": "999"}).status_code, 409)
            self.assertEqual(self.post(input_data, self.peer).status_code, 409)
        self.assertEqual(publish.call_count, 1)
        self.assertEqual(self.post(self.data(), self.peer).status_code, 201)
        unknown = self.post(self.data(chest_number=None)).json()
        self.assertTrue(unknown["review_required"])
        self.assertIsNone(unknown["chest_number"])
        visible = self.teacher.get(self.url).json()
        self.assertEqual([result["chest_number"] for result in visible], ["018", "018", None])
        self.assertEqual({result["camera_id"] for result in visible}, {str(self.first.pk), str(self.second.pk)})
        self.assertEqual(len(self.peer.get(self.url).json()), 1)

    def test_original_time_allows_delayed_delivery_after_end(self):
        self.assertEqual(self.post().status_code, 409)
        self.start()
        race_time = self.data(crossed_at=self.race.started_at.isoformat())
        self.race, _ = issue_command(self.session.pk, self.race.pk, "end", set)
        response = self.post(race_time)
        self.assertEqual(response.status_code, 201, response.json())
        persisted = CrossingEvent.objects.get(pk=race_time["id"])
        self.assertEqual(persisted.crossed_at, self.race.started_at)
        self.assertGreaterEqual(persisted.received_at, self.race.ended_at)
        self.assertEqual(persisted.estimated_elapsed_ms, 0)
        for time in [self.race.started_at - timedelta(milliseconds=1), self.race.ended_at + timedelta(milliseconds=1)]:
            self.assertEqual(self.post(self.data(crossed_at=time.isoformat())).status_code, 400)
        url = self.url + f"{persisted.pk}/snapshot/"
        self.assertEqual(self.upload(url, picture()).status_code, 201)

    def test_invalid_values_and_future_timestamps(self):
        self.start()
        for invalid in [{"crossed_at": (timezone.now() + timedelta(minutes=1)).isoformat()},
                        {"crossed_at": timezone.now().replace(tzinfo=None).isoformat()},
                        {"id": "not-a-uuid"}, {"runner_tracking_id": "invalid tracker"},
                        {"chest_number": 18}, {"chest_number": "A018"}, {"source": "OTHER"},
                        {"confidence": "1.1"}, {"confidence": "NaN"}]:
            with self.subTest(invalid=invalid):
                self.assertEqual(self.post(self.data(**invalid)).status_code, 400)
        self.assertFalse(CrossingEvent.objects.exists())

    @patch("results.views.publish")
    def test_original_photo_streams_privately_and_duplicate_upload_keeps_it(self, publish):
        self.start()
        crossing = self.post().json()
        url = self.url + f"{crossing['id']}/snapshot/"
        content = picture()
        with self.captureOnCommitCallbacks(execute=True):
            uploaded = self.upload(url, content)
            self.assertEqual(uploaded.status_code, 201, uploaded.json())
            self.assertTrue(uploaded.json()["snapshot_available"])
            self.assertNotIn("snapshot", uploaded.json())
            publish.assert_not_called()
        self.assertEqual([call.args[1] for call in publish.call_args_list], ["snapshot.available", "crossing.updated"])
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.upload(url, content).status_code, 200)
            self.assertEqual(self.upload(url, picture(color="black")).status_code, 409)
        self.assertEqual(publish.call_count, 2)
        response = self.teacher.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/png")
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(b"".join(response.streaming_content), content)
        self.assertEqual([file.read_bytes() for file in self.media.rglob("*.png")], [content])

    def test_unauthorized_camera_and_other_session_cannot_read_or_write_evidence(self):
        self.start()
        crossing = self.post().json()
        url = self.url + f"{crossing['id']}/snapshot/"
        self.assertEqual(self.upload(url, picture()).status_code, 201)
        self.assertEqual(APIClient().get(url).status_code, 401)
        self.assertEqual(self.peer.get(url).status_code, 404)
        self.assertEqual(self.upload(url, picture(), self.peer).status_code, 404)
        self.assertEqual(self.upload(url, picture(), self.teacher).status_code, 403)
        self.assertEqual(self.post(client=self.teacher).status_code, 403)
        other, other_token = CameraSession.issue()
        Device.pair(other.connection_code)
        self.assertEqual(self.client_with(other_token).get(self.url).status_code, 404)
        self.assertEqual(self.client_with(other_token).get(url).status_code, 404)
        source, token = CameraSession.issue()
        Device.add_camera(self.session.pk, self.teacher_token, source.connection_code)
        self.assertEqual(self.post(client=self.client_with(token)).status_code, 404)
        self.assertEqual(self.client_with(token).get(self.url).status_code, 404)
        name = CrossingEvent.objects.get().snapshot.name
        self.assertEqual(APIClient().get(f"/private-evidence/{name}").status_code, 404)

    def test_invalid_images_leave_database_and_storage_unchanged(self):
        self.start()
        crossing = self.post().json()
        url = self.url + f"{crossing['id']}/snapshot/"
        for content in (b"not a photo", picture(format="GIF"), picture()[:40],
                        picture(size=(4097, 2)), picture(size=(4000, 4000)), b"x" * (MAX_IMAGE_BYTES + 1)):
            self.assertEqual(self.upload(url, content).status_code, 400)
        self.assertFalse(CrossingEvent.objects.get().snapshot)
        self.assertFalse(any(self.media.iterdir()))
