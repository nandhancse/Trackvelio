import os
import secrets
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("TRACKVELIO_SECRET_KEY") or secrets.token_urlsafe(48)
DEBUG = False
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"]
ALLOWED_HOSTS.extend(os.environ.get("TRACKVELIO_ALLOWED_HOSTS", "").split())
WS_ORIGINS = os.environ.get("TRACKVELIO_WS_ORIGINS", "").split() or [
    f"http://{host}:5173" for host in ALLOWED_HOSTS
]
DEVICE_CREDENTIAL_DAYS = int(os.environ.get("TRACKVELIO_CREDENTIAL_DAYS", "30"))
if DEVICE_CREDENTIAL_DAYS < 1:
    raise ImproperlyConfigured("TrackVelio device credentials must last at least one day.")

INSTALLED_APPS = [
    "daphne",
    "channels",
    "rest_framework",
    "devices",
    "races",
    "results",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "trackvelio_backend.urls"
ASGI_APPLICATION = "trackvelio_backend.asgi.application"
CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}
HEARTBEAT_SECONDS = int(os.environ.get("TRACKVELIO_HEARTBEAT_SECONDS", "5"))
CONNECTION_UNSTABLE_SECONDS = int(os.environ.get("TRACKVELIO_UNSTABLE_SECONDS", "12"))
CONNECTION_TIMEOUT_SECONDS = int(os.environ.get("TRACKVELIO_CONNECTION_TIMEOUT_SECONDS", "25"))
if not 1 <= HEARTBEAT_SECONDS < CONNECTION_UNSTABLE_SECONDS < CONNECTION_TIMEOUT_SECONDS:
    raise ImproperlyConfigured("Set heartbeat, unstable and timeout seconds in ascending order.")

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": Path(os.environ.get("TRACKVELIO_DB_PATH", BASE_DIR / "db.sqlite3")),
        # Serialize pairing and race state changes across SQLite connections.
        "OPTIONS": {"transaction_mode": "IMMEDIATE"},
        "TEST": {"NAME": BASE_DIR / f"test_{os.getpid()}.sqlite3"},
    },
}

USE_TZ = True
TIME_ZONE = "UTC"
MEDIA_ROOT = Path(os.environ.get("TRACKVELIO_MEDIA_ROOT", BASE_DIR / "private-evidence"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 64 * 1024
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {"safe_path": {"()": "trackvelio_backend.access_log.AccessPathFilter"}},
    "loggers": {"django.channels.server": {"filters": ["safe_path"]}},
}

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}
