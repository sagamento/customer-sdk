"""Compares the Python SDK's public surface between two releases, by griffe
(platform ADR 0089 D12).

    python-surface.py <old-src> <new-src>

Each folder holds a `sagamento` package: the last release's (unpacked from
its wheel) and this run's. Prints major (something removed or changed),
minor (something added) or none, then each change, one per line.
"""

from __future__ import annotations

import re
import sys
from collections.abc import Iterator

import griffe

ANSI = re.compile(r"\x1b\[[0-9;]*m")


def load(src: str) -> griffe.Module:
    return griffe.load(
        "sagamento",
        search_paths=[src],
        modules_collection=griffe.ModulesCollection(),
        resolve_aliases=True,
        resolve_external=False,
    )


def public(obj: griffe.Object | griffe.Alias, prefix: str = "") -> Iterator[str]:
    # griffe's own rule: __all__ where a module has one, otherwise no
    # leading underscore, and names merely imported from elsewhere are left out.
    for name, member in sorted(obj.members.items()):
        if not member.is_public:
            continue
        path = f"{prefix}{name}"
        yield path
        target = member.final_target if isinstance(member, griffe.Alias) else member
        if target.kind in (griffe.Kind.MODULE, griffe.Kind.CLASS):
            yield from public(target, f"{path}.")


def main(old_src: str, new_src: str) -> None:
    old, new = load(old_src), load(new_src)
    breakages = [ANSI.sub("", b.explain()) for b in griffe.find_breaking_changes(old, new)]
    old_paths, new_paths = set(public(old)), set(public(new))
    removed = sorted(old_paths - new_paths)
    added = sorted(new_paths - old_paths)
    print("major" if breakages or removed else "minor" if added else "none")
    for line in [*breakages, *(f"removed: {p}" for p in removed), *(f"added: {p}" for p in added)]:
        print(line)


if __name__ == "__main__":
    main(*sys.argv[1:])
