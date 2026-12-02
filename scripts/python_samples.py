"""Writes each operation's Python sample (platform-api api-0006 D5).

    python scripts/python_samples.py build

Reads build/samples.python.json, which pipeline/src/samples.ts writes: each
operation's call, and its body as the team's example JSON. The body becomes
the SDK's own typed class by that class's own from_dict, so the Python
generator decides every attribute name and type, and nothing here repeats
its rules. Writes build/samples/python/<operationId>.py and each sample's
`python` into build/samples.json. Run with the SDK being released importable
(PYTHONPATH=python/src, or its wheel installed).
"""

from __future__ import annotations

import datetime
import enum
import json
import sys
import uuid
from pathlib import Path
from typing import Any

import attrs

import sagamento.models
from sagamento._generated.types import Unset

TOKEN = "SAGAMENTO_TOKEN"


class SampleError(Exception):
    pass


class Writer:
    """Writes a value as Python code, collecting what it must import."""

    def __init__(self, where: str) -> None:
        self.where = where
        self.models: set[str] = set()
        self.stdlib: set[str] = set()

    def value(self, value: Any, depth: int) -> str:
        pad = "    " * (depth + 1)
        end = "    " * depth
        if value is None or isinstance(value, (bool, int, float)):
            return repr(value)
        if isinstance(value, str):
            return json.dumps(value, ensure_ascii=False)
        if isinstance(value, enum.Enum):
            return f"{self.model(type(value))}.{value.name}"
        if isinstance(value, uuid.UUID):
            self.stdlib.add("from uuid import UUID")
            return f'UUID("{value}")'
        if isinstance(value, datetime.datetime):
            self.stdlib.add("from datetime import datetime")
            return f'datetime.fromisoformat("{value.isoformat()}")'
        if isinstance(value, datetime.date):
            self.stdlib.add("from datetime import date")
            return f'date.fromisoformat("{value.isoformat()}")'
        if isinstance(value, list):
            if not value:
                return "[]"
            return "[\n" + "".join(f"{pad}{self.value(v, depth + 1)},\n" for v in value) + f"{end}]"
        if isinstance(value, dict):
            if not value:
                return "{}"
            return "{\n" + "".join(f"{pad}{json.dumps(k)}: {self.value(v, depth + 1)},\n" for k, v in value.items()) + f"{end}}}"
        if attrs.has(type(value)):
            fields = [(f.name, getattr(value, f.name)) for f in attrs.fields(type(value)) if f.init]
            given = [(name, v) for name, v in fields if not isinstance(v, Unset)]
            name = self.model(type(value))
            if not given:
                return f"{name}()"
            return f"{name}(\n" + "".join(f"{pad}{k}={self.value(v, depth + 1)},\n" for k, v in given) + f"{end})"
        raise SampleError(f"{self.where}: the SDK has no way to write {type(value).__name__}")

    def model(self, cls: type) -> str:
        if getattr(sagamento.models, cls.__name__, None) is not cls:
            raise SampleError(f"{self.where}: {cls.__name__} isn't one of the API's data types (sagamento.models); name it in the spec")
        self.models.add(cls.__name__)
        return cls.__name__


def sample(call: dict[str, Any]) -> str:
    where = f"{call['operationId']} (python)"
    out = Writer(where)
    args = [out.value(v, 0) for v in call["path"]]
    args += [f"{name}={out.value(v, 0)}" for name, v in call["query"]]
    if call.get("bodyType") is not None:
        cls = getattr(sagamento.models, call["bodyType"], None)
        if cls is None:
            raise SampleError(f"{where}: its body type {call['bodyType']} isn't in sagamento.models")
        body = cls.from_dict(call["body"])
        if body.to_dict() != call["body"]:
            raise SampleError(f"{where}: {call['bodyType']} can't hold the example exactly: it has fields or values its type doesn't")
        args.append(out.value(body, 0))
    method = f"{call['chain']}.{call['verb']}({', '.join(args)})"

    head = ["import os"]
    head += sorted(out.stdlib)
    head += ["", "from sagamento import Sagamento"]
    if out.models:
        head.append(f"from sagamento.models import {', '.join(sorted(out.models))}")
    head += ["", f'api = Sagamento(token=os.environ["{TOKEN}"])', ""]
    if call["verb"] == "list":
        body = [f"for {call['result']} in {method}:", f"    print({call['result']})"]
    elif call.get("result") is None:
        body = [method]
    else:
        body = [f"{call['result']} = {method}"]
    return "\n".join(head + body) + "\n"


def main(build: Path) -> int:
    calls = json.loads((build / "samples.python.json").read_text())
    samples = json.loads((build / "samples.json").read_text())
    written: dict[str, str] = {}
    problems: list[str] = []
    for call in calls:
        try:
            written[call["operationId"]] = sample(call)
        except SampleError as error:
            problems.append(str(error))
    if problems:
        print("the Python samples can't be written:\n" + "\n".join(problems), file=sys.stderr)
        return 1
    folder = build / "samples" / "python"
    folder.mkdir(parents=True, exist_ok=True)
    for s in samples:
        s["python"] = written[s["operationId"]]
        (folder / f"{s['operationId']}.py").write_text(s["python"])
    (build / "samples.json").write_text(json.dumps(samples, indent=2, ensure_ascii=False) + "\n")
    print(f"wrote {len(written)} Python samples")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
