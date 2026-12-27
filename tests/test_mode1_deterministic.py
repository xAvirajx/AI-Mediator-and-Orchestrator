from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from backend.app.main import app
from backend.app.mode1.deterministic import run_deterministic_checks
from backend.app.schemas import IntentSpec


def _make_spec(**overrides: object) -> IntentSpec:
    base: dict[str, object] = {
        "task_summary": "Verify deterministic output checks cleanly.",
        "strictness_mode": "strict_contract",
        "output_format": "python_code",
        "hard_constraints": ["Output valid Python code."],
        "deterministic_checks": ["python_monty"],
    }
    base.update(overrides)
    return IntentSpec.model_validate(base)


async def test_health_reports_monty_ready_true() -> None:
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/api/v1/health")
            assert resp.status_code == 200
            data = resp.json()
            assert data["monty_ready"] is True
            assert data["sqlite_wal"] is True


async def test_monty_passes_valid_typed_python() -> None:
    spec = _make_spec()
    draft = (
        "```python\n"
        "def add(a: int, b: int) -> int:\n"
        "    return a + b\n\n"
        "result: int = add(2, 3)\n"
        "assert result == 5\n"
        "```"
    )
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is True
    assert res.monty_sandbox_status == "passed"
    assert res.blocking_issues == []


async def test_monty_catches_syntax_error() -> None:
    spec = _make_spec()
    draft = "```python\ndef broken(:\n    return 1\n```"
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is False
    assert res.monty_sandbox_status == "failed"
    assert any(i.category == "code_syntax_or_type" and i.severity == "blocking" for i in res.issues)


async def test_monty_ty_catches_type_error() -> None:
    spec = _make_spec()
    draft = '```python\nx: int = "not-an-int"\n```'
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is False
    assert res.monty_sandbox_status == "failed"
    assert any(
        i.source == "pydantic_monty"
        and i.category == "code_syntax_or_type"
        and i.severity == "blocking"
        for i in res.issues
    )
    assert res.monty_diagnostics is not None
    assert "int" in res.monty_diagnostics


async def test_monty_catches_runtime_error() -> None:
    spec = _make_spec()
    draft = "```python\nvalue: int = 10 // 0\n```"
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is False
    assert res.monty_sandbox_status == "failed"
    assert any(
        i.source == "pydantic_monty"
        and i.category == "code_runtime_error"
        and i.severity == "blocking"
        for i in res.issues
    )
    assert res.monty_diagnostics is not None
    assert "ZeroDivisionError" in res.monty_diagnostics


async def test_monty_enforces_timeout_and_memory_limits() -> None:
    spec = _make_spec()
    loop_draft = "```python\nwhile True:\n    pass\n```"
    timeout_res = await run_deterministic_checks(loop_draft, spec, max_feed_duration_secs=0.2)
    assert timeout_res.passed is False
    assert timeout_res.monty_sandbox_status == "failed"
    assert timeout_res.monty_diagnostics is not None
    diag_l = timeout_res.monty_diagnostics.lower()
    assert "timeout" in diag_l or "limit" in diag_l

    mem_draft = "```python\ndata: list[int] = [i for i in range(100000)]\n```"
    mem_res = await run_deterministic_checks(mem_draft, spec, max_memory=100_000)
    assert mem_res.passed is False
    assert mem_res.monty_sandbox_status == "failed"
    assert mem_res.monty_diagnostics is not None
    assert "Memory" in mem_res.monty_diagnostics or "memory" in mem_res.monty_diagnostics.lower()


async def test_monty_skips_external_third_party_imports() -> None:
    spec = _make_spec()
    draft = "```python\nimport pandas as pd\ndf = pd.DataFrame({'a': [1, 2]})\n```"
    res = await run_deterministic_checks(draft, spec)
    assert res.monty_sandbox_status == "skipped_external_deps"
    assert res.passed is True
    assert res.monty_diagnostics is not None
    assert "pandas" in res.monty_diagnostics


@pytest.mark.parametrize(
    "draft,spec_overrides,expected_pass,expected_cat",
    [
        (
            '```json\n{"name": "ok", "count": 2}\n```',
            {
                "output_format": "json",
                "deterministic_checks": ["json_parse"],
                "expected_json_schema": {
                    "type": "object",
                    "required": ["name", "count"],
                    "properties": {"name": {"type": "string"}, "count": {"type": "integer"}},
                },
            },
            True,
            None,
        ),
        (
            '```json\n{"name": "ok"}\n```',
            {
                "output_format": "json",
                "deterministic_checks": ["json_parse"],
                "expected_json_schema": {
                    "type": "object",
                    "required": ["name", "count"],
                },
            },
            False,
            "format_invalid",
        ),
        (
            "word " * 40,
            {
                "output_format": "plain_text",
                "deterministic_checks": ["word_limit"],
                "max_words": 20,
            },
            False,
            "constraint_violation",
        ),
        (
            "See https://example.com/docs for details.",
            {
                "output_format": "markdown",
                "deterministic_checks": ["url_syntax"],
            },
            False,
            "placeholder_or_incomplete",
        ),
        (
            "| A | B |\n|---|---|\n| 1 |",
            {
                "output_format": "table",
                "deterministic_checks": ["regex_format"],
            },
            False,
            "format_invalid",
        ),
    ],
)
async def test_deterministic_non_code_checks(
    draft: str,
    spec_overrides: dict[str, object],
    expected_pass: bool,
    expected_cat: str | None,
) -> None:
    spec = _make_spec(**spec_overrides)
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is expected_pass
    if expected_cat is not None:
        assert any(i.category == expected_cat and i.severity == "blocking" for i in res.issues)


async def test_strip_filler_removes_wrapper_chatter() -> None:
    spec = _make_spec(
        strictness_mode="structured_analytical",
        output_format="markdown",
        deterministic_checks=["strip_filler"],
    )
    raw = "Sure! Here is the summary:\n\n- Use active voice.\n\nI hope this helps!"
    res = await run_deterministic_checks(raw, spec)
    assert res.passed is True
    assert "Sure!" not in res.cleaned_text
    assert "I hope this helps" not in res.cleaned_text
    assert "- Use active voice." in res.cleaned_text
