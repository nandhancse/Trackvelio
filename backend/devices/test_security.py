from datetime import timedelta
from logging import LogRecord

from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from trackvelio_backend.asgi import application
from trackvelio_backend.access_log import AccessPathFilter

from .models import CameraSession, Device


def paired_device():
    session, token = CameraSession.issue()
    controller, teacher_token = Device.pair(session.connection_code)
    return session, session.issued_camera, token, controller, teacher_token


def bearer(token):
    return {"HTTP_AUTHORIZATION": f"Bearer {token}"}


class CredentialTests(TestCase):
    def test_access_log_omits_url_queries_and_bearer_shaped_segments(self):
        record = LogRecord("django.channels.server", 30, "", 0, "%(path)s",
                           ({"path": "/api/" + "X" * 43 + "/?secret=fixture"},), None)
        self.assertTrue(AccessPathFilter().filter(record))
        self.assertEqual(record.getMessage(), "/api/[redacted]/")

    def test_expired_credential_and_query_token_are_denied(self):
        session, camera, token, _, teacher_token = paired_device()
        path = f"/api/devices/sessions/{session.pk}/"
        self.assertEqual(self.client.get(path + f"?token={token}").status_code, 401)
        self.assertEqual(self.client.get(path, **bearer(token)).status_code, 200)
        Device.objects.filter(pk=camera.pk).update(credential_expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.client.get(path, **bearer(token)).status_code, 404)
        self.assertEqual(self.client.get(path, **bearer(teacher_token)).status_code, 200)
        self.assertEqual(len(camera.credential_digest), 64)
        self.assertNotEqual(camera.credential_digest, token)

    def test_revocation_is_controller_only_and_scoped_to_one_session(self):
        session, camera, token, controller, teacher_token = paired_device()
        other, outsider, _, _, other_teacher = paired_device()
        client = APIClient()
        path = f"/api/devices/sessions/{session.pk}/devices/{camera.pk}/revoke/"
        self.assertEqual(client.post(path, {}, format="json", **bearer(token)).status_code, 403)
        self.assertEqual(client.post(path, {}, format="json", **bearer(other_teacher)).status_code, 404)
        unrelated = f"/api/devices/sessions/{session.pk}/devices/{outsider.pk}/revoke/"
        self.assertEqual(client.post(unrelated, {}, format="json", **bearer(teacher_token)).status_code, 404)
        self.assertEqual(client.post(path, {}, format="json", **bearer(teacher_token)).status_code, 204)
        self.assertEqual(client.post(path, {}, format="json", **bearer(teacher_token)).status_code, 204)
        camera.refresh_from_db()
        self.assertIsNotNone(camera.revoked_at)
        self.assertIsNone(Device.objects.get(pk=outsider.pk).revoked_at)
        self.assertTrue(CameraSession.objects.get(pk=other.pk).is_active)
        self.assertIsNone(Device.objects.get(pk=controller.pk).revoked_at)


class HeartbeatTests(TransactionTestCase):
    @override_settings(HEARTBEAT_SECONDS=1, CONNECTION_UNSTABLE_SECONDS=2, CONNECTION_TIMEOUT_SECONDS=3)
    def test_heartbeat_health_changes_and_exact_origin(self):
        session, camera, token, _, _ = paired_device()
        path = f"/ws/sessions/{session.pk}/"

        async def exercise():
            other_port = WebsocketCommunicator(application, path, headers=[(b"origin", b"http://127.0.0.1:9999")])
            self.assertFalse((await other_port.connect())[0])
            await other_port.disconnect()
            device = WebsocketCommunicator(application, path, headers=[(b"origin", b"http://127.0.0.1:5173")])
            self.assertTrue((await device.connect())[0])
            try:
                await device.send_json_to({"type": "authenticate", "token": token})
                roster = await device.receive_json_from(timeout=2)
                self.assertEqual(roster["heartbeat_interval_ms"], 1000)
                await device.send_json_to({"type": "heartbeat", "queue": {"pending": 3, "failed": 1}})
                unstable = None
                for _ in range(8):
                    frame = await device.receive_json_from(timeout=3)
                    if frame["type"] == "device.status" and frame["device"]["connection_status"] == "unstable":
                        unstable = frame["device"]
                        break
                self.assertIsNotNone(unstable)
                self.assertEqual((unstable["queue_pending"], unstable["queue_failed"]), (3, 1))
                close = await device.receive_output(timeout=3)
                self.assertEqual((close["type"], close["code"]), ("websocket.close", 4408))
            finally:
                await device.disconnect()
            return unstable["last_seen"]

        last_seen = async_to_sync(exercise)()
        camera.refresh_from_db()
        self.assertEqual(camera.connection_status, Device.Connection.DISCONNECTED)
        self.assertEqual(camera.last_seen.isoformat().replace("+00:00", "Z"), last_seen)
