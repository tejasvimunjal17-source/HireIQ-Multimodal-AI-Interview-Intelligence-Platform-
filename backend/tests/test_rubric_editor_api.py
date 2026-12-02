"""Rubric editor + interview list over HTTP (needs SQLAlchemy and FastAPI; SQLite stand-in DB).

Written to run in CI; NOT executed in the offline build sandbox (those packages are not installed here)."""

import copy

import pytest
import yaml

from app.core.config import DEFAULT_RUBRICS_DIR, get_settings
from app.models import Interview
from tests.dashboard_builders import AUTH, TOKEN, make_session

BASE = "/api/question-bank"
DATA = yaml.safe_load((DEFAULT_RUBRICS_DIR / "default.yaml").read_text(encoding="utf-8"))


def text(name="mine", version=1, mutate=None):
    data = copy.deepcopy(DATA)
    data["name"], data["version"] = name, version
    if mutate:
        mutate(data)
    return yaml.safe_dump(data, sort_keys=False)


@pytest.fixture(autouse=True)
def token(monkeypatch):
    monkeypatch.setenv("REPORT_ACCESS_TOKEN", TOKEN)
    get_settings.cache_clear()


@pytest.fixture
def rubrics(tmp_path, monkeypatch):
    (tmp_path / "default.yaml").write_text(text("default"), encoding="utf-8")
    monkeypatch.setenv("RUBRICS_DIR", str(tmp_path))
    get_settings.cache_clear()
    return tmp_path


# ---------------------------------------------------------------- every new route needs the manager token
NEW_ROUTES = [
    ("get", f"{BASE}/rubrics/default", None), ("post", f"{BASE}/rubrics/validate", {"source": "x"}),
    ("post", f"{BASE}/rubrics", {"name": "x", "source": "x"}), ("put", f"{BASE}/rubrics/default", {"source": "x"}),
    ("get", f"{BASE}/interviews", None),
]


@pytest.mark.parametrize("method,path,body", NEW_ROUTES)
def test_new_routes_require_the_token_and_do_nothing_without_it(api_client, rubrics, method, path, body):
    before = sorted(p.name for p in rubrics.iterdir())
    for headers in ({}, {"Authorization": "Bearer wrong-token-wrong-token"}):
        response = getattr(api_client, method)(path, headers=headers, **({"json": body} if body is not None else {}))
        assert response.status_code == 401
    assert sorted(p.name for p in rubrics.iterdir()) == before


def test_routes_are_disabled_503_when_no_token_is_configured(api_client, rubrics, monkeypatch):
    monkeypatch.setenv("REPORT_ACCESS_TOKEN", "")
    get_settings.cache_clear()
    assert api_client.get(f"{BASE}/rubrics/default", headers=AUTH).status_code == 503


# ---------------------------------------------------------------- read + validate
def test_get_rubric_returns_yaml_criteria_weights_and_usage(api_client, rubrics):
    body = api_client.get(f"{BASE}/rubrics/default", headers=AUTH).json()
    assert body["valid"] and body["source"] == text("default") and body["editing_enabled"] is True
    assert body["rubric_keys"]["technical"]["weight_total"] == pytest.approx(1.0)
    assert body["usage"] == {"interviews": 0, "sessions": 0}


def test_get_unknown_and_unsafe_names(api_client, rubrics):
    assert api_client.get(f"{BASE}/rubrics/ghost", headers=AUTH).status_code == 404
    assert api_client.get(f"{BASE}/rubrics/Bad_Name", headers=AUTH).status_code == 422


def test_broken_file_can_still_be_opened_for_repair(api_client, rubrics):
    (rubrics / "broken.yaml").write_text("a: [1", encoding="utf-8")
    body = api_client.get(f"{BASE}/rubrics/broken", headers=AUTH).json()
    assert body["valid"] is False and body["source"] == "a: [1" and body["problems"]


def test_validate_is_a_dry_run(api_client, rubrics):
    good = api_client.post(f"{BASE}/rubrics/validate", json={"source": text("mine")}, headers=AUTH)
    assert good.status_code == 200 and good.json()["valid"] and not (rubrics / "mine.yaml").exists()
    bad = api_client.post(f"{BASE}/rubrics/validate", json={"source": "name: mine"}, headers=AUTH).json()
    assert bad["valid"] is False and bad["problems"]


# ---------------------------------------------------------------- create / update
def test_create_then_update_flow_with_history(api_client, rubrics):
    created = api_client.post(f"{BASE}/rubrics", json={"name": "mine", "source": text("mine")}, headers=AUTH)
    assert created.status_code == 201 and created.json()["version"] == 1 and (rubrics / "mine.yaml").is_file()
    assert api_client.post(f"{BASE}/rubrics", json={"name": "mine", "source": text("mine")}, headers=AUTH).status_code == 409
    assert api_client.put(f"{BASE}/rubrics/mine", json={"source": text("mine", 1)}, headers=AUTH).status_code == 409
    ok = api_client.put(f"{BASE}/rubrics/mine", json={"source": text("mine", 2)}, headers=AUTH)
    assert ok.status_code == 200 and ok.json()["version"] == 2 and (rubrics / ".history" / "mine.v1.yaml").is_file()
    names = [r["name"] for r in api_client.get(f"{BASE}/rubrics", headers=AUTH).json()]
    assert names == ["default", "mine"]


def test_invalid_or_mismatched_rubrics_are_422_and_not_written(api_client, rubrics):
    bad = api_client.post(f"{BASE}/rubrics", json={"name": "mine", "source": "name: mine"}, headers=AUTH)
    assert bad.status_code == 422
    mismatch = api_client.post(f"{BASE}/rubrics", json={"name": "mine", "source": text("other")}, headers=AUTH)
    assert mismatch.status_code == 422 and "must equal the file name" in mismatch.json()["detail"]
    assert sorted(p.name for p in rubrics.iterdir()) == ["default.yaml"]


def test_path_traversal_names_are_rejected(api_client, rubrics):
    for name in ("../evil", "a/b", ".hidden"):
        assert api_client.post(f"{BASE}/rubrics", json={"name": name, "source": text("x")}, headers=AUTH).status_code == 422


def test_editing_can_be_disabled(api_client, rubrics, monkeypatch):
    monkeypatch.setenv("RUBRIC_EDITING_ENABLED", "false")
    get_settings.cache_clear()
    assert api_client.get(f"{BASE}/rubrics/default", headers=AUTH).json()["editing_enabled"] is False
    assert api_client.post(f"{BASE}/rubrics/validate", json={"source": text()}, headers=AUTH).status_code == 200  # read-only is fine
    assert api_client.post(f"{BASE}/rubrics", json={"name": "mine", "source": text()}, headers=AUTH).status_code == 403
    assert api_client.put(f"{BASE}/rubrics/default", json={"source": text("default", 2)}, headers=AUTH).status_code == 403
    assert sorted(p.name for p in rubrics.iterdir()) == ["default.yaml"]


# ---------------------------------------------------------------- the saved rubric works with the existing interview/question API
def test_new_rubric_can_back_an_interview_and_questions_and_be_activated(api_client, rubrics):
    api_client.post(f"{BASE}/rubrics", json={"name": "mine", "source": text("mine")}, headers=AUTH)
    interview = api_client.post(f"{BASE}/interviews", json={"title": "Config test", "rubric_name": "mine", "interview_type": "technical"}, headers=AUTH)
    assert interview.status_code == 201
    iid = interview.json()["id"]
    question = api_client.post(f"{BASE}/interviews/{iid}/questions", headers=AUTH, json={
        "text": "Explain how a hash table handles collisions.", "question_type": "technical", "category": "data-structures", "difficulty": "medium"})
    assert question.status_code == 201
    assert api_client.put(f"{BASE}/interviews/{iid}/active", json={"active": True}, headers=AUTH).json()["is_active"] is True


def test_interview_list_includes_inactive_with_counts_and_usage_is_reported(api_client, rubrics, db_session):
    api_client.post(f"{BASE}/interviews", json={"title": "Alpha", "rubric_name": "default"}, headers=AUTH)
    listed = api_client.get(f"{BASE}/interviews", headers=AUTH).json()
    assert [i["title"] for i in listed] == ["Alpha"] and listed[0]["is_active"] is False
    assert listed[0]["question_count"] == 0 and listed[0]["session_count"] == 0
    interview = db_session.query(Interview).one()
    make_session(db_session, interview, name="Test Person")  # fictional candidate, no answers
    db_session.commit()
    assert api_client.get(f"{BASE}/rubrics/default", headers=AUTH).json()["usage"] == {"interviews": 1, "sessions": 1}
