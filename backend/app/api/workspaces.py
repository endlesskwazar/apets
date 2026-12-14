from __future__ import annotations

from sqlalchemy import select
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ..errors import APIError
from ..models import Workspace
from ..schemas import EnabledIn, WorkspaceIn, WorkspacePatch
from ..serializers import workspace_json
from ._http import parse_json


@db_endpoint
async def list_workspaces(request: Request) -> Response:
    workspaces = (
        await request.state.db.scalars(
            select(Workspace).order_by(Workspace.is_default.desc(), Workspace.id)
        )
    ).all()
    return JSONResponse([workspace_json(workspace) for workspace in workspaces])


@db_endpoint
async def get_workspace(request: Request) -> Response:
    workspace = await request.state.db.get(
        Workspace, request.path_params["workspace_id"]
    )
    if workspace is None:
        raise APIError(404, f"unknown workspace {request.path_params['workspace_id']!r}")
    return JSONResponse(workspace_json(workspace))


@db_endpoint
async def create_workspace(request: Request) -> Response:
    data = await parse_json(request, WorkspaceIn)
    workspace = await services.create_workspace(request.state.db, data)
    return JSONResponse(workspace_json(workspace), status_code=201)


@db_endpoint
async def update_workspace(request: Request) -> Response:
    data = await parse_json(request, WorkspacePatch)
    workspace = await services.update_workspace(
        request.state.db, request.path_params["workspace_id"], data
    )
    return JSONResponse(workspace_json(workspace))


@db_endpoint
async def delete_workspace(request: Request) -> Response:
    await services.delete_workspace(
        request.state.db, request.path_params["workspace_id"]
    )
    return Response(status_code=204)


@db_endpoint
async def enable_workspace_provider(request: Request) -> Response:
    workspace = await services.set_workspace_provider(
        request.state.db,
        request.path_params["workspace_id"],
        request.path_params["provider_id"],
        True,
    )
    return JSONResponse(workspace_json(workspace))


@db_endpoint
async def disable_workspace_provider(request: Request) -> Response:
    workspace = await services.set_workspace_provider(
        request.state.db,
        request.path_params["workspace_id"],
        request.path_params["provider_id"],
        False,
    )
    return JSONResponse(workspace_json(workspace))


@db_endpoint
async def set_workspace_provider_models(request: Request) -> Response:
    data = await parse_json(request, EnabledIn)
    workspace = await services.set_workspace_provider_models(
        request.state.db,
        request.path_params["workspace_id"],
        request.path_params["provider_id"],
        data.enabled,
    )
    return JSONResponse(workspace_json(workspace))


@db_endpoint
async def enable_workspace_model(request: Request) -> Response:
    workspace = await services.set_workspace_model(
        request.state.db,
        request.path_params["workspace_id"],
        request.path_params["model_id"],
        True,
    )
    return JSONResponse(workspace_json(workspace))


@db_endpoint
async def disable_workspace_model(request: Request) -> Response:
    workspace = await services.set_workspace_model(
        request.state.db,
        request.path_params["workspace_id"],
        request.path_params["model_id"],
        False,
    )
    return JSONResponse(workspace_json(workspace))


routes = [
    Route("/api/workspaces", list_workspaces, methods=["GET"]),
    Route("/api/workspaces", create_workspace, methods=["POST"]),
    Route("/api/workspaces/{workspace_id}", get_workspace, methods=["GET"]),
    Route("/api/workspaces/{workspace_id}", update_workspace, methods=["PATCH"]),
    Route("/api/workspaces/{workspace_id}", delete_workspace, methods=["DELETE"]),
    Route(
        "/api/workspaces/{workspace_id}/providers/{provider_id}",
        enable_workspace_provider,
        methods=["PUT"],
    ),
    Route(
        "/api/workspaces/{workspace_id}/providers/{provider_id}",
        disable_workspace_provider,
        methods=["DELETE"],
    ),
    Route(
        "/api/workspaces/{workspace_id}/providers/{provider_id}/models",
        set_workspace_provider_models,
        methods=["PUT"],
    ),
    Route(
        "/api/workspaces/{workspace_id}/models/{model_id:path}",
        enable_workspace_model,
        methods=["PUT"],
    ),
    Route(
        "/api/workspaces/{workspace_id}/models/{model_id:path}",
        disable_workspace_model,
        methods=["DELETE"],
    ),
]
