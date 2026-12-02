"""Rubric editor service layer + route wiring. Pure Python: runs without a database or FastAPI.

The HTTP layer itself (status codes on the wire, the token dependency, the SQL usage counts) is covered by
tests/test_rubric_editor_api.py, which needs SQLAlchemy + FastAPI and is NOT executed in the offline build sandbox."""

import ast
from pathlib import Path

import pytest
import yaml

from app.core.config import DEFAULT_RUBRICS_DIR
from app.schemas.question_bank import RubricUsage
from app.services import rubric_service
from app.services.rubric_service import EDIT_ERROR_STATUS, RubricServiceError

SRC = (DEFAULT_RUBRICS_DIR / "default.yaml").read_text(encoding="utf-8")


def text(name="mine", version=1):
    data = yaml.safe_load(SRC)
    data["name"], data["version"] = name, version
    return yaml.safe_dump(data, sort_keys=False)


USAGE = RubricUsage(interviews=2, sessions=5)


def test_validate_is_a_dry_run_and_reports_problems(tmp_path):
    ok = rubric_service.validate_rubric_source(text(), "mine")
    assert ok.valid and ok.problems == [] and set(ok.rubric_keys) == {"behavioral", "technical"}
    bad = rubric_service.validate_rubric_source("name: mine", "mine")
    assert not bad.valid and bad.problems and bad.rubric_keys == {}
    assert list(tmp_path.iterdir()) == []


def test_get_returns_source_validation_usage_and_flag():
    got = rubric_service.get_rubric_source("default", DEFAULT_RUBRICS_DIR, True, USAGE)
    assert got.valid and got.source == SRC and got.usage == USAGE and got.editing_enabled is True
    assert got.rubric_keys["technical"].weight_total == pytest.approx(1.0)
    assert rubric_service.get_rubric_source("default", DEFAULT_RUBRICS_DIR, False, None).editing_enabled is False


def test_get_unknown_or_unsafe_names_map_to_404_and_422():
    with pytest.raises(RubricServiceError) as missing:
        rubric_service.get_rubric_source("ghost", DEFAULT_RUBRICS_DIR, True, None)
    assert missing.value.status == 404
    with pytest.raises(RubricServiceError) as unsafe:
        rubric_service.get_rubric_source("../etc", DEFAULT_RUBRICS_DIR, True, None)
    assert unsafe.value.status == 422


def test_broken_file_is_returned_for_repair_not_an_error(tmp_path):
    (tmp_path / "broken.yaml").write_text("a: [1", encoding="utf-8")
    got = rubric_service.get_rubric_source("broken", tmp_path, True, None)
    assert got.valid is False and got.source == "a: [1" and got.problems


def test_create_update_flow_and_status_codes(tmp_path):
    created = rubric_service.save_rubric_source("mine", text(), tmp_path, create=True, editing_enabled=True, usage=None)
    assert created.valid and created.version == 1 and created.source == text() and (tmp_path / "mine.yaml").is_file()
    cases = [
        (dict(name="mine", source=text(), create=True), 409),            # exists
        (dict(name="mine", source=text(version=1), create=False), 409),  # version not raised
        (dict(name="ghost", source=text("ghost"), create=False), 404),   # not found
        (dict(name="mine", source="name: mine", create=False), 422),     # invalid
        (dict(name="other", source=text("mine", 3), create=True), 422),  # name mismatch
        (dict(name="Bad Name", source=text(), create=True), 422),        # unsafe name
    ]
    for kwargs, status in cases:
        with pytest.raises(RubricServiceError) as info:
            rubric_service.save_rubric_source(kwargs["name"], kwargs["source"], tmp_path, create=kwargs["create"], editing_enabled=True, usage=None)
        assert info.value.status == status, kwargs
    updated = rubric_service.save_rubric_source("mine", text("mine", 2), tmp_path, create=False, editing_enabled=True, usage=USAGE)
    assert updated.version == 2 and updated.usage == USAGE
    assert (tmp_path / ".history" / "mine.v1.yaml").is_file()


def test_disabled_editing_is_403_and_writes_nothing(tmp_path):
    with pytest.raises(RubricServiceError) as info:
        rubric_service.save_rubric_source("mine", text(), tmp_path, create=True, editing_enabled=False, usage=None)
    assert info.value.status == 403 and "RUBRIC_EDITING_ENABLED" in info.value.detail and list(tmp_path.iterdir()) == []
    # read-only mode still allows viewing and validating
    assert rubric_service.validate_rubric_source(text(), "mine").valid


def test_unwritable_folder_is_503(tmp_path):
    blocker = tmp_path / "a-file"
    blocker.write_text("x")
    with pytest.raises(RubricServiceError) as info:
        rubric_service.save_rubric_source("mine", text(), blocker, create=True, editing_enabled=True, usage=None)
    assert info.value.status == 503


def test_error_text_never_contains_submitted_content(tmp_path):
    secret = "TOP-SECRET-MARKER-42"
    with pytest.raises(RubricServiceError) as info:
        rubric_service.save_rubric_source("mine", f"name: mine\nversion: 1\ndescription: {secret}\nbogus: {secret}\n", tmp_path, create=True, editing_enabled=True, usage=None)
    assert secret not in info.value.detail


def test_every_edit_error_code_has_a_status():
    assert set(EDIT_ERROR_STATUS) == {"invalid", "bad_name", "exists", "version", "not_found", "not_writable"}


# ---------------------------------------------------------------- route wiring (static: reads the source, imports nothing)
ROUTES = Path(__file__).resolve().parents[1] / "app" / "api" / "routes" / "question_bank.py"


def _routes():
    found = {}
    for node in ast.parse(ROUTES.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.FunctionDef):
            for dec in node.decorator_list:
                if isinstance(dec, ast.Call) and isinstance(dec.func, ast.Attribute) and dec.func.attr in {"get", "post", "put"}:
                    found[(dec.func.attr.upper(), dec.args[0].value)] = node.name
    return found


def test_new_routes_exist_on_the_token_protected_router():
    routes = _routes()
    for key in [("POST", "/rubrics/validate"), ("GET", "/rubrics/{name}"), ("POST", "/rubrics"), ("PUT", "/rubrics/{name}"), ("GET", "/interviews")]:
        assert key in routes, key
    source = ROUTES.read_text(encoding="utf-8")
    assert "dependencies=[Depends(require_report_access)]" in source  # one router-level dependency covers every route
    assert source.count("@router.") == source.count("@router.get") + source.count("@router.post") + source.count("@router.put")


def test_literal_route_is_declared_before_the_parameterised_one():
    source = ROUTES.read_text(encoding="utf-8")
    assert source.index('"/rubrics/validate"') < source.index('"/rubrics/{name}"')  # POST /rubrics/validate vs {name} (other verb, but keep the order explicit)
