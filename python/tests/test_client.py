"""The resource-style client over the generated one, against a fake API:
what goes on the wire, retries with one Idempotency-Key, paging, errors."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx2
import pytest

from sagamento import AsyncSagamento, RetryPolicy, SagamentoError, Sagamento

STATION = "0190a0b0-0000-7000-8000-000000000001"
ORG = "0190a0b0-0000-7000-8000-0000000000aa"
NO_WAIT = RetryPolicy(base_delay=0, max_delay=0)

STATION_BODY = {
    "id": STATION,
    "organizationId": ORG,
    "callLetters": "CPHFM",
    "name": "CPH FM",
    "website": None,
    "address": None,
    "timeZone": "Europe/Copenhagen",
    "locale": "da-DK",
    "version": 1,
    "createdAtMs": 1,
    "updatedAtMs": 1,
}


def problem(status: int, code: str) -> dict[str, Any]:
    return {"type": f"https://developer.sagamento.com/problems/{code}", "title": code, "status": status, "code": code}


class Fake:
    def __init__(self, replies: list[Any]) -> None:
        self.replies = replies
        self.seen: list[httpx2.Request] = []

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.seen.append(request)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        status, body, headers = (reply + ({},))[:3] if len(reply) == 2 else reply
        kind = "application/problem+json" if status >= 400 else "application/json"
        return httpx2.Response(status, json=body, headers={"Content-Type": kind, **headers})


def client(replies: list[Any], token: Any = "t0k3n") -> tuple[Sagamento, Fake]:
    fake = Fake(replies)
    return Sagamento(token=token, retry=NO_WAIT, transport=httpx2.MockTransport(fake)), fake


def test_gets_one_resource_signed_in() -> None:
    api, fake = client([(200, STATION_BODY)])
    station = api.stations.get(STATION)
    assert station.name == "CPH FM"
    assert fake.seen[0].method == "GET"
    assert fake.seen[0].url.path == f"/v1/stations/{STATION}"
    assert fake.seen[0].headers["Authorization"] == "Bearer t0k3n"


def test_asks_the_token_function_on_every_call() -> None:
    tokens = iter(["t1", "t2"])
    api, fake = client([(200, STATION_BODY), (200, STATION_BODY)], token=lambda: next(tokens))
    api.stations.get(STATION)
    api.stations.get(STATION)
    assert [r.headers["Authorization"] for r in fake.seen] == ["Bearer t1", "Bearer t2"]


def test_nests_a_child_collection_under_its_parent() -> None:
    api, fake = client([(200, {"actions": ["station.read"]})])
    assert api.stations.allowed_actions.get(STATION).actions == ["station.read"]
    assert fake.seen[0].url.path == f"/v1/stations/{STATION}/allowed-actions"


def test_takes_a_body_as_a_dict() -> None:
    api, fake = client([(200, STATION_BODY)])
    api.stations.update(STATION, {"name": "CPH FM"})
    assert json.loads(fake.seen[0].content) == {"name": "CPH FM"}


def test_repeats_a_write_with_the_same_idempotency_key() -> None:
    api, fake = client(
        [
            (503, problem(503, "internal")),
            httpx2.ConnectError("down"),
            (409, problem(409, "request-in-progress")),
            (200, STATION_BODY),
        ]
    )
    assert api.stations.update(STATION, {"name": "CPH FM"}).name == "CPH FM"
    keys = {r.headers["Idempotency-Key"] for r in fake.seen}
    assert len(fake.seen) == 4 and len(keys) == 1


def test_gives_each_call_its_own_key() -> None:
    org = {"id": ORG, "name": "A", "website": None, "address": None, "version": 1, "createdAtMs": 1, "updatedAtMs": 1}
    api, fake = client([(201, org), (201, org)])
    api.organizations.create({"name": "A"})
    api.organizations.create({"name": "B"})
    assert fake.seen[0].headers["Idempotency-Key"] != fake.seen[1].headers["Idempotency-Key"]


def test_stops_after_the_policys_retries() -> None:
    api, fake = client([(429, problem(429, "rate-limited"), {"Retry-After": "0"})] * 4)
    with pytest.raises(SagamentoError) as error:
        api.stations.get(STATION)
    assert (error.value.status, error.value.code) == (429, "rate-limited")
    assert len(fake.seen) == 4


def test_never_retries_an_answer_that_wont_change() -> None:
    api, fake = client([(409, problem(409, "conflict"), {"Request-Id": "req-1"})])
    with pytest.raises(SagamentoError) as error:
        api.stations.update(STATION, {"callLetters": "CPHFM"})
    assert (error.value.code, error.value.request_id) == ("conflict", "req-1")
    assert len(fake.seen) == 1


def test_follows_next_cursor_page_by_page() -> None:
    second = "0190a0b0-0000-7000-8000-00000000000b"
    api, fake = client(
        [
            (200, {"items": [STATION_BODY, STATION_BODY], "nextCursor": second}),
            (200, {"items": [STATION_BODY], "nextCursor": None}),
        ]
    )
    assert len(list(api.organizations.stations.list(ORG, call_letters="CPHFM"))) == 3
    assert "cursor" not in fake.seen[0].url.params
    assert fake.seen[1].url.params["cursor"] == second
    assert all(r.url.params["callLetters"] == "CPHFM" for r in fake.seen)


def test_async_client_pages_and_retries() -> None:
    fake = Fake(
        [
            (503, problem(503, "internal")),
            (200, {"items": [STATION_BODY], "nextCursor": None}),
        ]
    )

    async def run() -> int:
        api = AsyncSagamento(token="t", retry=NO_WAIT, transport=httpx2.MockTransport(fake))
        return len([s async for s in api.me.stations.list()])

    assert asyncio.run(run()) == 1
    assert len(fake.seen) == 2


def test_models_are_only_the_apis_data_types() -> None:
    """platform-api api-0005: every exported model is a schema the specs name,
    never one the generator makes for its own wiring."""
    import sagamento.models as models

    for name in models.__all__:
        assert getattr(models, name).__module__.startswith("sagamento._generated.models.")
    assert "Station" in models.__all__
    assert not [n for n in models.__all__ if n.endswith(("Response", "Data")) or "Type" in n or n[-1].isdigit()]
