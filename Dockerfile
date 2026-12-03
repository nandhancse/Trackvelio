FROM node:24.13.1-bookworm-slim AS web
WORKDIR /web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM python:3.12.10-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    DJANGO_SETTINGS_MODULE=trackvelio_backend.hosted_settings
WORKDIR /app/backend
COPY backend/requirements.txt backend/requirements-hosted.txt ./
RUN python -m pip install --no-cache-dir -r requirements-hosted.txt
COPY backend/ ./
COPY --from=web /web/dist /app/apps/web/dist
EXPOSE 8000
CMD ["sh", "-c", "python manage.py migrate --noinput && exec daphne -b 0.0.0.0 -p \"${PORT:-8000}\" trackvelio_backend.asgi:application"]
