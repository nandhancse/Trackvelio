import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

from .settings import *  # noqa: F403

RAILWAY_HOST = os.environ.get("RAILWAY_PUBLIC_DOMAIN")
PUBLIC_HOST = RAILWAY_HOST or os.environ.get("RENDER_EXTERNAL_HOSTNAME") or os.environ.get("TRACKVELIO_PUBLIC_HOST")
if not PUBLIC_HOST or not os.environ.get("TRACKVELIO_SECRET_KEY"):
    raise ImproperlyConfigured("Set the public hostname and TRACKVELIO_SECRET_KEY for hosted TrackVelio.")

ALLOWED_HOSTS = [PUBLIC_HOST]
WS_ORIGINS = [f"https://{PUBLIC_HOST}"]
if RAILWAY_HOST:
    ALLOWED_HOSTS.append("healthcheck.railway.app")
    mount = os.environ.get("RAILWAY_VOLUME_MOUNT_PATH")
    if not mount or not Path(mount).is_dir():
        raise ImproperlyConfigured("Attach a persistent volume for Railway race history and photos.")
    data = Path(mount)
    DATABASES = {"default": {**DATABASES["default"], "NAME": data / "trackvelio.sqlite3"}}  # noqa: F405
    MEDIA_ROOT = data / "private-evidence"

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

WHITENOISE_ROOT = BASE_DIR.parent / "apps" / "web" / "dist"  # noqa: F405
WHITENOISE_INDEX_FILE = True
WHITENOISE_ALLOW_ALL_ORIGINS = False
if not (WHITENOISE_ROOT / "index.html").is_file():
    raise ImproperlyConfigured("Build apps/web before starting hosted TrackVelio.")
