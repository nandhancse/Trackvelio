from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch
from uuid import UUID, uuid4

from django.db import IntegrityError, connections, transaction
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient, APISimpleTestCase, APITestCase, APITransactionTestCase

from .models import CODE_LIFETIME, CameraSession, Device, credential_digest


class HealthTests(APISimpleTestCase):
    def test_health(self):
        response = self.client.get(reverse("health"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json(), {"status": "ok"})


class CameraSessionTests(APITestCase):
    def setUp(self):
        self.create_url = reverse("camera-session-create")

    def create_session(self):
        response = self.client.post(self.create_url, {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertIn("no-store", response["Cache-Control"])
        return response.json()

    def fetch_session(self, session, credential=None):
        url = reverse("camera-session-detail", kwargs={"session_id": session["session_id"]})
        headers = {"authorization": f"Bearer {credential}"} if credential is not None else {}
        return self.client.get(url, headers=headers)

    def test_creation_returns_six_digit_code_and_separate_credential(self):
        with patch("devices.models.secrets.randbelow", return_value=42):
            data = self.create_session()
        session = CameraSession.objects.get(pk=UUID(data["session_id"]))

        self.assertEqual(data["connection_code"], "000042")
        self.assertEqual(data["status"], "waiting")
        self.assertIs(data["is_active"], True)
        self.assertEqual(session.code_expires_at - session.created_at, CODE_LIFETIME)
        self.assertEqual(data["code_expires_at"], session.code_expires_at.isoformat().replace("+00:00", "Z"))
        self.assertRegex(data["session_token"], r"\A[A-Za-z0-9_-]{43}\Z")
        self.assertEqual(session.issued_camera.credential_digest, credential_digest(data["session_token"]))
        self.assertNotIn("credential_digest", data)

    def test_creation_accepts_an_empty_body(self):
        response = self.client.generic("POST", self.create_url)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_creation_rejects_supplied_fields_and_malformed_json(self):
        supplied = self.client.post(self.create_url, {"connection_code": "123456"}, format="json")
        malformed = self.client.post(self.create_url, "{", content_type="application/json")
        self.assertEqual(supplied.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(malformed.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(CameraSession.objects.count(), 0)

    def test_active_code_collision_retries(self):
        with patch("devices.models.secrets.randbelow", side_effect=[123456, 123456, 654321]):
            first = self.create_session()
            second = self.create_session()
        self.assertNotEqual(first["session_id"], second["session_id"])
        self.assertEqual(first["connection_code"], "123456")
        self.assertEqual(second["connection_code"], "654321")

    def test_database_refuses_duplicate_active_codes(self):
        data = self.create_session()
        session = CameraSession.objects.get(pk=data["session_id"])
        with self.assertRaises(IntegrityError), transaction.atomic():
            CameraSession.objects.create(
                connection_code=session.connection_code,
                code_expires_at=session.code_expires_at,
            )

    def test_reports_when_it_cannot_allocate_a_code(self):
        with patch("devices.models.secrets.randbelow", return_value=123456):
            self.create_session()
            response = self.client.post(self.create_url, {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(CameraSession.objects.count(), 1)

    def test_session_details_require_the_correct_bearer_credential(self):
        session = self.create_session()
        other = self.create_session()
        missing = self.fetch_session(session)
        self.assertEqual(missing.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(missing["WWW-Authenticate"], "Bearer")
        code = self.fetch_session(session, session["connection_code"])
        self.assertEqual(code.status_code, status.HTTP_401_UNAUTHORIZED)
        wrong_owner = self.fetch_session(session, other["session_token"])
        unknown_id = self.fetch_session({"session_id": uuid4()}, other["session_token"])
        self.assertEqual(wrong_owner.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(unknown_id.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(wrong_owner.json(), unknown_id.json())

        authorized = self.fetch_session(session, session["session_token"])
        self.assertEqual(authorized.status_code, status.HTTP_200_OK)
        self.assertEqual(authorized.json(), {key: value for key, value in session.items() if key != "session_token"})
        self.assertIn("no-store", authorized["Cache-Control"])

    def test_details_expire_at_the_deadline_and_hide_the_code(self):
        data = self.create_session()
        session = CameraSession.objects.get(pk=data["session_id"])
        with patch("devices.models.timezone.now", return_value=session.code_expires_at):
            response = self.fetch_session(data, data["session_token"])

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["status"], "expired")
        self.assertIs(response.json()["is_active"], False)
        self.assertIsNone(response.json()["connection_code"])
        session.refresh_from_db()
        self.assertEqual(session.status, CameraSession.Status.EXPIRED)
        self.assertFalse(session.is_active)

    def test_creation_can_reuse_an_expired_code_without_a_detail_request(self):
        with patch("devices.models.secrets.randbelow", return_value=123456):
            old = self.create_session()
            expiry = CameraSession.objects.get(pk=old["session_id"]).code_expires_at
            with patch("devices.models.timezone.now", return_value=expiry):
                new = self.create_session()

        self.assertEqual(new["connection_code"], old["connection_code"])
        self.assertNotEqual(new["session_id"], old["session_id"])
        self.assertEqual(CameraSession.objects.filter(connection_code="123456", is_active=True).count(), 1)
        self.assertIsNone(self.fetch_session(old, old["session_token"]).json()["connection_code"])
        self.assertEqual(self.fetch_session(new, old["session_token"]).status_code, status.HTTP_404_NOT_FOUND)


class ControllerPairingTests(APITestCase):
    def pair(self, code, **request_options):
        return self.client.post(
            reverse("controller-pair"), {"connection_code": code}, format="json", **request_options,
        )

    def fetch(self, session, token=None):
        headers = {"authorization": f"Bearer {token}"} if token is not None else {}
        return self.client.get(reverse("camera-session-detail", kwargs={"session_id": session.pk}), headers=headers)

    def test_pairs_leading_zero_code_and_issues_scoped_controller_credential(self):
        with patch("devices.models.secrets.randbelow", return_value=42):
            session, camera_token = CameraSession.issue()
        other, _ = CameraSession.issue()

        response = self.pair("000042")
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response["Cache-Control"])
        data = response.json()
        self.assertEqual(data["session_id"], str(session.pk))
        self.assertEqual(data["status"], "paired")
        self.assertIs(data["is_active"], True)
        self.assertIsNone(data["connection_code"])
        self.assertNotIn("session_token", data)
        token = data["controller_token"]
        self.assertNotEqual(token, camera_token)
        controller = Device.objects.get(session=session, role=Device.Role.CONTROLLER)
        self.assertEqual(data["controller_id"], str(controller.pk))
        self.assertEqual(controller.credential_digest, credential_digest(token))

        self.assertEqual(self.fetch(session).status_code, 401)
        self.assertEqual(self.fetch(session, "000042").status_code, 401)
        self.assertEqual(self.fetch(other, token).status_code, 404)
        for credential in (camera_token, token):
            with patch("devices.models.timezone.now", return_value=session.code_expires_at):
                detail = self.fetch(session, credential)
            self.assertEqual(detail.status_code, 200)
            self.assertEqual(detail.json()["status"], "paired")
            self.assertIs(detail.json()["is_active"], True)
            self.assertIsNone(detail.json()["connection_code"])
            self.assertNotIn("controller_token", detail.json())
            self.assertNotIn("session_token", detail.json())

    def test_malformed_and_unknown_codes(self):
        for code in ("01234", "1234567", "ï¼‘ï¼’ï¼“ï¼”ï¼•ï¼–", " 123456", "12A456", 123456, None):
            with self.subTest(code=code):
                response = self.pair(code)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["code"], "invalid_format")
        missing = self.pair("000042")
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json()["code"], "invalid_code")
        self.assertFalse(Device.objects.filter(role=Device.Role.CONTROLLER).exists())

    def test_expired_and_inactive_sessions(self):
        old, _ = CameraSession.issue()
        with patch("devices.models.timezone.now", return_value=old.code_expires_at):
            expired = self.pair(old.connection_code)
        self.assertEqual(expired.status_code, 410)
        self.assertEqual(expired.json()["code"], "code_expired")

        inactive, _ = CameraSession.issue()
        CameraSession.objects.filter(pk=inactive.pk).update(is_active=False)
        unavailable = self.pair(inactive.connection_code)
        self.assertEqual(unavailable.status_code, 409)
        self.assertEqual(unavailable.json()["code"], "session_unavailable")
        self.assertFalse(Device.objects.filter(role=Device.Role.CONTROLLER).exists())

    def test_used_code_stays_reserved_until_its_original_deadline(self):
        with patch("devices.models.secrets.randbelow", side_effect=[42, 42, 99, 42]):
            first, _ = CameraSession.issue()
            self.assertEqual(self.pair(first.connection_code).status_code, 200)
            repeat = self.pair(first.connection_code)
            self.assertEqual(repeat.status_code, 409)
            self.assertEqual(repeat.json()["code"], "code_used")
            self.assertNotIn("controller_token", repeat.json())
            second, _ = CameraSession.issue()
            self.assertEqual(second.connection_code, "000099")
            with patch("devices.models.timezone.now", return_value=first.code_expires_at):
                third, _ = CameraSession.issue()
                self.assertEqual(third.connection_code, first.connection_code)
                self.assertEqual(self.pair(third.connection_code).json()["session_id"], str(third.pk))
        self.assertEqual(Device.objects.filter(role=Device.Role.CONTROLLER, session=first).count(), 1)

    def test_sqlite_rejects_two_controllers_for_the_same_session(self):
        session, _ = CameraSession.issue()
        self.assertEqual(self.pair(session.connection_code).status_code, 200)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Device.objects.create(session=session, credential_digest="a" * 64, paired_at=timezone.now())

    @patch("devices.models.PAIRING_LIMIT_PER_CLIENT", 2)
    def test_rate_limit_allows_other_clients_and_ignores_forwarded_header(self):
        now = timezone.now().replace(second=10, microsecond=0)
        with patch("devices.models.timezone.now", return_value=now):
            for value in ("192.0.2.10", "192.0.2.20"):
                self.assertEqual(self.pair("000042", HTTP_X_FORWARDED_FOR=value).status_code, 404)
            limited = self.pair("000042", HTTP_X_FORWARDED_FOR="192.0.2.30")
            self.assertEqual(limited.status_code, 429)
            self.assertEqual(limited.json()["code"], "rate_limited")
            self.assertEqual(limited["Retry-After"], "50")
            self.assertEqual(self.pair("000042", REMOTE_ADDR="192.0.2.40").status_code, 404)
        with patch("devices.models.timezone.now", return_value=now + timedelta(seconds=50)):
            self.assertEqual(self.pair("000042").status_code, 404)

    @patch("devices.models.PAIRING_LIMIT_TOTAL", 2)
    def test_overall_rate_limit_caps_attempts_from_multiple_addresses(self):
        with patch("devices.models.timezone.now", return_value=timezone.now()):
            for address in ("192.0.2.40", "192.0.2.41"):
                self.assertEqual(self.pair("000042", REMOTE_ADDR=address).status_code, 404)
            self.assertEqual(self.pair("000042", REMOTE_ADDR="192.0.2.42").status_code, 429)


class ConcurrentPairingTests(APITransactionTestCase):
    def test_two_requests_can_claim_a_code_only_once(self):
        session, _ = CameraSession.issue()
        barrier = Barrier(2)

        def pair(address):
            try:
                barrier.wait(timeout=10)
                return APIClient().post(
                    reverse("controller-pair"),
                    {"connection_code": session.connection_code},
                    format="json",
                    REMOTE_ADDR=address,
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as workers:
            responses = list(workers.map(pair, ("192.0.2.40", "192.0.2.41")))
        self.assertCountEqual([response.status_code for response in responses], [200, 409])
        self.assertEqual([response.json()["code"] for response in responses if response.status_code == 409], ["code_used"])
        self.assertEqual(Device.objects.filter(role=Device.Role.CONTROLLER, session=session).count(), 1)

    def test_two_teachers_cannot_attach_the_same_fresh_camera(self):
        source, _ = CameraSession.issue()
        camera_id = source.issued_camera.pk
        contenders = []
        for _ in range(2):
            target, _ = CameraSession.issue()
            _, token = Device.pair(target.connection_code)
            contenders.append((target.pk, token))
        barrier = Barrier(2)

        def attach(contender):
            session_id, token = contender
            try:
                barrier.wait(timeout=10)
                return APIClient().post(
                    reverse("add-camera", kwargs={"session_id": session_id}),
                    {"connection_code": source.connection_code}, format="json",
                    headers={"authorization": f"Bearer {token}"},
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as workers:
            responses = list(workers.map(attach, contenders))
        self.assertCountEqual([response.status_code for response in responses], [200, 409])
        winner = next(response.json() for response in responses if response.status_code == 200)
        self.assertEqual(str(Device.objects.get(pk=camera_id).session_id), winner["session_id"])


class MultiCameraPairingTests(APITestCase):
    def setUp(self):
        self.target, self.first_camera_token = CameraSession.issue()
        self.controller, self.controller_token = Device.pair(self.target.connection_code)
        self.source, self.second_camera_token = CameraSession.issue()
        self.camera_id = self.source.issued_camera.pk

    def add(self, code, token=None):
        headers = {"authorization": f"Bearer {token}"} if token else {}
        return self.client.post(
            reverse("add-camera", kwargs={"session_id": self.target.pk}),
            {"connection_code": code}, format="json", headers=headers,
        )

    def test_only_the_target_controller_can_attach_a_fresh_code(self):
        other, _ = CameraSession.issue()
        _, other_token = Device.pair(other.connection_code)
        self.assertEqual(self.add(self.source.connection_code).status_code, 401)
        for token in (self.first_camera_token, self.second_camera_token, other_token):
            self.assertEqual(self.add(self.source.connection_code, token).status_code, 404)
        self.assertEqual(self.add(other.connection_code, self.controller_token).status_code, 409)
        self.assertEqual(self.source.devices.get().pk, self.camera_id)

    def test_attachment_keeps_camera_identity_and_consumes_the_source_code(self):
        response = self.add(self.source.connection_code, self.controller_token)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["device"]["device_id"], str(self.camera_id))
        self.assertEqual(response.json()["device"]["name"], "Camera 02")
        self.assertEqual(self.target.devices.filter(role=Device.Role.CAMERA).count(), 2)
        self.assertEqual(self.target.devices.filter(role=Device.Role.CONTROLLER).count(), 1)
        self.source.refresh_from_db()
        self.assertEqual(self.source.status, CameraSession.Status.JOINED)
        self.assertFalse(self.source.is_active)
        self.assertEqual(self.add(self.source.connection_code, self.controller_token).json()["code"], "code_used")
        self.assertEqual(self.client.post(
            reverse("controller-pair"), {"connection_code": self.source.connection_code}, format="json",
        ).status_code, 409)

        headers = {"authorization": f"Bearer {self.second_camera_token}"}
        original_path = self.client.get(reverse("camera-session-detail", kwargs={"session_id": self.source.pk}), headers=headers)
        self.assertEqual(original_path.status_code, 200)
        self.assertEqual(original_path.json()["status"], "paired")
        self.assertEqual(original_path.json()["active_session_id"], str(self.target.pk))
        self.assertIsNone(original_path.json()["connection_code"])
        self.assertEqual(original_path.json()["device"]["device_id"], str(self.camera_id))
        self.assertEqual(self.client.get(
            reverse("camera-session-detail", kwargs={"session_id": self.target.pk}), headers=headers,
        ).status_code, 200)
