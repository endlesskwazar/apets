from __future__ import annotations

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ..serializers import request_json
from ._http import int_query, text_query


@db_endpoint
async def list_requests(request: Request) -> Response:
    limit = int_query(request, "limit", 50, minimum=1, maximum=500)
    requests = await services.list_requests(
        request.state.db, text_query(request, "workspaceId"), limit
    )
    return JSONResponse([request_json(item) for item in requests])


routes = [
    Route("/api/requests", list_requests, methods=["GET"]),
]
