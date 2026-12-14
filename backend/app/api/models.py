from __future__ import annotations

from sqlalchemy import select
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ..errors import APIError
from ..models import Model
from ..schemas import ModelIn, ModelPatch
from ..serializers import model_json
from ._http import parse_json


@db_endpoint
async def list_models(request: Request) -> Response:
    models = (await request.state.db.scalars(select(Model).order_by(Model.id))).all()
    return JSONResponse([model_json(model) for model in models])


@db_endpoint
async def get_model(request: Request) -> Response:
    model = await request.state.db.get(Model, request.path_params["model_id"])
    if model is None:
        raise APIError(404, f"unknown model {request.path_params['model_id']!r}")
    return JSONResponse(model_json(model))


@db_endpoint
async def create_model(request: Request) -> Response:
    data = await parse_json(request, ModelIn)
    model = await services.create_model(request.state.db, data)
    return JSONResponse(model_json(model), status_code=201)


@db_endpoint
async def update_model(request: Request) -> Response:
    data = await parse_json(request, ModelPatch)
    model = await services.update_model(
        request.state.db, request.path_params["model_id"], data
    )
    return JSONResponse(model_json(model))


@db_endpoint
async def delete_model(request: Request) -> Response:
    await services.delete_model(request.state.db, request.path_params["model_id"])
    return Response(status_code=204)


# ``:path`` because model ids can contain slashes (``meta-llama/Llama-3-70b``).
routes = [
    Route("/api/models", list_models, methods=["GET"]),
    Route("/api/models", create_model, methods=["POST"]),
    Route("/api/models/{model_id:path}", get_model, methods=["GET"]),
    Route("/api/models/{model_id:path}", update_model, methods=["PATCH"]),
    Route("/api/models/{model_id:path}", delete_model, methods=["DELETE"]),
]
