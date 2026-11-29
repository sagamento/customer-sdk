"""What every resource shares: the generated client, set up once with the
token and the retrying transport, and the two ways a call returns."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Generator, Iterator
from typing import Any, Protocol, TypeVar

import httpx2

from ._errors import SagamentoError
from ._generated.client import AuthenticatedClient
from ._generated.types import UNSET, Response, Unset
from ._retry import AsyncRetryTransport, RetryPolicy, RetryTransport

T = TypeVar("T")
M = TypeVar("M")

Token = str | Callable[[], str]
"""An access token, or a function that returns a current one."""


class _Page(Protocol[T]):
    items: list[T]
    next_cursor: Any


class _BearerAuth(httpx2.Auth):
    # Asked on every request, so a function can hand out a fresh token.
    def __init__(self, token: Token) -> None:
        self._token = token

    def auth_flow(self, request: httpx2.Request) -> Generator[httpx2.Request, httpx2.Response, None]:
        token = self._token() if callable(self._token) else self._token
        request.headers["Authorization"] = f"Bearer {token}"
        yield request


def _client(token: Token, base_url: str, transport: Any) -> AuthenticatedClient:
    # The generated client's own token is unused: _BearerAuth sets the
    # header on each request instead.
    return AuthenticatedClient(
        base_url=base_url,
        token="",
        prefix="",
        auth_header_name="X-Unused-Authorization",
        httpx_args={"transport": transport, "auth": _BearerAuth(token)},
    )


def _unwrap(response: Response[Any]) -> Any:
    if int(response.status_code) >= 400:
        raise SagamentoError.from_response(int(response.status_code), response.content, response.headers)
    return response.parsed


class Core:
    def __init__(self, *, token: Token, base_url: str, retry: RetryPolicy | None, transport: Any) -> None:
        inner = transport if transport is not None else httpx2.HTTPTransport()
        self.client = _client(token, base_url, RetryTransport(inner, retry or RetryPolicy()))

    def call(self, response: Response[Any]) -> Any:
        return _unwrap(response)

    def each(self, page: Callable[[uuid.UUID | Unset], _Page[T]]) -> Iterator[T]:
        cursor: uuid.UUID | Unset = UNSET
        while True:
            current = page(cursor)
            yield from current.items
            if not current.next_cursor:
                return
            cursor = current.next_cursor


class AsyncCore:
    def __init__(self, *, token: Token, base_url: str, retry: RetryPolicy | None, transport: Any) -> None:
        inner = transport if transport is not None else httpx2.AsyncHTTPTransport()
        self.client = _client(token, base_url, AsyncRetryTransport(inner, retry or RetryPolicy()))

    def call(self, response: Response[Any]) -> Any:
        return _unwrap(response)

    async def each(self, page: Callable[[uuid.UUID | Unset], Awaitable[_Page[T]]]) -> AsyncIterator[T]:
        cursor: uuid.UUID | Unset = UNSET
        while True:
            current = await page(cursor)
            for item in current.items:
                yield item
            if not current.next_cursor:
                return
            cursor = current.next_cursor


def idempotency_key() -> str:
    return str(uuid.uuid4())


def as_uuid(value: str | uuid.UUID | Unset) -> Any:
    if isinstance(value, Unset) or isinstance(value, uuid.UUID):
        return value
    return uuid.UUID(value)


def model(cls: type[M], value: M | dict[str, Any] | Unset) -> M | Unset:
    if isinstance(value, dict):
        return cls.from_dict(value)  # type: ignore[attr-defined, no-any-return]
    return value
