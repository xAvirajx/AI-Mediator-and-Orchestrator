from __future__ import annotations

import ast
import json
import re
from dataclasses import dataclass, field
from typing import Any, Literal
from urllib.parse import urlparse

import pydantic_monty as pm

from backend.app.schemas import IntentSpec, VerificationIssue

MONTY_STDLIB_ALLOWLIST: frozenset[str] = frozenset(
    {
        "sys",
        "typing",
        "asyncio",
        "re",
        "datetime",
        "json",
        "dataclasses",
        "pathlib",
        "math",
        "random",
    }
)

DEFAULT_MAX_FEED_DURATION_SECS = 2.0
DEFAULT_MAX_MEMORY_BYTES = 32_000_000
DEFAULT_MAX_RECURSION_DEPTH = 200
DEFAULT_REQUEST_TIMEOUT_SECS = 8.0

PLACEHOLDER_HOSTS: frozenset[str] = frozenset(
    {
        "example.com",
        "www.example.com",
        "example.org",
        "www.example.org",
        "example.net",
        "www.example.net",
        "your-domain.com",
        "yourdomain.com",
    }
)

MONTY_INFRA_ERRORS: tuple[type[Exception], ...] = (
    pm.MontyConnectError,
    pm.MontyDisconnectError,
    pm.MontyShutdown,
    pm.MontyConfigurationError,
    pm.MontyRefusedError,
)

_PYTHON_BLOCK_RE = re.compile(
    r"(?:```|~~~)[ \t]*(?:python3?|py3?)\b[^\n]*\n(.*?)(?:```|~~~|\Z)",
    re.DOTALL | re.IGNORECASE,
)
_JSON_BLOCK_RE = re.compile(r"```json\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)
_URL_RE = re.compile(r"https?://[^\s<>)\"']+")
_PLACEHOLDER_TOKEN_RE = re.compile(
    r"(\[INSERT[^\]]*\]|<YOUR_[A-Z0-9_]+>|\bTODO:|\bTBD\b)",
    re.IGNORECASE,
)
_LEADING_FILLER_RE = re.compile(
    r"^\s*(?:(?:sure|certainly|absolutely|of course)[!.,]?\s*)?"
    r"(?:here(?:'s| is| are)[^:\n]{0,80}:|below is[^:\n]{0,80}:)[ \t]*\n+",
    re.IGNORECASE,
)
_TRAILING_FILLER_RE = re.compile(
    r"\n*\s*(?:i hope this helps[!.]?|let me know if you (?:need|have|want)[^.\n]*[.!]?)\s*$",
    re.IGNORECASE,
)

_monty_pool: pm.AsyncMonty | None = None
_monty_ready: bool = False


@dataclass
class DeterministicCheckResult:
    cleaned_text: str
    passed: bool
    monty_sandbox_status: Literal[
        "not_applicable", "passed", "failed", "skipped_external_deps"
    ] = "not_applicable"
    monty_diagnostics: str | None = None
    issues: list[VerificationIssue] = field(default_factory=list)
    constraint_results: dict[str, Literal["PASS", "FAIL", "NA"]] = field(default_factory=dict)

    @property
    def blocking_issues(self) -> list[VerificationIssue]:
        return [i for i in self.issues if i.severity == "blocking"]


async def init_monty_pool() -> bool:
    global _monty_pool, _monty_ready
    if _monty_pool is not None and _monty_ready:
        return True
    try:
        pool = pm.AsyncMonty(
            min_processes=1,
            max_processes=2,
            request_timeout=DEFAULT_REQUEST_TIMEOUT_SECS,
            feed_duration_limit_grace=0.5,
        )
        await pool.__aenter__()
        _monty_pool = pool
        _monty_ready = True
        return True
    except Exception:
        _monty_pool = None
        _monty_ready = False
        return False


async def close_monty_pool() -> None:
    global _monty_pool, _monty_ready
    pool = _monty_pool
    _monty_pool = None
    _monty_ready = False
    if pool is not None:
        await pool.__aexit__(None, None, None)


def is_monty_ready() -> bool:
    return _monty_ready


def _trunc(text: str, limit: int) -> str:
    return text if len(text) <= limit else f"{text[: limit - 3]}..."


def _strip_conversational_filler(text: str) -> str:
    cleaned = _LEADING_FILLER_RE.sub("", text, count=1)
    cleaned = _TRAILING_FILLER_RE.sub("", cleaned, count=1)
    return cleaned.strip()


def _extract_python_blocks(text: str) -> list[str]:
    blocks = [m.group(1).strip() for m in _PYTHON_BLOCK_RE.finditer(text) if m.group(1).strip()]
    return blocks


def _find_external_imports(tree: ast.AST) -> list[str]:
    external: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".", 1)[0]
                if root not in MONTY_STDLIB_ALLOWLIST and root not in external:
                    external.append(root)
        elif isinstance(node, ast.ImportFrom):
            if node.level > 0:
                if "<relative>" not in external:
                    external.append("<relative>")
            elif node.module:
                root = node.module.split(".", 1)[0]
                if root not in MONTY_STDLIB_ALLOWLIST and root not in external:
                    external.append(root)
    return external


def _validate_json_schema(data: Any, schema: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    expected_type = schema.get("type")
    type_map: dict[str, type | tuple[type, ...]] = {
        "object": dict,
        "array": list,
        "string": str,
        "integer": int,
        "number": (int, float),
        "boolean": bool,
        "null": type(None),
    }
    if isinstance(expected_type, str) and expected_type in type_map:
        if expected_type in ("integer", "number") and isinstance(data, bool):
            errors.append(f"Expected JSON type '{expected_type}', got 'boolean'.")
        elif not isinstance(data, type_map[expected_type]):
            errors.append(f"Expected JSON type '{expected_type}', got '{type(data).__name__}'.")

    if isinstance(data, dict):
        required = schema.get("required") or []
        for key in required:
            if key not in data:
                errors.append(f"Missing required JSON field '{key}'.")
        properties = schema.get("properties") or {}
        if isinstance(properties, dict):
            for prop_name, prop_schema in properties.items():
                if prop_name in data and isinstance(prop_schema, dict):
                    sub_errors = _validate_json_schema(data[prop_name], prop_schema)
                    errors.extend(f"{prop_name}: {e}" for e in sub_errors)
    return errors


def _format_monty_error(exc: pm.MontyError) -> str:
    if hasattr(exc, "display") and callable(exc.display):
        try:
            return str(exc.display())
        except Exception:
            pass
    return str(exc)


async def _execute_in_pool(
    pool: pm.AsyncMonty,
    code: str,
    *,
    limits: pm.ResourceLimits,
) -> tuple[Literal["passed", "failed"], str | None, VerificationIssue | None]:
    try:
        async with pool.checkout(
            limits=limits,
            type_check=True,
            type_check_format="concise",
        ) as session:
            await session.feed_run(code, external_lookup={}, print_callback=lambda *_: None)
        return "passed", None, None
    except pm.MontySyntaxError as exc:
        diag = _format_monty_error(exc)
        return (
            "failed",
            diag,
            VerificationIssue(
                issue_id="MNT-SYN-1",
                category="code_syntax_or_type",
                severity="blocking",
                source="pydantic_monty",
                quote_span=_trunc(code, 400),
                explanation=_trunc(f"Monty syntax error: {diag}", 500),
                fix_instruction="Fix the Python syntax error reported by Monty.",
            ),
        )
    except pm.MontyTypingError as exc:
        diag = _format_monty_error(exc)
        return (
            "failed",
            diag,
            VerificationIssue(
                issue_id="MNT-TYP-1",
                category="code_syntax_or_type",
                severity="blocking",
                source="pydantic_monty",
                quote_span=_trunc(code, 400),
                explanation=_trunc(f"Monty ty type error: {diag}", 500),
                fix_instruction=_trunc(f"Resolve the static type error: {diag}", 500),
            ),
        )
    except pm.MontyRuntimeError as exc:
        diag = _format_monty_error(exc)
        return (
            "failed",
            diag,
            VerificationIssue(
                issue_id="MNT-RUN-1",
                category="code_runtime_error",
                severity="blocking",
                source="pydantic_monty",
                quote_span=_trunc(code, 400),
                explanation=_trunc(f"Monty runtime error: {diag}", 500),
                fix_instruction=_trunc(f"Fix the runtime failure: {diag}", 500),
            ),
        )
    except pm.MontyCrashedError as exc:
        diag = _format_monty_error(exc)
        reason = "timed out" if getattr(exc, "timed_out", False) else "crashed"
        return (
            "failed",
            diag,
            VerificationIssue(
                issue_id="MNT-CRS-1",
                category="code_runtime_error",
                severity="blocking",
                source="pydantic_monty",
                quote_span=_trunc(code, 400),
                explanation=_trunc(f"Monty worker {reason}: {diag}", 500),
                fix_instruction="Reduce runtime cost, recursion, or memory usage.",
            ),
        )
    except MONTY_INFRA_ERRORS:
        raise
    except pm.MontyError as exc:
        diag = _format_monty_error(exc)
        return (
            "failed",
            diag,
            VerificationIssue(
                issue_id="MNT-ERR-1",
                category="code_runtime_error",
                severity="blocking",
                source="pydantic_monty",
                quote_span=_trunc(code, 400),
                explanation=_trunc(f"Monty execution error: {diag}", 500),
                fix_instruction=_trunc(f"Fix the Monty error: {diag}", 500),
            ),
        )


async def _run_monty_snippet(
    code: str,
    *,
    max_feed_duration_secs: float,
    max_memory: int,
    max_recursion_depth: int,
) -> tuple[Literal["passed", "failed"], str | None, VerificationIssue | None]:
    limits = pm.ResourceLimits(
        max_feed_duration_secs=max_feed_duration_secs,
        max_total_sleep_secs=max_feed_duration_secs,
        max_memory=max_memory,
        max_recursion_depth=max_recursion_depth,
    )
    if _monty_pool is not None and _monty_ready:
        return await _execute_in_pool(_monty_pool, code, limits=limits)

    async with pm.AsyncMonty(
        min_processes=1,
        max_processes=1,
        request_timeout=max(DEFAULT_REQUEST_TIMEOUT_SECS, max_feed_duration_secs + 2.0),
        feed_duration_limit_grace=0.5,
    ) as temp_pool:
        return await _execute_in_pool(temp_pool, code, limits=limits)


async def execute_monty_sandbox(
    code: str,
    *,
    max_feed_duration_secs: float = 5.0,
    max_memory: int = 64_000_000,
    max_recursion_depth: int = DEFAULT_MAX_RECURSION_DEPTH,
) -> tuple[Literal["passed", "failed", "skipped_external_deps"], str | None, str | None]:
    """Execute pure/stdlib Python via the shared Monty 1.7.0 + ty pool."""
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return "failed", None, f"SyntaxError at line {exc.lineno}: {exc.msg}"

    external_imports = _find_external_imports(tree)
    if external_imports:
        return (
            "skipped_external_deps",
            None,
            f"External imports are disallowed in Monty sandbox: {', '.join(external_imports)}",
        )

    limits = pm.ResourceLimits(
        max_feed_duration_secs=max_feed_duration_secs,
        max_total_sleep_secs=max_feed_duration_secs,
        max_memory=max_memory,
        max_recursion_depth=max_recursion_depth,
    )

    async def _run_value(
        pool: pm.AsyncMonty,
    ) -> tuple[Literal["passed", "failed"], str | None, str | None]:
        stdout_chunks: list[str] = []
        stdout_len = 0
        max_stdout_chars = 24_000

        def _capture_print(*args: Any) -> None:
            nonlocal stdout_len
            if stdout_len >= max_stdout_chars:
                return
            if len(args) == 2 and isinstance(args[0], str) and isinstance(args[1], str):
                text = args[1]
            else:
                text = " ".join(str(a) for a in args)
            remaining = max_stdout_chars - stdout_len
            chunk = text[:remaining]
            stdout_chunks.append(chunk)
            stdout_len += len(chunk)

        try:
            async with pool.checkout(
                limits=limits,
                type_check=True,
                type_check_format="concise",
            ) as session:
                result = await session.feed_run(
                    code,
                    external_lookup={},
                    print_callback=_capture_print,
                )
            stdout_text = "".join(stdout_chunks).rstrip("\n")
            ret_text = "" if result is None else str(result)
            if stdout_text and ret_text:
                combined = f"{stdout_text}\n{ret_text}"
            else:
                combined = stdout_text or ret_text
            return "passed", combined, None
        except MONTY_INFRA_ERRORS:
            raise
        except pm.MontyError as exc:
            return "failed", None, _format_monty_error(exc)

    if _monty_pool is not None and _monty_ready:
        return await _run_value(_monty_pool)

    async with pm.AsyncMonty(
        min_processes=1,
        max_processes=1,
        request_timeout=max(DEFAULT_REQUEST_TIMEOUT_SECS, max_feed_duration_secs + 2.0),
        feed_duration_limit_grace=0.5,
    ) as temp_pool:
        return await _run_value(temp_pool)


async def run_deterministic_checks(
    text: str,
    intent_spec: IntentSpec,
    *,
    max_feed_duration_secs: float = DEFAULT_MAX_FEED_DURATION_SECS,
    max_memory: int = DEFAULT_MAX_MEMORY_BYTES,
    max_recursion_depth: int = DEFAULT_MAX_RECURSION_DEPTH,
) -> DeterministicCheckResult:
    checks = set(intent_spec.deterministic_checks)
    issues: list[VerificationIssue] = []
    constraint_results: dict[str, Literal["PASS", "FAIL", "NA"]] = {}
    cleaned = text

    if "strip_filler" in checks and intent_spec.strictness_mode != "creative_open":
        cleaned = _strip_conversational_filler(cleaned)

    # JSON parse & basic schema validation (only when output_format is explicitly json)
    if intent_spec.output_format == "json":
        match = _JSON_BLOCK_RE.search(cleaned)
        raw_json = match.group(1).strip() if match else cleaned.strip()
        try:
            parsed = json.loads(raw_json)
            if intent_spec.expected_json_schema:
                schema_errors = _validate_json_schema(parsed, intent_spec.expected_json_schema)
                if schema_errors:
                    constraint_results["json_parse"] = "FAIL"
                    issues.append(
                        VerificationIssue(
                            issue_id="DET-JSON-2",
                            category="format_invalid",
                            severity="blocking",
                            source="deterministic_python",
                            quote_span=_trunc(raw_json, 400),
                            explanation=_trunc("; ".join(schema_errors), 500),
                            fix_instruction="Match all required JSON schema fields and types.",
                        )
                    )
                else:
                    constraint_results["json_parse"] = "PASS"
            else:
                constraint_results["json_parse"] = "PASS"
        except (json.JSONDecodeError, RecursionError) as exc:
            constraint_results["json_parse"] = "FAIL"
            if isinstance(exc, json.JSONDecodeError):
                explanation = _trunc(f"Invalid JSON: {exc.msg} at line {exc.lineno}.", 500)
            else:
                explanation = _trunc(f"Invalid JSON (nesting too deep): {exc}.", 500)
            issues.append(
                VerificationIssue(
                    issue_id="DET-JSON-1",
                    category="format_invalid",
                    severity="blocking",
                    source="deterministic_python",
                    quote_span=_trunc(raw_json, 400),
                    explanation=explanation,
                    fix_instruction="Emit valid JSON with no trailing commas or extra prose.",
                )
            )

    # Markdown table symmetry
    if intent_spec.output_format == "table":
        pipe_rows = [
            line.strip()
            for line in cleaned.splitlines()
            if line.strip().startswith("|") and line.strip().endswith("|")
        ]
        if len(pipe_rows) >= 2:
            counts = {row.count("|") for row in pipe_rows}
            if len(counts) > 1:
                constraint_results["table_symmetry"] = "FAIL"
                issues.append(
                    VerificationIssue(
                        issue_id="DET-TBL-1",
                        category="format_invalid",
                        severity="blocking",
                        source="deterministic_python",
                        quote_span=_trunc(pipe_rows[-1], 400),
                        explanation="Markdown table rows have mismatched pipe column counts.",
                        fix_instruction="Align every table row to the same number of columns.",
                    )
                )
            else:
                constraint_results["table_symmetry"] = "PASS"

    # Word limit
    if "word_limit" in checks and intent_spec.max_words is not None:
        word_count = len(cleaned.split())
        if word_count > intent_spec.max_words:
            constraint_results["word_limit"] = "FAIL"
            issues.append(
                VerificationIssue(
                    issue_id="DET-WORD-1",
                    category="constraint_violation",
                    severity="blocking",
                    source="deterministic_python",
                    quote_span=_trunc(cleaned, 400),
                    explanation=(
                        f"Output has {word_count} words, "
                        f"exceeding max_words={intent_spec.max_words}."
                    ),
                    fix_instruction=(
                        f"Shorten the response to {intent_spec.max_words} words or fewer."
                    ),
                )
            )
        else:
            constraint_results["word_limit"] = "PASS"

    # URL syntax + placeholder domains
    if "url_syntax" in checks:
        urls = [u.rstrip(".,;:") for u in _URL_RE.findall(cleaned)]
        bad_url_issue: VerificationIssue | None = None
        for url in urls:
            try:
                host = (urlparse(url).hostname or "").lower()
            except ValueError:
                host = ""
            if not host or "." not in host:
                bad_url_issue = VerificationIssue(
                    issue_id="DET-URL-1",
                    category="format_invalid",
                    severity="blocking",
                    source="deterministic_python",
                    quote_span=_trunc(url, 400),
                    explanation=f"Malformed URL syntax: {url}",
                    fix_instruction="Replace with a valid absolute HTTP/HTTPS URL.",
                )
                break
            if host in PLACEHOLDER_HOSTS:
                bad_url_issue = VerificationIssue(
                    issue_id="DET-URL-2",
                    category="placeholder_or_incomplete",
                    severity="blocking",
                    source="deterministic_python",
                    quote_span=_trunc(url, 400),
                    explanation=f"Placeholder domain detected: {host}",
                    fix_instruction="Replace the placeholder URL with a real, verified URL.",
                )
                break
        if bad_url_issue is not None:
            constraint_results["url_syntax"] = "FAIL"
            issues.append(bad_url_issue)
        else:
            constraint_results["url_syntax"] = "PASS"

    # Unfilled placeholders for strict contracts / regex_format
    if "regex_format" in checks and intent_spec.strictness_mode == "strict_contract":
        placeholder_match = _PLACEHOLDER_TOKEN_RE.search(cleaned)
        if placeholder_match:
            constraint_results["regex_format"] = "FAIL"
            issues.append(
                VerificationIssue(
                    issue_id="DET-PH-1",
                    category="placeholder_or_incomplete",
                    severity="blocking",
                    source="deterministic_python",
                    quote_span=_trunc(placeholder_match.group(0), 400),
                    explanation=f"Unfilled placeholder token found: {placeholder_match.group(0)}",
                    fix_instruction="Replace the placeholder token with concrete content.",
                )
            )
        else:
            constraint_results.setdefault("regex_format", "PASS")

    # Two-tier Python + Pydantic Monty oracle
    monty_status: Literal[
        "not_applicable", "passed", "failed", "skipped_external_deps"
    ] = "not_applicable"
    monty_diagnostics: str | None = None
    python_blocks = _extract_python_blocks(cleaned)
    should_check_python = "python_monty" in checks or bool(python_blocks)

    if should_check_python and python_blocks:
        monty_status = "passed"
        diag_parts: list[str] = []
        skipped_mods: list[str] = []

        for block_idx, block in enumerate(python_blocks, start=1):
            try:
                tree = ast.parse(block)
            except SyntaxError as exc:
                monty_status = "failed"
                msg = f"Line {exc.lineno}: {exc.msg}"
                diag_parts.append(msg)
                issues.append(
                    VerificationIssue(
                        issue_id=f"DET-SYN-{block_idx}",
                        category="code_syntax_or_type",
                        severity="blocking",
                        source="deterministic_python",
                        quote_span=_trunc(block, 400),
                        explanation=_trunc(f"Python syntax error: {msg}", 500),
                        fix_instruction=_trunc(f"Fix syntax error: {msg}", 500),
                    )
                )
                continue

            external_imports = _find_external_imports(tree)
            if external_imports:
                skipped_mods.extend(m for m in external_imports if m not in skipped_mods)
                continue

            status, diag, issue = await _run_monty_snippet(
                block,
                max_feed_duration_secs=max_feed_duration_secs,
                max_memory=max_memory,
                max_recursion_depth=max_recursion_depth,
            )
            if diag:
                diag_parts.append(diag)
            if status == "failed":
                last_line = diag.strip().splitlines()[-1].strip() if diag and diag.strip() else ""
                if last_line.startswith(("PermissionError:", "NotImplementedError: The monty")):
                    if "<sandbox-unsupported>" not in skipped_mods:
                        skipped_mods.append("<sandbox-unsupported>")
                    continue
                monty_status = "failed"
                if issue is not None:
                    issues.append(issue)

        if monty_status == "passed" and skipped_mods:
            monty_status = "skipped_external_deps"
            skipped_str = ", ".join(skipped_mods)
            diag_parts.append(
                f"Skipped Monty execution for unsupported external imports: {skipped_str}."
            )
        monty_diagnostics = "\n".join(diag_parts) if diag_parts else None
        monty_grade_map: dict[str, Literal["PASS", "FAIL", "NA"]] = {
            "failed": "FAIL",
            "passed": "PASS",
        }
        constraint_results["python_monty"] = monty_grade_map.get(monty_status, "NA")

    passed = not any(i.severity == "blocking" for i in issues)
    return DeterministicCheckResult(
        cleaned_text=cleaned,
        passed=passed,
        monty_sandbox_status=monty_status,
        monty_diagnostics=monty_diagnostics,
        issues=issues,
        constraint_results=constraint_results,
    )
