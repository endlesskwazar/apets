from __future__ import annotations

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ._http import int_query


@db_endpoint
async def usage(request: Request) -> Response:
    days = int_query(request, "days", 30, minimum=1, maximum=365)
    return JSONResponse(await services.usage_report(request.state.db, days))


routes = [
    Route("/api/usage", usage, methods=["GET"]),
]
