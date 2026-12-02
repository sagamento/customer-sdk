"""The Python samples (platform-api api-0006 D5): each body is the SDK's own
typed class, built by that class's from_dict, so the generator's names and
types are what the sample shows."""

import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("python_samples", Path(__file__).parents[2] / "scripts" / "python_samples.py")
assert spec and spec.loader
python_samples = importlib.util.module_from_spec(spec)
spec.loader.exec_module(python_samples)

ORG = "0193a5e2-4b1c-7d2e-8f3a-1b2c3d4e5f60"


def call(**overrides):
    base = {"operationId": "op", "chain": "api.books", "verb": "get", "path": [], "query": [], "bodyType": None, "body": None, "result": "book"}
    return {**base, **overrides}


def test_a_body_is_the_sdks_typed_class_with_its_own_names_and_types():
    text = python_samples.sample(call(
        verb="create",
        bodyType="NewBook",
        body={"libraryId": ORG, "isbn": "9788700000011", "name": "Harbour Tales", "timeZone": "Europe/Copenhagen", "locale": "da-DK",
              "address": {"addressLocality": "Copenhagen"}},
    ))
    assert "from uuid import UUID" in text
    assert "from sagamento.models import NewBook, PostalAddress" in text
    assert f'library_id=UUID("{ORG}")' in text
    assert 'isbn="9788700000011"' in text
    assert 'address=PostalAddress(\n        address_locality="Copenhagen",\n    ),' in text
    assert 'api = Sagamento(token=os.environ["SAGAMENTO_TOKEN"])' in text


def test_a_change_sends_only_its_fields_and_a_null_stays_null():
    text = python_samples.sample(call(verb="update", path=[ORG], bodyType="LibraryChanges", body={"name": "North", "website": None}, result="library"))
    assert f'library = api.books.update("{ORG}", LibraryChanges(\n    name="North",\n    website=None,\n))' in text
    assert "address=" not in text


def test_a_list_walks_every_result():
    text = python_samples.sample(call(chain="api.libraries.books", verb="list", path=[ORG]))
    assert f'for book in api.libraries.books.list("{ORG}"):\n    print(book)\n' in text


def test_a_field_the_type_doesnt_have_stops_it():
    with pytest.raises(python_samples.SampleError, match="can't hold the example exactly"):
        python_samples.sample(call(verb="create", bodyType="LibraryChanges", body={"nmae": "North"}))
