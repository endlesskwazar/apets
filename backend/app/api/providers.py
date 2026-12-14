from __future__ import annotations

from sqlalchemy import select
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ..errors import APIError
from ..models import Provider
from ..schemas import ProviderIn, ProviderPatch
from ..serializers import provider_json
from ..upstream import fetch_catalog
from ._http import parse_json


@db_endpoint
async def list_providers(request: Request) -> Response:
    providers = (await request.state.db.scalars(select(Provider).order_by(Provider.id))).all()
    return JSONResponse([provider_json(provider) for provider in providers])


@db_endpoint
async def get_provider(request: Request) -> Response:
    provider = await request.state.db.get(Provider, request.path_params["provider_id"])
    if provider is None:
        raise APIError(404, f"unknown provider {request.path_params['provider_id']!r}")
    return JSONResponse(provider_json(provider))


@db_endpoint
async def list_upstream_models(request: Request) -> Response:
    """What the provider itself says it serves, for the model picker.

    Reads ``{baseUrl}/models`` with the stored key. Never touches the catalog;
    the client decides what to add from the answer.
    """
    provider = await request.state.db.get(Provider, request.path_params["provider_id"])
    if provider is None:
        raise APIError(404, f"unknown provider {request.path_params['provider_id']!r}")
    models = await fetch_catalog(request.app.state.client, provider)
    return JSONResponse(
        {"providerId": provider.id, "count": len(models), "models": models}
    )


@db_endpoint
async def create_provider(request: Request) -> Response:
    data = await parse_json(request, ProviderIn)
    provider = await services.create_provider(request.state.db, data)
    return JSONResponse(provider_json(provider), status_code=201)


@db_endpoint
async def update_provider(request: Request) -> Response:
    data = await parse_json(request, ProviderPatch)
    provider = await services.update_provider(
        request.state.db, request.path_params["provider_id"], data
    )
    return JSONResponse(provider_json(provider))


@db_endpoint
async def delete_provider(request: Request) -> Response:
    await services.delete_provider(request.state.db, request.path_params["provider_id"])
    return Response(status_code=204)


routes = [
    Route("/api/providers", list_providers, methods=["GET"]),
    Route("/api/providers", create_provider, methods=["POST"]),
    Route("/api/providers/{provider_id}", get_provider, methods=["GET"]),
    Route(
        "/api/providers/{provider_id}/upstream-models",
        list_upstream_models,
        methods=["GET"],
    ),
    Route("/api/providers/{provider_id}", update_provider, methods=["PATCH"]),
    Route("/api/providers/{provider_id}", delete_provider, methods=["DELETE"]),
]
