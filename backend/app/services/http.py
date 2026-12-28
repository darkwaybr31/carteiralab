"""One HTTP client for the whole app, a pause for sources that keep failing and a single run of equal requests.

Creating an ``httpx.Client`` loads every certificate again (about 0.4 s) and opens a new connection to the same host, which
made a request of 0.2 s take more than one second.
"""

from collections.abc import Callable
from contextlib import contextmanager
from functools import wraps
from http.cookiejar import CookieJar, DefaultCookiePolicy
import inspect
import threading
import time

import httpx

_client: httpx.Client | None = None
_client_lock = threading.Lock()


def shared_client() -> httpx.Client:
    """Thread-safe. Cookies are refused, so that one request never identifies the next."""
    global _client
    with _client_lock:
        if _client is None:
            _client = httpx.Client(
                limits=httpx.Limits(max_connections=40, max_keepalive_connections=20, keepalive_expiry=60.0),
                cookies=CookieJar(policy=DefaultCookiePolicy(allowed_domains=[])),
            )
        return _client


class HttpSession:
    """Default headers and timeout for a group of requests made with the shared client."""

    def __init__(self, headers: dict | None, timeout: float | httpx.Timeout, follow_redirects: bool) -> None:
        self._headers = headers or {}
        self._timeout = timeout
        self._follow = follow_redirects

    def get(self, url: str, *, params: dict | None = None, timeout: float | httpx.Timeout | None = None) -> httpx.Response:
        def send() -> httpx.Response:
            return shared_client().get(
                url, params=params, headers=self._headers, timeout=timeout or self._timeout, follow_redirects=self._follow
            )

        try:
            return send()
        except httpx.RemoteProtocolError:
            return send()  # the server closed an idle connection just as it was reused

    def stream(self, method: str, url: str):
        """Context manager, for files that are read only in part."""
        return shared_client().stream(method, url, headers=self._headers, timeout=self._timeout, follow_redirects=self._follow)


@contextmanager
def http_session(headers: dict | None = None, timeout: float | httpx.Timeout = 5.0, follow_redirects: bool = False):
    yield HttpSession(headers, timeout, follow_redirects)


class SourcePaused(RuntimeError):
    """The source failed several times in a row and is resting."""


class CircuitBreaker:
    """Stops asking a source after consecutive failures; one try after the pause decides if it is back."""

    def __init__(self, failures: int = 3, pause_seconds: float = 300.0) -> None:
        self._limit = failures
        self._pause = pause_seconds
        self._failures: dict[str, int] = {}
        self._until: dict[str, float] = {}
        self._lock = threading.Lock()

    def check(self, source: str) -> None:
        with self._lock:
            if self._until.get(source, 0.0) > time.monotonic():
                raise SourcePaused(source)

    def failed(self, source: str) -> None:
        with self._lock:
            self._failures[source] = self._failures.get(source, 0) + 1
            if self._failures[source] >= self._limit:
                self._until[source] = time.monotonic() + self._pause

    def answered(self, source: str) -> None:
        with self._lock:
            self._failures.pop(source, None)
            self._until.pop(source, None)

    def paused(self) -> list[str]:
        now = time.monotonic()
        with self._lock:
            return sorted(s for s, until in self._until.items() if until > now)

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()
            self._until.clear()


def single_flight(fn: Callable) -> Callable:
    """Equal calls made at the same time wait for the first one, and then find its answer in the cache of ``fn``."""
    signature = inspect.signature(fn)
    running: dict[tuple, list] = {}  # key -> [lock, callers]
    guard = threading.Lock()

    @wraps(fn)
    def wrapper(*args, **kwargs):
        bound = signature.bind(*args, **kwargs)
        bound.apply_defaults()
        # The database session differs in every request and does not change what is fetched
        key = tuple(repr(v) for name, v in bound.arguments.items() if name != "db")
        with guard:
            entry = running.setdefault(key, [threading.Lock(), 0])
            entry[1] += 1
        try:
            with entry[0]:
                return fn(*args, **kwargs)
        finally:
            with guard:
                entry[1] -= 1
                if entry[1] == 0:
                    running.pop(key, None)

    return wrapper
