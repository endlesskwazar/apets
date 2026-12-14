"""Workspace API keys.

A key is a client credential for the proxy, not for this admin API. It pins
every call it authenticates to one workspace, so a shared key can never reach
another workspace's models, routes or budget. The plaintext is returned once
on creation; the list endpoint only ever shows the mask.
"""

from __future__ import annotations

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import services
from ..db import db_endpoint
from ..errors import APIError
from ..models import APIKey
from ..schemas import KeyIn, KeyPatch
from ..serializers import api_key_json
from ._http import parse_json, text_query


@db_endpoint
async def list_keys(request: Request) -> Response:
    keys = await services.list_keys(
        request.state.db, text_query(request, "workspaceId")
    )
    return JSONResponse([api_key_json(key) for key in keys])


@db_endpoint
async def get_key(request: Request) -> Response:
    key = await request.state.db.get(APIKey, request.path_params["key_id"])
    if key is None:
        raise APIError(404, f"unknown key {request.path_params['key_id']!r}")
    return JSONResponse(api_key_json(key))


@db_endpoint
async def create_key(request: Request) -> Response:
    data = await parse_json(request, KeyIn)
    key, secret = await services.create_key(request.state.db, data)
    # The only response that ever carries the plaintext.
    return JSONResponse({**api_key_json(key), "secret": secret}, status_code=201)


@db_endpoint
async def update_key(request: Request) -> Response:
    data = await parse_json(request, KeyPatch)
    key = await services.update_key(
        request.state.db, request.path_params["key_id"], data
    )
    return JSONResponse(api_key_json(key))


@db_endpoint
async def delete_key(request: Request) -> Response:
    await services.delete_key(request.state.db, request.path_params["key_id"])
    return Response(status_code=204)


routes = [
    Route("/api/keys", list_keys, methods=["GET"]),
    Route("/api/keys", create_key, methods=["POST"]),
    Route("/api/keys/{key_id}", get_key, methods=["GET"]),
    Route("/api/keys/{key_id}", update_key, methods=["PATCH"]),
    Route("/api/keys/{key_id}", delete_key, methods=["DELETE"]),
]
