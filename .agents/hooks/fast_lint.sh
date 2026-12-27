#!/usr/bin/env bash
# Antigravity 2.0 PostToolUse hook: fast per-file syntax/lint check on write_file|edit_file.
# Runs only the matching lightweight checker and exits 0 cleanly without stalling the loop.
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "${REPO_ROOT}" || exit 0

PAYLOAD="$(cat)"
if [[ -z "${PAYLOAD}" ]]; then
  exit 0
fi

FILE_PATH="$(
  python3 -c '
import json, sys
try:
    data = json.loads(sys.stdin.read())
except Exception:
    sys.exit(0)
args = {}
tc = data.get("toolCall")
if isinstance(tc, dict) and isinstance(tc.get("args"), dict):
    args = tc["args"]
else:
    for k in ("tool_input", "args", "arguments", "input"):
        if isinstance(data.get(k), dict):
            args = data[k]
            break
    if not args and isinstance(data, dict):
        args = data
for key in ("file_path", "path", "target_file", "TargetFile", "filepath", "absolute_path"):
    val = args.get(key)
    if isinstance(val, str) and val.strip():
        print(val.strip())
        sys.exit(0)
' <<< "${PAYLOAD}"
)"

if [[ -z "${FILE_PATH}" || ! -f "${FILE_PATH}" ]]; then
  exit 0
fi

case "${FILE_PATH}" in
  *.py)
    if command -v uv >/dev/null 2>&1 && [[ -f "${REPO_ROOT}/pyproject.toml" ]]; then
      OUTPUT="$(uv run ruff check --no-fix "${FILE_PATH}" 2>&1)" || true
    elif command -v ruff >/dev/null 2>&1; then
      OUTPUT="$(ruff check --no-fix "${FILE_PATH}" 2>&1)" || true
    else
      OUTPUT="$(python3 -m py_compile "${FILE_PATH}" 2>&1)" || true
    fi
    if [[ -n "${OUTPUT}" ]]; then
      printf '[fast_lint:python] %s\n%s\n' "${FILE_PATH}" "${OUTPUT}" >&2
    fi
    ;;
  *.ts|*.tsx)
    if [[ -f "${REPO_ROOT}/frontend/tsconfig.json" ]] && command -v npx >/dev/null 2>&1; then
      OUTPUT="$(npx --prefix "${REPO_ROOT}/frontend" tsc --noEmit --pretty false 2>&1 | head -n 30)" || true
      if [[ -n "${OUTPUT}" ]]; then
        printf '[fast_lint:ts] Typecheck diagnostics after editing %s:\n%s\n' "${FILE_PATH}" "${OUTPUT}" >&2
      fi
    fi
    ;;
  *.json)
    OUTPUT="$(python3 -m json.tool "${FILE_PATH}" >/dev/null 2>&1 || python3 -m json.tool "${FILE_PATH}" 2>&1)" || true
    if [[ -n "${OUTPUT}" ]]; then
      printf '[fast_lint:json] Invalid JSON in %s:\n%s\n' "${FILE_PATH}" "${OUTPUT}" >&2
    fi
    ;;
  *)
    ;;
esac

exit 0