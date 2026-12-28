"""Shared HTTP client, pause of failing sources, equal requests and routes that do not cover B3."""

import threading
import time

import httpx
import pytest
from sqlalchemy.orm import Session

from app.services import http, openbb_bridge as bridge, openbb_terminal_extras as extras
from app.services.http import CircuitBreaker, SourcePaused, http_session, shared_client, single_flight

API = "http://127.0.0.1:6900"


def serve(monkeypatch, handler):
    """Answer every request with ``handler`` and return the list of requests."""
    seen = []

    def handle(self, request):
        seen.append(request)
        return handler(request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handle)
    return seen


def test_one_client_for_every_thread(monkeypatch):
    monkeypatch.setattr(http, "_client", None)
    built = []
    original = httpx.Client
    monkeypatch.setattr(http.httpx, "Client", lambda **k: built.append(1) or time.sleep(0.02) or original(**k))
    clients = []
    threads = [threading.Thread(target=lambda: clients.append(shared_client())) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(built) == 1 and len({id(c) for c in clients}) == 1


def test_sessions_keep_their_headers_and_leave_no_cookies(monkeypatch):
    seen = serve(monkeypatch, lambda r: httpx.Response(200, headers={"set-cookie": "id=1; Path=/"}, text="ok"))
    with http_session({"User-Agent": "A"}) as a, http_session({"User-Agent": "B"}) as b:
        a.get("https://example.com/1")
        b.get("https://example.com/2", params={"x": 1})
    assert [r.headers["user-agent"] for r in seen] == ["A", "B"] and seen[1].url.query == b"x=1"
    assert "cookie" not in seen[1].headers


def test_redirects_are_followed_only_when_asked(monkeypatch):
    serve(monkeypatch, lambda r: httpx.Response(302, headers={"location": "https://example.com/new"}) if r.url.path == "/old" else httpx.Response(200))
    with http_session() as plain, http_session(follow_redirects=True) as following:
        assert plain.get("https://example.com/old").status_code == 302
        assert following.get("https://example.com/old").status_code == 200


def test_closed_idle_connection_is_tried_once_more(monkeypatch):
    calls = []

    def handler(request):
        calls.append(1)
        if len(calls) == 1:
            raise httpx.RemoteProtocolError("closed", request=request)
        return httpx.Response(200)

    serve(monkeypatch, handler)
    with http_session() as client:
        assert client.get("https://example.com").status_code == 200


def test_breaker_pauses_tries_again_and_recovers(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(http.time, "monotonic", lambda: now[0])
    breaker = CircuitBreaker(failures=3, pause_seconds=60)
    for _ in range(2):
        breaker.failed("x")
    breaker.answered("x")  # a success in between starts the count again
    for _ in range(2):
        breaker.failed("x")
    breaker.check("x")
    breaker.failed("x")
    assert breaker.paused() == ["x"]
    with pytest.raises(SourcePaused):
        breaker.check("x")
    breaker.check("y")
    now[0] += 61
    breaker.check("x")  # one try
    breaker.failed("x")
    with pytest.raises(SourcePaused):
        breaker.check("x")
    now[0] += 61
    breaker.answered("x")
    assert breaker.paused() == []


def test_equal_calls_run_once():
    cache, runs, active, peak = {}, [], [0], [0]

    @single_flight
    def load(key, option="a", db: Session | None = None):
        if (key, option) in cache:
            return cache[(key, option)]
        active[0] += 1
        peak[0] = max(peak[0], active[0])
        runs.append((key, option))
        time.sleep(0.03)
        active[0] -= 1
        return cache.setdefault((key, option), key.upper())

    out = []
    calls = [lambda: load("x"), lambda: load("x", "a"), lambda: load(key="x", option="a", db=Session()), lambda: load("y")]
    threads = [threading.Thread(target=lambda c=c: out.append(c())) for c in calls]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(runs) == [("x", "a"), ("y", "a")] and sorted(out) == ["X", "X", "X", "Y"]
    assert peak[0] == 2  # different calls do not wait for each other


def test_a_failed_call_does_not_lock_the_next():
    @single_flight
    def fail(x):
        raise ValueError(x)

    for _ in range(2):
        with pytest.raises(ValueError):
            fail(["lists are accepted"])


@pytest.mark.parametrize("response,pauses", [
    (httpx.Response(500, json={"detail": "403"}), True),
    (httpx.Response(422, json={"detail": ["Expecting value: line 1"]}), True),
    (httpx.Response(422, json={"detail": [{"type": "missing", "loc": ["query"]}]}), False),
    (httpx.Response(400, json={"detail": "unknown symbol"}), False),
    (httpx.Response(204), False),
])
def test_only_failures_of_the_source_pause_it(monkeypatch, response, pauses):
    seen = serve(monkeypatch, lambda r: response)
    for _ in range(5):
        try:
            assert bridge._fetch_rest_results(API, "/api/v1/cboe/equity/quote", {"symbol": "AAPL"}) == []
        except (httpx.HTTPStatusError, SourcePaused):
            pass
    assert bridge.PROVIDERS.paused() == (["cboe"] if pauses else [])
    assert len(seen) == (3 if pauses else 5)


def test_one_provider_does_not_pause_the_others(monkeypatch):
    serve(monkeypatch, lambda r: httpx.Response(500) if "cboe" in r.url.path else httpx.Response(200, json={"results": [{"a": 1}]}))
    routes = [("/api/v1/cboe/equity/quote", {}), ("/api/v1/sec/cash_flow", {})]
    for _ in range(4):
        assert bridge.fetch_rest_batch(bridge._fetch_rest_results, API, routes) == [[], [{"a": 1}]]
    assert bridge.PROVIDERS.paused() == ["cboe"]


def openapi(request):
    return httpx.Response(200, json={"paths": {"/api/v1/nasdaq/equity/quote": {}, "/api/v1/cboe/equity/quote": {}}})


def test_status_is_remembered_and_shows_what_is_paused(monkeypatch):
    seen = serve(monkeypatch, openapi)
    assert bridge.get_openbb_status(API).mode == "rest_api"
    for _ in range(3):
        bridge.PROVIDERS.failed("nasdaq")
    assert bridge.get_openbb_status(API).paused_providers == ["nasdaq"] and len(seen) == 1
    assert bridge.get_openbb_status(API, force=True).paused_providers == [] and len(seen) == 2  # asked by the user: start over


def test_server_that_stopped_is_noticed_at_once(monkeypatch):
    serve(monkeypatch, openapi)
    assert bridge.get_openbb_status(API).connected

    def refuse(request):
        raise httpx.ConnectError("off", request=request)

    serve(monkeypatch, refuse)
    with pytest.raises(httpx.ConnectError):
        bridge._fetch_rest_results(API, "/api/v1/sec/cash_flow")
    assert not bridge.get_openbb_status(API).connected and bridge.PROVIDERS.paused() == []


def test_b3_assets_never_ask_providers_that_do_not_cover_them(monkeypatch):
    seen = serve(monkeypatch, lambda r: openapi(r) if r.url.path == "/openapi.json" else httpx.Response(204))
    bridge.fetch_openbb_quote("WEGE3.SA", api_url=API)
    bridge.fetch_openbb_history("WEGE3.SA", api_url=API)
    extras.fetch_ownership_analysis("WEGE3.SA", api_url=API)
    extras.fetch_security_description("WEGE3.SA", api_url=API)
    assert not [r for r in seen if "/api/v1/" in r.url.path]
    bridge.fetch_openbb_quote("AAPL", api_url=API)
    assert [r for r in seen if "/api/v1/" in r.url.path]
