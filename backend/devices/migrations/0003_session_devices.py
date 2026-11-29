import django.db.models.deletion
from django.db import migrations, models


def migrate_devices(apps, schema_editor):
    Session = apps.get_model("devices", "CameraSession")
    Device = apps.get_model("devices", "Device")
    database = schema_editor.connection.alias
    Device.objects.using(database).filter(role="CONTROLLER").update(last_seen=models.F("paired_at"))
    for session in Session.objects.using(database).iterator():
        Device.objects.using(database).create(
            session=session, origin_session=session, role="CAMERA", name="Camera 01",
            credential_digest=session.credential_digest, last_seen=session.created_at,
            paired_at=session.devices.filter(role="CONTROLLER").values_list("paired_at", flat=True).first(),
        )


class Migration(migrations.Migration):
    dependencies = [("devices", "0002_controllerdevice_pairingratebucket_and_more")]

    operations = [
        migrations.RenameModel(old_name="ControllerDevice", new_name="Device"),
        migrations.AlterField(
            model_name="device", name="session",
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="devices", to="devices.camerasession"),
        ),
        migrations.AlterField(
            model_name="device", name="paired_at", field=models.DateTimeField(editable=False, null=True),
        ),
        migrations.AddField(
            model_name="device", name="origin_session",
            field=models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                                       related_name="issued_camera", to="devices.camerasession"),
        ),
        migrations.AddField(
            model_name="device", name="name", field=models.CharField(default="Teacher Dashboard", max_length=80),
        ),
        migrations.AddField(
            model_name="device", name="role",
            field=models.CharField(choices=[("CAMERA", "Camera"), ("CONTROLLER", "Controller")], default="CONTROLLER", max_length=10),
        ),
        migrations.AddField(
            model_name="device", name="connection_status",
            field=models.CharField(choices=[("online", "Online"), ("disconnected", "Disconnected")], default="disconnected", max_length=12),
        ),
        migrations.AddField(
            model_name="device", name="last_seen", field=models.DateTimeField(editable=False, null=True),
        ),
        migrations.AlterField(
            model_name="camerasession", name="status",
            field=models.CharField(choices=[("waiting", "Waiting for connection"), ("paired", "Controller paired"),
                                            ("joined", "Camera joined another session"), ("expired", "Expired")],
                                   default="waiting", max_length=7),
        ),
        migrations.RunPython(migrate_devices),
        migrations.RemoveField(model_name="camerasession", name="credential_digest"),
        migrations.AddConstraint(
            model_name="device",
            constraint=models.UniqueConstraint(fields=("session",), condition=models.Q(role="CONTROLLER"), name="devices_primary_controller"),
        ),
    ]
