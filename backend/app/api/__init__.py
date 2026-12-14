"""HTTP routes, grouped by resource. ``main`` mounts them all under ``/api``."""

from __future__ import annotations

from . import keys, models, providers, requests, usage, workspaces
from . import routes as route_endpoints

routes = [
    *providers.routes,
    *models.routes,
    *workspaces.routes,
    *keys.routes,
    *route_endpoints.routes,
    *requests.routes,
    *usage.routes,
]

__all__ = ["routes"]
