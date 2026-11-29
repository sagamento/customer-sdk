"""The one error the SDK raises for an API answer (platform ADR 0089 D13):
the Problem Details body (ADR 0077 D9) and the request ID. Act on `code`,
never on the wording."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Any


class SagamentoError(Exception):
    def __init__(
        self,
        *,
        status: int,
        code: str,
        title: str,
        detail: str | None = None,
        type: str | None = None,
        errors: Sequence[Mapping[str, Any]] = (),
        request_id: str | None = None,
    ) -> None:
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.type = type
        self.errors = tuple(errors)
        self.request_id = request_id
        suffix = f" (request {request_id})" if request_id else ""
        super().__init__(f"{status} {code}: {detail or title}{suffix}")

    @classmethod
    def from_response(cls, status: int, content: bytes, headers: Mapping[str, str]) -> SagamentoError:
        try:
            body: Any = json.loads(content) if content else {}
        except ValueError:
            body = content.decode("utf-8", "replace")
        problem: Mapping[str, Any] = body if isinstance(body, Mapping) else {}

        def text(key: str) -> str | None:
            value = problem.get(key)
            return value if isinstance(value, str) else None

        errors = problem.get("errors")
        return cls(
            status=status,
            code=text("code") or "unexpected-response",
            title=text("title") or f"HTTP {status}",
            detail=text("detail") or (body if isinstance(body, str) and body else None),
            type=text("type"),
            errors=errors if isinstance(errors, list) else (),
            request_id=headers.get("Request-Id") or text("instance"),
        )
