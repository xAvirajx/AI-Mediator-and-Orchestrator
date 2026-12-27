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


async def test_strip_filler_preserves_inline_prose_with_colon() -> None:
    spec = _make_spec(
        strictness_mode="structured_analytical",
        output_format="markdown",
        deterministic_checks=["strip_filler"],
    )
    raw = "Here's the catch: never run this in prod."
    res = await run_deterministic_checks(raw, spec)
    assert res.cleaned_text == raw


async def test_monty_skipped_external_deps_reports_na_not_pass() -> None:
    spec = _make_spec()
    draft = "```python\nimport pandas as pd\ndf = pd.DataFrame({'a': [1, 2]})\n```"
    res = await run_deterministic_checks(draft, spec)
    assert res.monty_sandbox_status == "skipped_external_deps"
    assert res.constraint_results["python_monty"] == "NA"


@pytest.mark.parametrize(
    "draft",
    [
        "```python3\nx: int = 1 // 0\n```",
        "~~~python\nx: int = 1 // 0\n~~~",
        "~~~py3\nx: int = 1 // 0\n~~~",
        "```python\nx: int = 1 // 0\n",
    ],
)
async def test_broadened_python_fence_regex_checks_variants(draft: str) -> None:
    spec = _make_spec()
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is False
    assert res.monty_sandbox_status == "failed"


async def test_monty_silences_sandbox_stdout(capsys: pytest.CaptureFixture[str]) -> None:
    import pydantic_monty as pm

    from backend.app.mode1.deterministic import _execute_in_pool

    captured_kwargs: dict[str, object] = {}

    class _SpySession:
        async def feed_run(self, code: str, **kwargs: object) -> None:
            captured_kwargs.update(kwargs)

    class _SpyCheckout:
        async def __aenter__(self) -> _SpySession:
            return _SpySession()

        async def __aexit__(self, *args: object) -> None:
            return None

    class _SpyPool:
        def checkout(self, **kwargs: object) -> _SpyCheckout:
            return _SpyCheckout()

    limits = pm.ResourceLimits(
        max_feed_duration_secs=0.5,
        max_memory=10_000_000,
        max_recursion_depth=50,
    )
    status, _diag, _issue = await _execute_in_pool(
        _SpyPool(), 'print("FORGED_SERVER_LOG_LINE")\n', limits=limits  # type: ignore[arg-type]
    )
    assert status == "passed"
    cb = captured_kwargs.get("print_callback")
    assert callable(cb)
    cb("FORGED_SERVER_LOG_LINE")
    assert "FORGED_SERVER_LOG_LINE" not in capsys.readouterr().out


async def test_monty_caps_asyncio_sleep_duration() -> None:
    spec = _make_spec()
    draft = (
        "```python\n"
        "import asyncio\n"
        "async def run() -> None:\n"
        "    await asyncio.sleep(5)\n"
        "asyncio.run(run())\n"
        "```"
    )
    res = await run_deterministic_checks(draft, spec, max_feed_duration_secs=0.2)
    assert res.passed is False
    assert res.monty_sandbox_status == "failed"
    assert res.monty_diagnostics is not None
    assert "sleep" in res.monty_diagnostics.lower() or "timeout" in res.monty_diagnostics.lower()


async def test_monty_infra_errors_propagate_instead_of_blaming_code() -> None:
    import pydantic_monty as pm

    from backend.app.mode1.deterministic import _execute_in_pool

    class _BrokenSession:
        async def feed_run(self, *args: object, **kwargs: object) -> None:
            async with pm.AsyncMonty(min_processes=5, max_processes=1):
                pass

    class _BrokenCheckout:
        async def __aenter__(self) -> _BrokenSession:
            return _BrokenSession()

        async def __aexit__(self, *args: object) -> None:
            return None

    class _BrokenPool:
        def checkout(self, **kwargs: object) -> _BrokenCheckout:
            return _BrokenCheckout()

    limits = pm.ResourceLimits(
        max_feed_duration_secs=0.5,
        max_total_sleep_secs=0.5,
        max_memory=10_000_000,
        max_recursion_depth=50,
    )
    with pytest.raises(pm.MontyConfigurationError, match="invalid pool size"):
        await _execute_in_pool(_BrokenPool(), "x = 1\n", limits=limits)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "draft",
    [
        '```python\nf = open("nope.txt")\n```',
        "```python\ndef gen():\n    yield 1\nlist(gen())\n```",
    ],
)
async def test_monty_sandbox_unsupported_valid_python_is_skipped(draft: str) -> None:
    spec = _make_spec()
    res = await run_deterministic_checks(draft, spec)
    assert res.passed is True
    assert res.monty_sandbox_status == "skipped_external_deps"
    assert res.constraint_results["python_monty"] == "NA"
    assert res.monty_diagnostics is not None
    assert "<sandbox-unsupported>" in res.monty_diagnostics


async def test_malformed_url_and_deep_json_do_not_crash() -> None:
    url_spec = _make_spec(
        output_format="markdown",
        deterministic_checks=["url_syntax"],
    )
    url_res = await run_deterministic_checks("Check http://[invalid-ipv6/path", url_spec)
    assert url_res.passed is False
    assert url_res.constraint_results["url_syntax"] == "FAIL"

    json_spec = _make_spec(
        output_format="json",
        deterministic_checks=["json_parse"],
    )
    deep_json = ("[" * 10000) + "1" + ("]" * 10000)
    json_res = await run_deterministic_checks(deep_json, json_spec)
    assert json_res.passed is False
    assert json_res.constraint_results["json_parse"] == "FAIL"
    assert any(len(i.explanation) <= 500 for i in json_res.issues)
