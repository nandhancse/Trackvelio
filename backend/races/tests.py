from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4
from unittest.mock import patch

from django.db import close_old_connections, connection
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from devices.models import CameraSession, Device

from .models import Race, RaceCamera
from .services import RaceConflict, acknowledge, configure_race, issue_command, race_state

SINGLE = {"race_type": "single", "distance_m": 100}
LAPS = {"race_type": "laps", "distance_m": 1500, "track_length_m": 400,
        "crossings_required": 4, "first_crossing_m": 300}


def paired_session():
    session, camera_token = CameraSession.issue()
    _, controller_token = Device.pair(session.connection_code)
    return session, camera_token, controller_token


class RaceApiTests(TestCase):
    def setUp(self):
        self.session, camera_token, self.controller_token = paired_session()
        self.camera = self.session.issued_camera
        self.base = f"/api/races/sessions/{self.session.pk}/"
        self.teacher = APIClient(HTTP_AUTHORIZATION=f"Bearer {self.controller_token}")
        self.camera_client = APIClient(HTTP_AUTHORIZATION=f"Bearer {camera_token}")

    def create(self, config=SINGLE):
        response = self.teacher.post(self.base, config, format="json")
        self.assertEqual(response.status_code, 201, response.json())
        return response.json()["race"]

    def test_course_geometry_and_explicit_crossings(self):
        for data in ({"race_type": "laps", "distance_m": 1500, "track_length_m": 400},
                     {**LAPS, "first_crossing_m": 400}, {**SINGLE, "crossings_required": 1}):
            self.assertEqual(self.teacher.post(self.base, data, format="json").status_code, 400)
        race = self.create(LAPS)
        self.assertEqual((race["first_crossing_m"], race["crossings_required"]), (300, 4))

    def test_shared_start_finish_and_manual_courses_validate(self):
        first = self.create({**LAPS, "distance_m": 1600, "first_crossing_m": 400})
        self.assertEqual(first["crossings_required"], 4)
        Race.objects.filter(pk=first["id"]).delete()
        self.assertIsNone(self.create({**LAPS, "first_crossing_m": None})["first_crossing_m"])

    def test_only_session_controller_may_mutate(self):
        self.assertEqual(APIClient().get(self.base + "current/").status_code, 401)
        self.assertEqual(self.camera_client.post(self.base, SINGLE, format="json").status_code, 403)
        other, _, _ = paired_session()
        self.assertEqual(self.teacher.get(f"/api/races/sessions/{other.pk}/history/").status_code, 404)
        race = self.create()
        for command in ("start", "end"):
            self.assertEqual(self.camera_client.post(f"{self.base}{race['id']}/{command}/").status_code, 403)
            self.assertEqual(APIClient().post(f"{self.base}{race['id']}/{command}/").status_code, 401)
        self.assertEqual(self.camera_client.get(self.base + "current/").json()["current_race"]["id"], race["id"])

    @patch("races.views.publish")
    def test_state_transitions_repeat_requests_and_history(self, publish):
        race = self.create()
        self.assertEqual(self.teacher.post(self.base, SINGLE, format="json").status_code, 200)
        self.assertEqual(self.teacher.post(self.base, LAPS, format="json").status_code, 409)
        path = f"{self.base}{race['id']}/"
        self.assertEqual(self.teacher.post(path + "end/").status_code, 409)
        self.assertEqual(self.teacher.post(path + "start/").status_code, 409)
        with patch("races.views.online_device_ids", return_value={self.camera.pk}):
            first = self.teacher.post(path + "start/").json()["race"]
            repeat = self.teacher.post(path + "start/").json()["race"]
        self.assertEqual(first["status"], "running")
        self.assertEqual(first["start_command_id"], repeat["start_command_id"])
        self.assertEqual(first["started_at"], repeat["started_at"])
        self.assertEqual(first["participants"][0]["start_status"], "pending")
        last = self.teacher.post(path + "end/").json()["race"]
        self.assertEqual(last["status"], "ended")
        self.assertEqual(last["end_command_id"], self.teacher.post(path + "end/").json()["race"]["end_command_id"])
        self.assertEqual(first["start_command_id"], self.teacher.post(path + "start/").json()["race"]["start_command_id"])
        kinds = [call.args[1] for call in publish.call_args_list]
        self.assertEqual(kinds, ["race.configured", "race.start", "race.updated", "race.end", "race.updated"])
        self.assertIsNone(self.teacher.get(self.base + "current/").json()["current_race"])
        self.assertEqual(self.teacher.get(self.base + "history/").json()[0]["id"], race["id"])
        self.assertNotEqual(self.create()["id"], race["id"])

    def test_acknowledgments_are_per_camera_and_expire(self):
        race_id = self.create()["id"]
        race, _ = issue_command(self.session.pk, race_id, "start", lambda: {self.camera.pk})
        other, _, _ = paired_session()
        with self.assertRaises(RaceConflict):
            acknowledge(other.issued_camera, "start", race_id, race.start_command_id)
        with self.assertRaises(RaceConflict):
            acknowledge(self.camera, "start", race_id, uuid4())
        acknowledgment = acknowledge(self.camera, "start", race_id, race.start_command_id)
        self.assertIsNone(acknowledge(self.camera, "start", race_id, race.start_command_id))
        self.assertEqual(RaceCamera.objects.get(race_id=race_id).started_ack_at.isoformat(), acknowledgment["acknowledged_at"])
        race, _ = issue_command(self.session.pk, race_id, "end", set)
        Race.objects.filter(pk=race_id).update(end_deadline_at=timezone.now() - timedelta(seconds=1))
        with self.assertRaisesMessage(RaceConflict, "deadline"):
            acknowledge(self.camera, "end", race_id, race.end_command_id)
        ended = race_state(self.session.pk)["latest_ended_race"]
        self.assertEqual(ended["participants"][0]["end_status"], "timed_out")

    def test_secondary_camera_cannot_start_without_the_primary(self):
        source, _ = CameraSession.issue()
        secondary, _ = Device.add_camera(self.session.pk, self.controller_token, source.connection_code)
        race = self.create()
        self.assertEqual(race["primary_camera_id"], str(self.camera.pk))
        path = f"{self.base}{race['id']}/start/"
        with patch("races.views.online_device_ids", return_value={secondary.pk}):
            response = self.teacher.post(path)
        self.assertEqual(response.status_code, 409)
        self.assertIn("primary timing camera", response.json()["detail"])
        self.assertEqual(Race.objects.get(pk=race["id"]).status, Race.Status.CONFIGURED)
        with patch("races.views.online_device_ids", return_value={self.camera.pk}):
            self.assertEqual(self.teacher.post(path).status_code, 200)


class SQLiteRaceConcurrencyTests(TransactionTestCase):
    def test_concurrent_retries_issue_one_race_and_one_of_each_command(self):
        session, _, _ = paired_session()
        camera_id = session.issued_camera.pk

        def both(action):
            ready = Barrier(2)

            def run():
                close_old_connections()
                try:
                    ready.wait(timeout=3)
                    return action()
                finally:
                    connection.close()

            with ThreadPoolExecutor(max_workers=2) as pool:
                return list(pool.map(lambda _: run(), range(2)))

        races = both(lambda: configure_race(session.pk, SINGLE))
        self.assertEqual(sorted(created for _, created in races), [False, True])
        self.assertEqual(Race.objects.count(), 1)
        race_id = races[0][0].pk
        for kind in ("start", "end"):
            results = both(lambda: issue_command(session.pk, race_id, kind, lambda: {camera_id}))
            self.assertEqual(sorted(issued for _, issued in results), [False, True])
            self.assertEqual(len({getattr(race, f"{kind}_command_id") for race, _ in results}), 1)
