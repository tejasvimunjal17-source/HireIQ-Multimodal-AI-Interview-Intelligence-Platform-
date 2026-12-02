"""Rubric editor service layer: no database, no web framework, so it is unit-testable anywhere.

The routes (app/api/routes/question_bank.py) add the two database-backed facts (usage counts) and translate
`RubricServiceError.status` into an HTTP response. Rules for saving live in app/services/rubrics/editor.py."""

import logging
from pathlib import Path

from app.schemas.question_bank import RubricSource, RubricUsage, RubricValidation
from app.services.rubrics import editor

logger = logging.getLogger(__name__)

# Editor error code -> HTTP status.
EDIT_ERROR_STATUS = {"invalid": 422, "bad_name": 422, "exists": 409, "version": 409, "not_found": 404, "not_writable": 503}
DISABLED_STATUS = 403
DISABLED_MESSAGE = "Rubric editing is disabled on this server (RUBRIC_EDITING_ENABLED=false)."


class RubricServiceError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _from_edit_error(error: editor.RubricEditError) -> RubricServiceError:
    return RubricServiceError(EDIT_ERROR_STATUS.get(error.code, 400), "; ".join(error.problems)[:1000])


def _validation(check: editor.RubricCheck) -> RubricValidation:
    if check.valid and check.rubric is not None:
        return RubricValidation(valid=True, **editor.describe_for_editor(check.rubric))
    return RubricValidation(valid=False, problems=check.problems)


def validate_rubric_source(source: str, expected_name: str | None) -> RubricValidation:
    """Dry run: nothing is written. Uses the same loader rules as the evaluation pipeline."""
    return _validation(editor.validate_source(source, expected_name))


def get_rubric_source(name: str, rubrics_dir: Path, editing_enabled: bool, usage: RubricUsage | None) -> RubricSource:
    """YAML text + validation + usage. A broken file is still returned (valid=False) so it can be repaired."""
    try:
        text = editor.read_source(name, rubrics_dir)
    except editor.RubricEditError as exc:
        raise _from_edit_error(exc) from None
    validation = _validation(editor.validate_source(text, expected_name=name))
    return RubricSource(**validation.model_dump(), source=text, usage=usage, editing_enabled=editing_enabled)


def save_rubric_source(
    name: str, source: str, rubrics_dir: Path, *, create: bool, editing_enabled: bool, usage: RubricUsage | None,
) -> RubricSource:
    if not editing_enabled:
        raise RubricServiceError(DISABLED_STATUS, DISABLED_MESSAGE)
    try:
        rubric = editor.save_rubric(name, source, rubrics_dir, create=create)
    except editor.RubricEditError as exc:
        raise _from_edit_error(exc) from None
    logger.info("Rubric %s name=%s version=%s", "created" if create else "updated", name, rubric.version)  # never the content
    validation = _validation(editor.RubricCheck(True, [], rubric))
    return RubricSource(**validation.model_dump(), source=source, usage=usage, editing_enabled=True)
