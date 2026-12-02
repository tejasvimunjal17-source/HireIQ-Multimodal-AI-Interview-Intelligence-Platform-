"""Rubric editor (final-stage milestone): pure logic, no database and no web framework. Runs offline.

Proves: the editor uses the real loader rules; a rubric that is saved is a rubric the evaluation pipeline can load;
edits are atomic, versioned and archived; bad names / invalid text can never reach the disk."""

import copy
import json
import os

import pytest
import yaml
from pydantic import ValidationError

from app.core.config import DEFAULT_RUBRICS_DIR
from app.schemas.question_bank import (
    RubricCreateRequest, RubricSource, RubricUpdateRequest, RubricValidateRequest, RubricValidation,
)
from app.services.evaluation.pipeline import evaluate_transcript
from app.services.evaluation.providers import ProviderOutput
from app.services.rubrics import editor
from app.services.rubrics.catalog import list_rubric_names, validate_rubrics_dir
from app.services.rubrics.editor import RubricEditError, describe_for_editor, rename_in_source, save_rubric, validate_source
from app.services.rubrics.loader import load_rubric
from tests.evaluation_samples import TECHNICAL_QUESTION, TECHNICAL_TRANSCRIPT, valid_response

DEFAULT_TEXT = (DEFAULT_RUBRICS_DIR / "default.yaml").read_text(encoding="utf-8")


def variant(name="mine", version=1, mutate=None):
    data = yaml.safe_load(DEFAULT_TEXT)
    data["name"], data["version"] = name, version
    if mutate:
        mutate(data)
    return yaml.safe_dump(data, sort_keys=False)


# ---------------------------------------------------------------- validation (dry run)
def test_shipped_default_rubric_validates_and_is_described_with_weight_totals():
    check = validate_source(DEFAULT_TEXT, expected_name="default")
    assert check.valid and check.problems == []
    info = describe_for_editor(check.rubric)
    assert set(info["rubric_keys"]) == {"behavioral", "technical"}
    for block in info["rubric_keys"].values():
        assert block["weight_total"] == pytest.approx(1.0) and block["criteria"]
        assert {"key", "name", "description", "weight", "band_count"} <= set(block["criteria"][0])
    RubricValidation(valid=True, **info)  # the API response model accepts it


def test_bad_weights_are_reported_with_location_and_never_normalised():
    def skew(d):
        d["question_types"]["technical"]["criteria"][0]["weight"] = 0.9
    check = validate_source(variant(mutate=skew), expected_name="mine")
    assert not check.valid and check.rubric is None
    assert any("question_types.technical" in p and "sum to 1.0" in p for p in check.problems)


@pytest.mark.parametrize("text,fragment", [
    ("", "empty"), ("   \n", "empty"), ("- a\n- b", "mapping"), ("a: [1", "not valid YAML"),
    ("name: x\nname: y", "duplicate key"), ("name: mine", "problem"),
])
def test_invalid_text_gives_problems_and_never_raises(text, fragment):
    check = validate_source(text, expected_name="mine")
    assert not check.valid and check.problems
    if fragment != "problem":
        assert fragment in " ".join(check.problems)


def test_python_objects_in_yaml_are_not_executed():
    check = validate_source("name: !!python/object/apply:os.system ['echo pwned']", expected_name="mine")
    assert not check.valid


def test_size_limit_and_name_mismatch():
    assert not validate_source("x: " + "a" * 300_000).valid
    check = validate_source(variant(name="other"), expected_name="mine")
    assert not check.valid and "must equal the file name" in check.problems[0]


def test_problem_text_never_echoes_submitted_secret_values():
    secret = "SUPER-SECRET-VALUE-123"
    check = validate_source(f"name: mine\nversion: 1\ndescription: {secret}\nbogus_field: {secret}\n", expected_name="mine")
    assert not check.valid and secret not in " ".join(check.problems)


# ---------------------------------------------------------------- names
@pytest.mark.parametrize("bad", ["../x", "a/b", "A", "", "x" * 65, "a.b", "-x", "x y", "default.yaml", "\x00"])
def test_unsafe_names_are_refused_before_any_file_access(bad, tmp_path):
    with pytest.raises(RubricEditError) as info:
        save_rubric(bad, variant(), tmp_path, create=True)
    assert info.value.code == "bad_name" and list(tmp_path.iterdir()) == []
    with pytest.raises(RubricEditError):
        editor.read_source(bad, tmp_path)


# ---------------------------------------------------------------- create / update
def test_create_writes_a_rubric_the_real_loader_and_catalog_accept(tmp_path):
    saved = save_rubric("mine", variant(), tmp_path, create=True)
    assert saved.name == "mine" and saved.version == 1
    assert load_rubric("mine", tmp_path).version == 1
    assert [r.valid for r in validate_rubrics_dir(tmp_path)] == [True]
    assert editor.read_source("mine", tmp_path) == variant()
    assert sorted(p.name for p in tmp_path.iterdir()) == ["mine.yaml"]  # no temp file left behind


def test_create_never_overwrites(tmp_path):
    save_rubric("mine", variant(), tmp_path, create=True)
    with pytest.raises(RubricEditError) as info:
        save_rubric("mine", variant(version=5), tmp_path, create=True)
    assert info.value.code == "exists" and load_rubric("mine", tmp_path).version == 1


def test_invalid_rubric_is_never_written(tmp_path):
    with pytest.raises(RubricEditError) as info:
        save_rubric("mine", "name: mine", tmp_path, create=True)
    assert info.value.code == "invalid" and info.value.problems and list(tmp_path.iterdir()) == []


def test_update_requires_higher_version_and_archives_the_previous_file(tmp_path):
    save_rubric("mine", variant(), tmp_path, create=True)
    for same in (1, 0):
        with pytest.raises(RubricEditError) as info:
            save_rubric("mine", variant(version=same) if same else variant(version=1), tmp_path, create=False)
        assert info.value.code == "version"
    save_rubric("mine", variant(version=2, mutate=lambda d: d.update(description="Second edition of the rubric.")), tmp_path, create=False)
    assert load_rubric("mine", tmp_path).version == 2
    archived = tmp_path / ".history" / "mine.v1.yaml"
    assert archived.read_text(encoding="utf-8") == variant()  # the old text is preserved byte for byte
    assert list_rubric_names(tmp_path) == ["mine"]  # history is not listed as a rubric
    assert [r.name for r in validate_rubrics_dir(tmp_path)] == ["mine"]


def test_update_of_missing_rubric_is_not_found(tmp_path):
    with pytest.raises(RubricEditError) as info:
        save_rubric("ghost", variant(name="ghost"), tmp_path, create=False)
    assert info.value.code == "not_found"


def test_a_broken_existing_file_can_be_repaired_with_any_valid_version(tmp_path):
    (tmp_path / "mine.yaml").write_text("not: [valid", encoding="utf-8")
    save_rubric("mine", variant(), tmp_path, create=False)
    assert load_rubric("mine", tmp_path).version == 1
    assert any(p.name.startswith("mine.invalid-") for p in (tmp_path / ".history").iterdir())  # the broken file is kept


def test_failed_write_leaves_the_old_file_untouched_and_no_temp_file(tmp_path, monkeypatch):
    save_rubric("mine", variant(), tmp_path, create=True)
    before = (tmp_path / "mine.yaml").read_bytes()

    def boom(*args, **kwargs):
        raise OSError("disk full")
    monkeypatch.setattr(os, "replace", boom)
    with pytest.raises(RubricEditError) as info:
        save_rubric("mine", variant(version=2), tmp_path, create=False)
    assert info.value.code == "not_writable"
    assert (tmp_path / "mine.yaml").read_bytes() == before
    assert not [p for p in tmp_path.iterdir() if p.suffix == ".tmp"]


def test_unwritable_folder_is_reported_not_crashed(tmp_path):
    blocker = tmp_path / "file-not-folder"
    blocker.write_text("x")
    with pytest.raises(RubricEditError) as info:
        save_rubric("mine", variant(), blocker, create=True)  # mkdir on a file path fails
    assert info.value.code == "not_writable"


def test_rename_helper_makes_a_valid_copy_at_version_one():
    text = rename_in_source(variant(name="default", version=7), "copy-1")
    check = validate_source(text, expected_name="copy-1")
    assert check.valid and check.rubric.version == 1


# ---------------------------------------------------------------- scoring logic is unchanged and uses the saved YAML
class _Scripted:
    name, model = "scripted", "scripted-1"

    def __init__(self, scores_by_key):
        self.scores_by_key = scores_by_key

    def evaluate(self, prompt):
        body = valid_response()
        for item in body["criteria_scores"]:
            item["score"] = self.scores_by_key[item["criterion_key"]]
        return ProviderOutput(raw_text=json.dumps(body), provider=self.name, model=self.model)


def _percent(tmp_path, name):
    rubric = load_rubric(name, tmp_path)
    keys = [c.key for c in rubric.for_key("technical").criteria]
    scores = {k: s for k, s in zip(keys, (10, 0, 5, 5))}
    result = evaluate_transcript(
        provider=_Scripted(scores), rubrics_dir=tmp_path, rubric_name=name, question_text=TECHNICAL_QUESTION,
        question_type="technical", rubric_key="technical", transcript=TECHNICAL_TRANSCRIPT,
    )
    return float(result.fields["overall_score"]), [c.weight for c in rubric.for_key("technical").criteria]


def test_edited_weights_change_the_platform_computed_score_exactly_as_the_yaml_says(tmp_path):
    save_rubric("base", variant(name="base"), tmp_path, create=True)

    def reweight(d):
        for crit, weight in zip(d["question_types"]["technical"]["criteria"], (0.7, 0.1, 0.1, 0.1)):
            crit["weight"] = weight
    save_rubric("heavy", variant(name="heavy", mutate=reweight), tmp_path, create=True)
    base_score, base_w = _percent(tmp_path, "base")
    heavy_score, heavy_w = _percent(tmp_path, "heavy")
    assert base_score == pytest.approx(100 * (10 * base_w[0] + 0 * base_w[1] + 5 * base_w[2] + 5 * base_w[3]) / 10)
    assert heavy_score == pytest.approx(100 * (10 * 0.7 + 0 + 5 * 0.1 + 5 * 0.1) / 10)
    assert heavy_score != pytest.approx(base_score)


# ---------------------------------------------------------------- request/response schemas
def test_request_schemas_are_strict():
    assert RubricValidateRequest(source="x").expected_name is None
    for bad in ({"source": "x", "extra": 1}, {"source": "x", "expected_name": "../x"}, {"source": "x" * 262_145}):
        with pytest.raises(ValidationError):
            RubricValidateRequest(**bad)
    with pytest.raises(ValidationError):
        RubricCreateRequest(name="Bad Name", source="x")
    with pytest.raises(ValidationError):
        RubricUpdateRequest(source="x", name="other")
    RubricSource(valid=False, problems=["p"], source="raw")
