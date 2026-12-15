"""Structured API errors.

Every error response has exactly one shape::

    {"error": {"code": "<machine_code>", "message": "<human text>",
               "requestId": "<uuid>"}}

Messages are safe to show to clients: they never contain PHI, submitted
values, stack traces, or internal exception text.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("medora.api.errors")

_HTTP_CODES: dict[int, str] = {
    400: "bad_request",
    401: "unauthenticated",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "payload_too_large",
    422: "validation_error",
    429: "rate_limited",
    500: "internal_error",
    502: "bad_gateway",
    503: "service_unavailable",
}

_HTTP_MESSAGES: dict[int, str] = {
    400: "The request could not be understood.",
    401: "Authentication required.",
    403: "You do not have permission to perform this action.",
    404: "The requested resource was not found.",
    405: "This method is not allowed for the requested resource.",
    409: "The request conflicts with the current state of the resource.",
    422: "Request validation failed.",
    429: "Too many requests. Please retry later.",
    500: "An internal error occurred.",
    503: "The service is temporarily unavailable.",
}


class ApiError(Exception):
    """An error that maps directly onto the structured error body.

    Raise this from services and routes for expected failures, e.g.
    ``raise ApiError(404, "model_not_found", "Model not found.")``.
    """

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.status_code = status
        self.code = code
        self.message = message


def error_body(code: str, message: str, request_id: str) -> dict[str, Any]:
    """Build the canonical error response body."""
    return {"error": {"code": code, "message": message, "requestId": request_id}}


def request_id_for(request: Request) -> str:
    """The request id assigned by middleware, or a fresh one as a fallback."""
    request_id = getattr(request.state, "request_id", None)
    if isinstance(request_id, str) and request_id:
        return request_id
    return str(uuid.uuid4())


def _response(
    request: Request, status: int, code: str, message: str
) -> JSONResponse:
    request_id = request_id_for(request)
    response = JSONResponse(
        status_code=status, content=error_body(code, message, request_id)
    )
    # Set here as well as in middleware: the unhandled-exception handler
    # runs outside the user middleware stack.
    response.headers["X-Request-ID"] = request_id
    return response


def install_exception_handlers(app: FastAPI) -> None:
    """Register handlers rendering every failure in the structured shape."""

    @app.exception_handler(ApiError)
    async def handle_api_error(request: Request, exc: ApiError) -> JSONResponse:
        return _response(request, exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Deliberately no field details: validation errors echo submitted
        # values, which may contain PHI.
        return _response(request, 422, "validation_error", _HTTP_MESSAGES[422])

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        status = exc.status_code
        code = _HTTP_CODES.get(status, "http_error")
        if status >= 500:
            message = _HTTP_MESSAGES.get(status, _HTTP_MESSAGES[500])
        elif isinstance(exc.detail, str) and exc.detail:
            message = exc.detail
        else:
            message = _HTTP_MESSAGES.get(status, "The request failed.")
        response = _response(request, status, code, message)
        if exc.headers:
            for name, value in exc.headers.items():
                response.headers[name] = value
        return response

    @app.exception_handler(Exception)
    async def handle_unhandled(request: Request, exc: Exception) -> JSONResponse:
        # Log only the exception type and request id server-side; the
        # exception text itself may embed PHI and must not reach logs or
        # the client.
        logger.error(
            "unhandled error request_id=%s type=%s",
            request_id_for(request),
            type(exc).__name__,
        )
        return _response(request, 500, "internal_error", _HTTP_MESSAGES[500])
