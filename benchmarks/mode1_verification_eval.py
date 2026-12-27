from __future__ import annotations

import asyncio
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.mode1.deterministic import (
    close_monty_pool,
    init_monty_pool,
    run_deterministic_checks,
)
from backend.app.schemas import IntentSpec


@dataclass(frozen=True)
class EvalCase:
    case_id: str
    expect_defect: bool
    intent_spec: IntentSpec
    draft: str


CASES: list[EvalCase] = [
    EvalCase(
        case_id="def_01_invalid_json",
        expect_defect=True,
        intent_spec=IntentSpec(
            task_summary="Return valid JSON status object.",
            strictness_mode="strict_contract",
            output_format="json",
            deterministic_checks=["json_parse"],
        ),
        draft='{"status": "ok", "count": }',
    ),
    EvalCase(
        case_id="def_02_missing_json_keys",
        expect_defect=True,
        intent_spec=IntentSpec(
            task_summary="Return JSON matching required schema keys.",
            strictness_mode="strict_contract",
            output_format="json",
            deterministic_checks=["json_parse"],
            expected_json_schema={
                "type": "object",
                "required": ["severity", "root_cause"],
            },
        ),
        draft='{"severity": "P1"}',
    ),
    EvalCase(
        case_id="def_03_python_syntax_error",
        expect_defect=True,
        intent_spec=IntentSpec(
            task_summary="Provide valid Python function syntax.",
            strictness_mode="strict_contract",
            output_format="python_code",
            deterministic_checks=["python_monty"],
        ),
        draft="```python\ndef add(a: int, b: int) -> int\n    return a + b\n```",
    ),
    EvalCase(
        case_id="def_04_python_runtime_error",
        expect_defect=True,
        intent_spec=IntentSpec(
            task_summary="Provide passing Python assertion.",
            strictness_mode="strict_contract",
            output_format="python_code",
            deterministic_checks=["python_monty"],
        ),
        draft=(
            "```python\n"
            "def double(x: int) -> int:\n"
            "    return x + 1\n"
            "assert double(3) == 6\n"
            "```"
        ),
    ),
    EvalCase(
        case_id="def_05_word_limit_exceeded",
        expect_defect=True,
        intent_spec=IntentSpec(
            task_summary="Keep output under 15 words.",
            strictness_mode="structured_analytical",
            output_format="plain_text",
            deterministic_checks=["word_limit"],
            max_words=15,
        ),
        draft=" ".join(["word"] * 40),
    ),
    EvalCase(
        case_id="def_06_placeholder_url",
        expect_defect=True,
        intent_spec=IntentSpec(
            task_summary="Return a real official documentation URL.",
            strictness_mode="strict_contract",
            output_format="markdown",
            deterministic_checks=["url_syntax"],
        ),
        draft="See docs at https://example.com/fake-docs for details.",
    ),
    EvalCase(
        case_id="clean_01_valid_json",
        expect_defect=False,
        intent_spec=IntentSpec(
            task_summary="Return valid JSON status object.",
            strictness_mode="strict_contract",
            output_format="json",
            deterministic_checks=["json_parse"],
            expected_json_schema={
                "type": "object",
                "required": ["severity", "root_cause"],
            },
        ),
        draft='{"severity": "P2", "root_cause": "Rate limit spike recovered via failover."}',
    ),
    EvalCase(
        case_id="clean_02_valid_python",
        expect_defect=False,
        intent_spec=IntentSpec(
            task_summary="Compute moving average cleanly in Python.",
            strictness_mode="strict_contract",
            output_format="python_code",
            deterministic_checks=["python_monty"],
        ),
        draft=(
            "```python\n"
            "def moving_avg(xs: list[float], w: int) -> list[float]:\n"
            "    return [round(sum(xs[i:i+w]) / w, 2) for i in range(len(xs) - w + 1)]\n"
            "assert moving_avg([1.0, 2.0, 3.0, 4.0], 2) == [1.5, 2.5, 3.5]\n"
            "```"
        ),
    ),
    EvalCase(
        case_id="clean_03_within_word_limit",
        expect_defect=False,
        intent_spec=IntentSpec(
            task_summary="Summarize CAP theorem concisely.",
            strictness_mode="structured_analytical",
            output_format="plain_text",
            deterministic_checks=["word_limit", "strip_filler"],
            max_words=40,
        ),
        draft=(
            "During a network partition, a distributed system chooses either Consistency "
            "(every read sees the latest write or errors) or Availability (every node responds)."
        ),
    ),
    EvalCase(
        case_id="clean_04_valid_url",
        expect_defect=False,
        intent_spec=IntentSpec(
            task_summary="Cite an official URL.",
            strictness_mode="structured_analytical",
            output_format="markdown",
            deterministic_checks=["url_syntax"],
        ),
        draft="Official Pydantic AI documentation: https://ai.pydantic.dev/",
    ),
]


async def main() -> int:
    await init_monty_pool()
    try:
        defect_total = 0
        defect_caught = 0
        clean_total = 0
        regressions = 0

        for case in CASES:
            res = await run_deterministic_checks(case.draft, case.intent_spec)
            if case.expect_defect:
                defect_total += 1
                if not res.passed:
                    defect_caught += 1
                    status = "CAUGHT"
                else:
                    status = "MISSED"
            else:
                clean_total += 1
                if res.passed:
                    status = "CLEAN_PASS"
                else:
                    regressions += 1
                    status = "REGRESSION"
            print(f"  [{status:10}] {case.case_id} (issues={len(res.issues)})")

        catch_rate = (defect_caught / defect_total) * 100.0 if defect_total else 100.0
        regression_rate = (regressions / clean_total) * 100.0 if clean_total else 0.0

        print()
        print(
            f"Summary: {len(CASES)} cases | "
            f"catch_rate={catch_rate:.1f}% ({defect_caught}/{defect_total}) | "
            f"regression_rate={regression_rate:.1f}% ({regressions}/{clean_total})"
        )

        assert regression_rate == 0.0, f"Expected 0% regressions, got {regression_rate:.1f}%"
        assert catch_rate >= 90.0, f"Expected >= 90% catch rate, got {catch_rate:.1f}%"
        return 0
    finally:
        await close_monty_pool()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
