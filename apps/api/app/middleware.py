"""Cross-cutting HTTP middleware: request ids, rate limiting, headers."""

from __future__ import annotations

import threading
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp

from app.config import Settings, get_settings
from app.errors import error_body

CallNext = Callable[[Request], Awaitable[Response]]


class RequestIdMiddleware(BaseHTTPMiddleware):
    """Assign every request an id, echoed as ``X-Request-ID``.

    An incoming ``X-Request-ID`` is honoured only when it parses as a UUID;
    anything else is replaced with a fresh UUID so clients cannot inject
    arbitrary strings into logs or error bodies. The id is available to
    handlers as ``request.state.request_id``.
    """

    async def dispatch(self, request: Request, call_next: CallNext) -> Response:
        incoming = request.headers.get("x-request-id", "")
        try:
            request_id = str(uuid.UUID(incoming))
        except (ValueError, AttributeError):
            request_id = str(uuid.uuid4())
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response


class RateLimitMiddleware(BaseHTTPMiddleware):
    """In-memory sliding-window rate limit per client IP.

    The limit comes from ``Settings.rate_limit_per_minute`` (read from
    ``app.state.settings`` per request when present, so test overrides
    apply). ``/health`` is exempt so platform health checks never throttle
    real traffic. Excess requests get a structured 429 with
    ``Retry-After``.

    Scope note: state is per-process. Behind multiple replicas this is a
    coarse guard, not a global quota; the client IP is the socket peer
    (``X-Forwarded-For`` is not trusted, as it is client-spoofable unless a
    known proxy strips it).
    """

    def __init__(
        self,
        app: ASGIApp,
        settings: Settings | None = None,
        limit_per_minute: int | None = None,
    ) -> None:
        super().__init__(app)
        self._settings = settings
        self._limit_override = limit_per_minute
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _limit_for(self, request: Request) -> int:
        if self._limit_override is not None:
            return self._limit_override
        settings = getattr(request.app.state, "settings", None)
        if isinstance(settings, Settings):
            return settings.rate_limit_per_minute
        if self._settings is not None:
            return self._settings.rate_limit_per_minute
        return get_settings().rate_limit_per_minute

    async def dispatch(self, request: Request, call_next: CallNext) -> Response:
        if request.url.path == "/health":
            return await call_next(request)

        limit = self._limit_for(request)
        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        window_start = now - 60.0

        with self._lock:
            hits = self._hits[client_ip]
            while hits and hits[0] <= window_start:
                hits.popleft()
            if len(hits) >= limit:
                retry_after = max(1, int(hits[0] + 60.0 - now) + 1)
                request_id = getattr(request.state, "request_id", None) or str(
                    uuid.uuid4()
                )
                response = JSONResponse(
                    status_code=429,
                    content=error_body(
                        "rate_limited",
                        "Too many requests. Please retry later.",
                        request_id,
                    ),
                )
                response.headers["Retry-After"] = str(retry_after)
                response.headers["X-Request-ID"] = request_id
                return response
            hits.append(now)

        return await call_next(request)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Conservative security headers on every response.

    The API serves JSON only, so framing, sniffing, referrers, and caching
    are all locked down (``no-store``: responses may contain PHI).
    """

    async def dispatch(self, request: Request, call_next: CallNext) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault(
            "Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'"
        )
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        if request.url.scheme == "https":
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        return response
