"""Retries inside the HTTP transport, under the generated client (platform
ADR 0089 D13, ADR 0077 D9). The SDK puts one Idempotency-Key on each POST
and PATCH before the first attempt, so every retry of a call repeats the
same key and the server answers it once."""

from __future__ import annotations

import email.utils
import json
import random
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

import anyio
import httpx2


@dataclass(frozen=True)
class RetryPolicy:
    max_retries: int = 3
    """Attempts after the first."""
    base_delay: float = 0.25
    """Seconds before the first retry, doubled each time (with full jitter)."""
    max_delay: float = 20.0
    """No single wait is longer than this, Retry-After included."""


def _retryable(response: httpx2.Response) -> bool:
    if response.status_code == 429 or response.status_code >= 500:
        return True
    if response.status_code != 409:
        return False
    # 409 request-in-progress: the same key is still running; ask again.
    try:
        body = json.loads(response.content)
    except ValueError:
        return False
    return isinstance(body, dict) and body.get("code") == "request-in-progress"


def _backoff(policy: RetryPolicy, attempt: int, rand: Callable[[], float]) -> float:
    return rand() * min(policy.max_delay, policy.base_delay * 2**attempt)


def _retry_after(response: httpx2.Response, policy: RetryPolicy) -> float | None:
    value = response.headers.get("Retry-After")
    if value is None:
        return None
    try:
        seconds = float(value)
    except ValueError:
        when = email.utils.parsedate_to_datetime(value) if value else None
        if when is None:
            return None
        seconds = when.timestamp() - time.time()
    return min(policy.max_delay, max(0.0, seconds))


class RetryTransport(httpx2.BaseTransport):
    def __init__(
        self,
        inner: httpx2.BaseTransport,
        policy: RetryPolicy,
        sleep: Callable[[float], None] = time.sleep,
        rand: Callable[[], float] = random.random,
    ) -> None:
        self._inner, self._policy, self._sleep, self._rand = inner, policy, sleep, rand

    def handle_request(self, request: httpx2.Request) -> httpx2.Response:
        request.read()
        attempt = 0
        while True:
            last = attempt >= self._policy.max_retries
            try:
                response = self._inner.handle_request(request)
            except httpx2.TransportError:
                if last:
                    raise
                self._sleep(_backoff(self._policy, attempt, self._rand))
                attempt += 1
                continue
            response.read()
            if last or not _retryable(response):
                return response
            response.close()
            wait = _retry_after(response, self._policy)
            self._sleep(_backoff(self._policy, attempt, self._rand) if wait is None else wait)
            attempt += 1

    def close(self) -> None:
        self._inner.close()


class AsyncRetryTransport(httpx2.AsyncBaseTransport):
    def __init__(
        self,
        inner: httpx2.AsyncBaseTransport,
        policy: RetryPolicy,
        sleep: Callable[[float], Awaitable[None]] = anyio.sleep,
        rand: Callable[[], float] = random.random,
    ) -> None:
        self._inner, self._policy, self._sleep, self._rand = inner, policy, sleep, rand

    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        await request.aread()
        attempt = 0
        while True:
            last = attempt >= self._policy.max_retries
            try:
                response = await self._inner.handle_async_request(request)
            except httpx2.TransportError:
                if last:
                    raise
                await self._sleep(_backoff(self._policy, attempt, self._rand))
                attempt += 1
                continue
            await response.aread()
            if last or not _retryable(response):
                return response
            await response.aclose()
            wait = _retry_after(response, self._policy)
            await self._sleep(_backoff(self._policy, attempt, self._rand) if wait is None else wait)
            attempt += 1

    async def aclose(self) -> None:
        await self._inner.aclose()
