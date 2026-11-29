from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from django.test import TransactionTestCase

from trackvelio_backend.asgi import application

from .models import CameraSession, Device


class RealtimeTests(TransactionTestCase):
    def test_authorization_delivery_acknowledgment_and_presence(self):
        session, first_token = CameraSession.issue()
        controller, controller_token = Device.pair(session.connection_code)
        source, second_token = CameraSession.issue()
        second, _ = Device.add_camera(session.pk, controller_token, source.connection_code)
        first_id = str(session.issued_camera.pk)
        second_id = str(second.pk)
        outsider, outsider_token = CameraSession.issue()
        outsider_id = outsider.issued_camera.pk

        async def exercise():
            path = f"/ws/sessions/{session.pk}/"
            headers = [(b"origin", b"http://127.0.0.1:5173")]
            opened = []

            async def receive(socket, kind):
                for _ in range(20):
                    message = await socket.receive_json_from(timeout=3)
                    self.assertEqual(message["session_id"], str(session.pk))
                    self.assertIn("message_id", message)
                    if message["type"] == kind:
                        return message
                self.fail(f"Did not receive {kind}")

            async def connect(token):
                socket = WebsocketCommunicator(application, path, headers=headers)
                self.assertTrue((await socket.connect())[0])
                opened.append(socket)
                await socket.send_json_to({"type": "authenticate", "token": token})
                return socket

            async def disconnect(socket):
                opened.remove(socket)
                await socket.disconnect()

            try:
                for token in (session.connection_code, str(session.pk), outsider_token):
                    denied = await connect(token)
                    close = await denied.receive_output()
                    self.assertEqual((close["type"], close["code"]), ("websocket.close", 4401))
                    await disconnect(denied)

                rejected_origin = WebsocketCommunicator(application, path, headers=[(b"origin", b"https://example.org")])
                self.assertFalse((await rejected_origin.connect())[0])
                await rejected_origin.disconnect()

                teacher = await connect(controller_token)
                self.assertEqual((await receive(teacher, "session.updated"))["device_id"], str(controller.pk))
                camera_a = await connect(first_token)
                self.assertEqual((await receive(camera_a, "session.updated"))["device_id"], first_id)
                camera_b = await connect(second_token)
                self.assertEqual((await receive(camera_b, "session.updated"))["device_id"], second_id)

                await camera_a.send_json_to({"type": "heartbeat"})
                self.assertEqual((await receive(camera_a, "heartbeat"))["device_id"], first_id)
                self.assertEqual((await receive(teacher, "device.status"))["device"]["device_id"], first_id)

                await teacher.send_json_to({"type": "test.message", "text": "broadcast"})
                broadcast = await receive(camera_a, "test.message")
                self.assertEqual((await receive(camera_b, "test.message"))["message_id"], broadcast["message_id"])
                self.assertEqual(broadcast["device_id"], str(controller.pk))
                for camera in (camera_a, camera_b):
                    await camera.send_json_to({"type": "test.acknowledged", "reply_to": broadcast["message_id"]})
                receipts = [await receive(teacher, "test.acknowledged") for _ in range(2)]
                self.assertCountEqual([receipt["device_id"] for receipt in receipts], [first_id, second_id])
                self.assertTrue(all(receipt["reply_to"] == broadcast["message_id"] for receipt in receipts))

                await teacher.send_json_to({"type": "test.message", "text": "directed", "target_device_id": first_id})
                directed = await receive(camera_a, "test.message")
                self.assertEqual(directed["target_device_id"], first_id)
                self.assertTrue(await camera_b.receive_nothing(timeout=0.2))
                await camera_b.send_json_to({"type": "test.acknowledged", "reply_to": directed["message_id"]})
                self.assertIn("no outstanding", (await receive(camera_b, "error"))["detail"])
                await teacher.send_json_to({
                    "type": "test.message", "text": "other session", "target_device_id": str(outsider_id),
                })
                self.assertIn("unavailable", (await receive(teacher, "error"))["detail"])

                await disconnect(camera_a)
                offline = await receive(teacher, "device.disconnected")
                self.assertEqual(offline["device_id"], first_id)
                await teacher.send_json_to({"type": "test.message", "text": "still online"})
                self.assertEqual((await receive(camera_b, "test.message"))["text"], "still online")
                returned = await connect(first_token)
                snapshot = await receive(returned, "session.updated")
                self.assertEqual(snapshot["device_id"], first_id)
                self.assertTrue(any(device["device_id"] == second_id and device["connection_status"] == "online"
                                    for device in snapshot["devices"]))
            finally:
                for socket in reversed(opened):
                    await socket.disconnect()

        async_to_sync(exercise)()
