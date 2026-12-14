"""API errors and the JSON exception handlers that render them."""

from __future__ import annotations

from typing import Any

from pydantic import ValidationError
from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.responses import JSONResponse, Response


class APIError(HTTPException):
    """An HTTP error whose detail is safe to show to the caller."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(status_code=status_code, detail=detail)


async def http_error_handler(request: Request, exc: HTTPException) -> Response:
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code)


def _clean_validation_errors(exc: ValidationError) -> list[dict[str, Any]]:
    # Pydantic puts arbitrary objects (e.g. a ValueError) in ``ctx``; keep only
    # the parts that are always JSON-safe.
    return [
        {
            "loc": [str(part) for part in error.get("loc", ())],
            "msg": error.get("msg", ""),
            "type": error.get("type", ""),
        }
        for error in exc.errors(include_url=False)
    ]


async def validation_error_handler(request: Request, exc: ValidationError) -> Response:
    return JSONResponse(
        {"error": "validation failed", "details": _clean_validation_errors(exc)},
        status_code=422,
    )
