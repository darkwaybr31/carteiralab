"""Isolate the test suite from the user's real database. Must run before ``app`` is imported."""

import atexit
import os
import shutil
import tempfile

_DATA_DIR = tempfile.mkdtemp(prefix="carteiralab-tests-")
os.environ["CARTEIRALAB_DATA_DIR"] = _DATA_DIR
os.environ["CARTEIRALAB_ALLOWED_HOSTS"] = "testserver"
atexit.register(shutil.rmtree, _DATA_DIR, ignore_errors=True)


import httpx  # noqa: E402
import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    """Tests must not depend on external services. MockTransport and TestClient are not affected."""

    def refuse(self, request):
        raise httpx.ConnectError("network disabled in tests", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", refuse)


@pytest.fixture(autouse=True)
def _clean_caches():
    """In-memory caches of external data must not leak from one test to another."""
    from app.services import br_official_data, openbb_bridge
    from app.market_db import CatalogInfo, ListedAsset, MarketSession, forget_registry
    from app.services.slow_sources import SLOW_SOURCES

    br_official_data._BR_CACHE.clear()
    openbb_bridge._TTL_CACHE.clear()
    openbb_bridge._REST_STATUS_CACHE.clear()
    openbb_bridge.PROVIDERS.reset()
    SLOW_SOURCES.reset()
    with MarketSession() as db:
        db.query(ListedAsset).delete()
        db.query(CatalogInfo).delete()
        db.commit()
    forget_registry()
