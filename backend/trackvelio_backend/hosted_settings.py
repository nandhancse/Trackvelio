import os

from django.core.exceptions import ImproperlyConfigured

from .settings import *  # noqa: F403

PUBLIC_HOST = os.environ.get("RENDER_EXTERNAL_HOSTNAME") or os.environ.get("TRACKVELIO_PUBLIC_HOST")
if not PUBLIC_HOST or not os.environ.get("TRACKVELIO_SECRET_KEY"):
    raise ImproperlyConfigured("Set the public hostname and TRACKVELIO_SECRET_KEY for hosted TrackVelio.")

ALLOWED_HOSTS = [PUBLIC_HOST]
WS_ORIGINS = [f"https://{PUBLIC_HOST}"]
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
