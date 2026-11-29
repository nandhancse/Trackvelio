from datetime import timedelta
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from devices.models import CameraSession, Device
from results.models import CrossingEvent

from .models import MonitoringGap, Race
from .recovery import mark_device_loss, recover_command
from .services import configure_race, issue_command, race_state


class RaceRecoveryTests(TestCase):
    def setUp(self):
        session, token = CameraSession.issue()
        self.teacher, self.teacher_token = Device.pair(session.connection_code)
        self.primary = session.issued_camera
        self.token = token
        extra, extra_token = CameraSession.issue()
        self.secondary, _ = Device.add_camera(session.pk, self.teacher_token, extra.connection_code)
        self.secondary_token = extra_token
        self.race, _ = configure_race(session.pk, {"race_type": "single", "distance_m": 100})
        self.race, _ = issue_command(session.pk, self.race.pk, "start", lambda: {self.primary.pk}, self.teacher)

    def test_recovering_expired_commands_preserves_original_acknowledgment(self):
        race = self.race
        self.assertEqual(list(MonitoringGap.objects.values_list("camera__device_id", flat=True)), [self.secondary.pk])
        self.assertFalse(recover_command(self.secondary, race.pk, race.start_command_id))
        Race.objects.filter(pk=race.pk).update(start_deadline_at=timezone.now() - timedelta(seconds=1))
        self.assertTrue(recover_command(self.secondary, race.pk, race.start_command_id))
        self.assertFalse(recover_command(self.secondary, race.pk, race.start_command_id))
        recovered = race_state(race.session_id)["current_race"]["participants"][1]
        self.assertEqual(recovered["start_status"], "timed_out")
        self.assertIsNotNone(recovered["start_recovered_at"])
        self.assertIsNotNone(recovered["monitoring_gaps"][0]["ended_at"])
        self.secondary.last_seen = timezone.now()
        self.assertTrue(mark_device_loss(self.secondary))
        self.assertTrue(recover_command(self.secondary, race.pk, race.start_command_id))
        self.assertEqual(MonitoringGap.objects.filter(camera__device=self.secondary).count(), 2)
        race, _ = issue_command(race.session_id, race.pk, "end", set, self.teacher)
        Race.objects.filter(pk=race.pk).update(end_deadline_at=timezone.now() - timedelta(seconds=1))
        self.assertFalse(recover_command(self.secondary, race.pk, uuid4()))
        self.assertTrue(recover_command(self.secondary, race.pk, race.end_command_id))
        self.assertFalse(recover_command(self.secondary, race.pk, race.end_command_id))
        self.assertIsNone(race.participants.get(device=self.secondary).ended_ack_at)

    def test_offline_boundary_evidence_is_retained_outside_scoring(self):
        race, _ = issue_command(self.race.session_id, self.race.pk, "end", set, self.teacher)
        path = f"/api/results/sessions/{race.session_id}/races/{race.pk}/crossings/"
        event = {
            "id": str(uuid4()), "device_id": str(self.primary.pk), "runner_tracking_id": "offline-018",
            "chest_number": "018", "crossed_at": (race.ended_at + timedelta(seconds=1)).isoformat(),
            "captured_offline": True, "source": "SIMULATED", "crossing_kind": "finish_plane",
            "passage_id": str(uuid4()), "clock_uncertainty_ms": 20, "confidence": "0.99",
        }
        client = APIClient()
        auth = {"HTTP_AUTHORIZATION": f"Bearer {self.token}"}
        self.assertEqual(client.post(path, {**event, "device_id": str(self.secondary.pk)}, format="json", **auth).status_code, 403)
        self.assertEqual(client.post(path, {**event, "captured_offline": False}, format="json", **auth).status_code, 400)
        response = client.post(path, event, format="json", **auth)
        self.assertEqual(response.status_code, 201, response.json())
        self.assertIn("Evidence only", response.json()["timing_review"])
        self.assertIsNone(response.json()["estimated_elapsed_ms"])
        self.assertEqual(client.post(path, event, format="json", **auth).status_code, 200)
        self.assertEqual(CrossingEvent.objects.count(), 1)
        standings = path.replace("crossings/", "standings/")
        response = client.post(standings, {"action": "apply_delayed", "reason": "Review"}, format="json",
                               HTTP_AUTHORIZATION=f"Bearer {self.teacher_token}")
        self.assertEqual(response.json()["results"], [])
        self.assertEqual(response.json()["timing_review_count"], 1)
