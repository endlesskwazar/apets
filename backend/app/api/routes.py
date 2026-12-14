from __future__ import annotations

from sqlalchemy import select
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ..errors import APIError
from ..models import SmartRoute
from ..schemas import RouteIn, RoutePatch
from ..serializers import route_json
from ._http import parse_json, text_query


@db_endpoint
async def list_routes(request: Request) -> Response:
    statement = select(SmartRoute).order_by(SmartRoute.workspace_id, SmartRoute.name)
    workspace_id = text_query(request, "workspaceId")
    if workspace_id:
        statement = statement.where(SmartRoute.workspace_id == workspace_id)
    routes = (await request.state.db.scalars(statement)).all()
    return JSONResponse([route_json(route) for route in routes])


@db_endpoint
async def get_route(request: Request) -> Response:
    route = await request.state.db.get(SmartRoute, request.path_params["route_id"])
    if route is None:
        raise APIError(404, f"unknown route {request.path_params['route_id']!r}")
    return JSONResponse(route_json(route))


@db_endpoint
async def create_route(request: Request) -> Response:
    data = await parse_json(request, RouteIn)
    route = await services.create_route(request.state.db, data)
    return JSONResponse(route_json(route), status_code=201)


@db_endpoint
async def update_route(request: Request) -> Response:
    data = await parse_json(request, RoutePatch)
    route = await services.update_route(
        request.state.db, request.path_params["route_id"], data
    )
    return JSONResponse(route_json(route))


@db_endpoint
async def delete_route(request: Request) -> Response:
    await services.delete_route(request.state.db, request.path_params["route_id"])
    return Response(status_code=204)


routes = [
    Route("/api/routes", list_routes, methods=["GET"]),
    Route("/api/routes", create_route, methods=["POST"]),
    Route("/api/routes/{route_id}", get_route, methods=["GET"]),
    Route("/api/routes/{route_id}", update_route, methods=["PATCH"]),
    Route("/api/routes/{route_id}", delete_route, methods=["DELETE"]),
]
