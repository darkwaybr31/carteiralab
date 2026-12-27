"""Request guard for the local API: blocks DNS rebinding and cross-site writes.

CORS only stops other sites from *reading* responses; a plain HTML form can still send a
POST to localhost. Every browser attaches ``Origin`` to cross-site writes, so checking it is
enough. Non-browser clients (curl, scripts, tests) send no ``Origin`` and keep working.
"""

import os
from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def allowed_hosts() -> frozenset[str]:
    """Loopback names plus optional extras from CARTEIRALAB_ALLOWED_HOSTS (comma-separated)."""
    extra = os.environ.get("CARTEIRALAB_ALLOWED_HOSTS", "")
    return LOOPBACK_HOSTS | {h.strip().lower() for h in extra.split(",") if h.strip()}


def _hostname(url: str) -> str | None:
    try:
        return urlsplit(url).hostname
    except ValueError:
        return None


def _origin_allowed(origin: str, hosts: frozenset[str]) -> bool:
    return origin.lower().startswith(("http://", "https://")) and _hostname(origin) in hosts


class LocalRequestGuard:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.hosts = allowed_hosts()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        detail: str | None = None
        if _hostname(f"//{headers.get('host', '')}") not in self.hosts:
            detail = "Host não permitido para a API local."
        elif scope["method"] not in SAFE_METHODS:
            origin = headers.get("origin")
            if origin is not None:
                blocked = not _origin_allowed(origin, self.hosts)
            else:
                blocked = headers.get("sec-fetch-site") == "cross-site"
            if blocked:
                detail = "Alteração bloqueada: a requisição partiu de outro site."

        if detail is not None:
            await JSONResponse({"detail": detail}, status_code=403)(scope, receive, send)
            return
        await self.app(scope, receive, send)
