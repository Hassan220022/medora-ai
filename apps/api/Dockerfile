# Medora AI API — python:3.12-slim, non-root, uvicorn on port 8000.
# Build from apps/api:  docker build -t medora-api .
# Run:                  docker run --env-file .env -p 8000:8000 medora-api

FROM python:3.12-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /build
COPY pyproject.toml README.md ./
COPY app ./app
RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --upgrade pip \
    && /opt/venv/bin/pip install .

FROM python:3.12-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/opt/venv/bin:$PATH" \
    MEDORA_ENVIRONMENT=production

RUN groupadd --system --gid 10001 medora \
    && useradd --system --uid 10001 --gid medora --no-create-home medora

WORKDIR /srv/medora-api
COPY --from=builder /opt/venv /opt/venv
# Application source (plus alembic migrations when present). Tests, .env,
# caches, and local databases are excluded via .dockerignore.
COPY --chown=medora:medora . .

USER medora
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
