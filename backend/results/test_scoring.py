from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.db import connections
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from devices.models import CameraSession, Device
from races.models import Race
from races.services import configure_race, issue_command

from .models import ConfirmedCrossing, CrossingEvent, RaceResult, ResultCorrection
from .serializers import SubmitCrossingSerializer
from .services import submit_crossing

SPRINT = {"race_type": "single", "distance_m": 100}
LAPS = {"race_type": "laps", "distance_m": 1600, "track_length_m": 400,
        "crossings_required": 4, "first_crossing_m": 400}


def running_race(config):
    session, camera_token = CameraSession.issue()
    teacher, teacher_token = Device.pair(session.connection_code)
    source, _ = CameraSession.issue()
    secondary, _ = Device.add_camera(session.pk, teacher_token, source.connection_code)
    primary = session.issued_camera
    race, _ = configure_race(session.pk, config)
    race, _ = issue_command(session.pk, race.pk, "start", lambda: {primary.pk, secondary.pk})
    race.started_at = timezone.now() - timedelta(minutes=3)
    race.save(update_fields=["started_at"])
    return race, teacher, primary, secondary, teacher_token, camera_token


def crossing_data(race, seconds, track="track-a", chest="018", **extras):
    payload = {
        "id": uuid4(), "runner_tracking_id": track, "chest_number": chest,
        "crossed_at": (race.started_at + timedelta(seconds=seconds)).isoformat(),
        "passage_id": uuid4(), "crossing_kind": "finish_plane", "confidence": "0.9900",
        "clock_uncertainty_ms": 20, "source": "SIMULATED", **extras,
    }
    serializer = SubmitCrossingSerializer(data=payload)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data


class ScoringTests(TestCase):
    def start(self, config=SPRINT):
        self.race, self.teacher, self.primary, self.secondary, teacher_token, camera_token = running_race(config)
        self.teacher_client = APIClient(HTTP_AUTHORIZATION=f"Bearer {teacher_token}")
        self.camera_client = APIClient(HTTP_AUTHORIZATION=f"Bearer {camera_token}")
        self.url = f"/api/results/sessions/{self.race.session_id}/races/{self.race.pk}/standings/"

    def observe(self, seconds, track="track-a", chest="018", camera=None, **extras):
        event, _ = submit_crossing(self.race.pk, camera or self.primary,
                                   crossing_data(self.race, seconds, track, chest, **extras))
        return event

    def end(self):
        self.race, _ = issue_command(self.race.session_id, self.race.pk, "end", set, self.teacher)

    def result(self, track="track-a"):
        return RaceResult.objects.get(participant__race=self.race, participant__tracking_id=track)

    @patch("results.scoring.publish")
    def test_sprint_orders_capture_time_and_stops_after_first_finish(self, publish):
        self.start()
        with self.captureOnCommitCallbacks(execute=True):
            self.observe(14, "track-b", "019")
            first = self.observe(12)
            self.observe(20)
            self.assertEqual(publish.call_count, 0)
        self.assertEqual(self.result().finish, first)
        self.assertEqual((self.result().place, self.result("track-b").place), (1, 2))
        self.assertEqual(self.result().status, RaceResult.Status.PROVISIONAL)
        self.assertEqual(ConfirmedCrossing.objects.count(), 2)
        self.assertEqual(CrossingEvent.objects.count(), 3)
        types = {call.args[1] for call in publish.call_args_list}
        self.assertTrue({"participant.detected", "crossing.confirmed", "result.created",
                         "result.updated", "race.results_updated"} <= types)
        self.end()
        self.assertEqual(self.result().status, RaceResult.Status.CONFIRMED)

    def test_multicamera_corroboration_requires_identity_time_and_location(self):
        self.start()
        primary = self.observe(12)
        secondary = self.observe(12.030, camera=self.secondary)
        other_runner = self.observe(12.033, camera=self.secondary, chest="019")
        wrong_location = self.observe(12.032, camera=self.secondary, checkpoint="turn")
        unsynced = self.observe(12.020, camera=self.secondary, clock_uncertainty_ms=None)
        crossing = ConfirmedCrossing.objects.get()
        self.assertEqual(crossing.observation_id, primary.pk)
        self.assertEqual(list(crossing.corroboration.all()), [secondary])
        CrossingEvent.objects.filter(pk=secondary.pk).update(snapshot="crossings/corroboration.webp")
        outcome = self.teacher_client.get(self.url).json()
        self.assertEqual(len(outcome["results"]), 1)
        self.assertEqual(outcome["results"][0]["finish"]["id"], str(primary.pk))
        self.assertEqual(outcome["results"][0]["finish_photo"]["id"], str(secondary.pk))
        self.assertCountEqual(outcome["uncorroborated_observations"], [
            str(other_runner.pk), str(wrong_location.pk), str(unsynced.pk),
        ])
        conflicting_secondary = self.observe(12.045, camera=self.secondary, track="different-local-track")
        self.assertFalse(crossing.corroboration.exists())
        self.assertIn(str(conflicting_secondary.pk), self.teacher_client.get(self.url).json()["uncorroborated_observations"])

    def test_simultaneous_different_runners_have_no_forced_order(self):
        self.start()
        self.observe(12)
        self.observe(12.025, "track-b", "019")
        self.observe(13, "track-c", "020")
        self.assertIsNone(self.result().place)
        self.assertIsNone(self.result("track-b").place)
        self.assertEqual(self.result("track-c").place, 3)
        self.end()
        self.assertEqual(self.result().status, RaceResult.Status.REVIEW)

    @patch("results.scoring.publish")
    def test_1600m_excludes_departure_and_handles_laps_and_unfinished_runners(self, publish):
        self.start(LAPS)
        departure = self.observe(0, crossing_kind="departure")
        original = self.observe(20)
        with self.captureOnCommitCallbacks(execute=True):
            self.observe(20, passage_id=original.passage_id)
            self.observe(38, passage_id=original.passage_id)
            self.observe(60)
            self.observe(40)
            finish = self.observe(80)
            self.observe(100)
            self.observe(22, "track-b", "019")
            self.observe(45, "track-b", "019")
        self.end()
        self.assertEqual(self.result().finish, finish)
        self.assertEqual(self.result().place, 1)
        self.assertEqual(list(self.result().participant.confirmed_crossings.order_by("sequence")
                              .values_list("split_ms", flat=True)), [20000, 20000, 20000, 20000])
        self.assertFalse(ConfirmedCrossing.objects.filter(pk=departure.pk).exists())
        self.assertTrue(ConfirmedCrossing.objects.filter(pk=original.pk).exists())
        self.assertEqual(self.result("track-b").status, RaceResult.Status.UNFINISHED)
        self.assertEqual(self.result("track-b").participant.confirmed_crossings.count(), 2)
        self.assertIn("lap.updated", {call.args[1] for call in publish.call_args_list})

    def test_partial_first_lap_minimum_interval_and_rfid_zone(self):
        self.start({**LAPS, "distance_m": 1500, "first_crossing_m": 300, "min_lap_interval_ms": 1000})
        self.observe(0.5, crossing_kind="departure")
        self.observe(0.75)
        self.observe(1)
        self.observe(10, crossing_kind="zone", source="RFID")
        self.observe(12, source="RFID")
        self.observe(20)
        self.assertEqual(ConfirmedCrossing.objects.count(), 2)
        self.assertEqual(self.result().status, RaceResult.Status.REVIEW)
        self.assertIn("too close", " ".join(self.result().issues))

    def test_track_identity_conflicts_and_teacher_correction(self):
        self.start()
        self.observe(12, chest=None)
        self.observe(20, chest="099", confidence="0.4000")
        self.observe(22, chest="098", confidence="0.4000")
        result = self.result()
        self.assertIsNone(result.participant.chest_number)
        self.assertIsNone(result.place)
        self.assertIn("Conflicting chest numbers", " ".join(result.issues))
        self.end()
        correction = {"action": "identify", "participant_id": str(result.participant_id),
                      "chest_number": "018", "reason": "Checked the original photo."}
        self.assertEqual(self.camera_client.post(self.url, correction, format="json").status_code, 403)
        self.assertEqual(APIClient().post(self.url, correction, format="json").status_code, 401)
        response = self.teacher_client.post(self.url, correction, format="json")
        self.assertEqual(response.status_code, 200, response.json())
        audited = ResultCorrection.objects.get()
        self.assertEqual(audited.teacher_id, self.teacher.pk)
        self.assertIsNone(audited.before["standings"][str(result.participant_id)]["chest_number"])
        self.assertEqual(audited.after["standings"][str(result.participant_id)]["chest_number"], "018")
        self.assertEqual(self.result().place, 1)
        self.assertIsNone(self.result().finish.chest_number)

    def test_delayed_evidence_is_saved_without_altering_frozen_results(self):
        self.start()
        self.observe(13)
        self.end()
        delayed = self.observe(12, "track-b", "019")
        self.assertTrue(CrossingEvent.objects.filter(pk=delayed.pk).exists())
        self.assertEqual(self.teacher_client.get(self.url).json()["delayed_count"], 1)
        self.assertEqual(self.result().place, 1)
        self.assertEqual(RaceResult.objects.count(), 1)
        response = self.teacher_client.post(self.url, {
            "action": "apply_delayed", "reason": "Reviewed the late capture.",
        }, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["delayed_count"], 0)
        self.assertEqual((self.result("track-b").place, self.result().place), (1, 2))
        self.assertEqual(ResultCorrection.objects.get().action, "apply_delayed")


class ConcurrentScoringTests(TransactionTestCase):
    def test_concurrent_identical_requests_produce_one_crossing_and_result(self):
        race, _, camera, _, _, _ = running_race(SPRINT)
        data = crossing_data(race, 12)
        ready = Barrier(2)

        def send(_):
            try:
                ready.wait(timeout=5)
                return submit_crossing(race.pk, camera, data)[1]
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as workers:
            self.assertCountEqual(list(workers.map(send, [0, 1])), [True, False])
        self.assertEqual(CrossingEvent.objects.count(), 1)
        self.assertEqual(ConfirmedCrossing.objects.count(), 1)
        self.assertEqual(RaceResult.objects.count(), 1)
