"""Slow sources read outside the request: the page gets the last value at once and asks again while ``pending``."""

from collections.abc import Callable
import threading
import time

RETRY_AFTER_FAILURE = 60.0


class SlowSources:
    def __init__(self) -> None:
        self._values: dict[tuple, tuple[float, object]] = {}
        self._attempts: dict[tuple, float] = {}
        self._running: dict[tuple, threading.Event] = {}
        self._lock = threading.Lock()

    def _start(self, key: tuple, load: Callable[[], object | None], ttl: float) -> threading.Event | None:
        """None when the value is still good, or when the source has just failed."""
        with self._lock:
            now = time.monotonic()
            if key in self._running:
                return self._running[key]
            value, attempt = self._values.get(key), self._attempts.get(key)
            if value is not None and now - value[0] < ttl:
                return None
            if attempt is not None and now - attempt < RETRY_AFTER_FAILURE:
                return None
            done = self._running[key] = threading.Event()

        def run() -> None:
            result = None
            try:
                result = load()
            except Exception:
                pass  # an unavailable source; the last value stays
            finally:
                with self._lock:
                    if self._running.get(key) is done:  # not after reset()
                        del self._running[key]
                        if result is not None:
                            self._values[key] = (time.monotonic(), result)
                            self._attempts.pop(key, None)
                        else:
                            self._attempts[key] = time.monotonic()
                done.set()

        # Daemon: closing the app must not wait for a slow site
        threading.Thread(target=run, daemon=True).start()
        return done

    def collect(
        self, loaders: dict[tuple, tuple[Callable[[], object | None], float]], grace: float
    ) -> tuple[dict[tuple, object], list[tuple]]:
        """(last values, keys still being read). ``loaders``: key -> (load, seconds the value is good for).

        A load returns None when it failed. Waits up to ``grace`` seconds, and only for sources never read before.
        """
        events = {key: self._start(key, load, ttl) for key, (load, ttl) in loaders.items()}
        deadline = time.monotonic() + grace
        for key, event in events.items():
            if event is not None and key not in self._values:
                event.wait(max(0.0, deadline - time.monotonic()))
        with self._lock:
            values = {key: self._values[key][1] for key in loaders if key in self._values}
            return values, [key for key, event in events.items() if event is not None and not event.is_set()]

    def reset(self) -> None:
        with self._lock:
            self._values.clear()
            self._attempts.clear()
            self._running.clear()


SLOW_SOURCES = SlowSources()
