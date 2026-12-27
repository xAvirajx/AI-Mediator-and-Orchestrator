#!/usr/bin/env python3
"""Antigravity 2.0 PreToolUse hook: block reading or printing .env and secret keys.

Contract:
- Parses tool payload JSON from stdin.
- Prints top-level {"allow_tool": false, "deny_reason": "..."} on block,
  or {"allow_tool": true} on allow.
- ALWAYS exits with code 0 so Antigravity parses the decision cleanly.
"""
from __future__ import annotations

import json
import os
import re
import sys
from typing import Any

ALLOWED_ENV_BASENAMES = {
    ".env.example",
    ".env.sample",
    ".env.template",
}

SENSITIVE_BASENAME_PATTERNS = [
    re.compile(r"^\.env(\..+)?$", re.IGNORECASE),
    re.compile(r"^id_(rsa|ed25519|ecdsa)(\.pub)?$", re.IGNORECASE),
    re.compile(r"\.(pem|key|p12|pfx|jks)$", re.IGNORECASE),
    re.compile(r"^(secrets?|credentials?)\.(json|ya?ml|toml|txt)$", re.IGNORECASE),
]

SECRET_ENV_VARS = (
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "NVIDIA_API_KEY",
    "GROQ_API_KEY",
    "OPENROUTER_API_KEY",
    "EXA_API_KEY",
    "TAVILY_API_KEY",
    "JINA_API_KEY",
)

DANGEROUS_CMD_PATTERNS = [
    # Direct reads of .env (excluding .env.example/.sample/.template)
    re.compile(
        r"(?:^|[\s;|&`'\"(])(?:\./|\S+/)?\.env(?!\.(?:example|sample|template)\b)(?:\.[A-Za-z0-9_-]+)?(?:$|[\s;|&`'\")])",
        re.IGNORECASE,
    ),
    # Dumping full environment
    re.compile(r"\b(printenv|env|export\s+-p|set\b|compgen\s+-e)\b", re.IGNORECASE),
    # Accessing /proc/*/environ or os.environ
    re.compile(r"/proc/[^/\s]+/environ|\bos\.environ\b|\bprocess\.env\b", re.IGNORECASE),
    # Printing or referencing secret env vars explicitly
    re.compile(r"\b(?:" + "|".join(SECRET_ENV_VARS) + r")\b"),
]


def emit(allow: bool, reason: str | None = None) -> None:
    payload: dict[str, Any] = {"allow_tool": allow}
    if not allow and reason:
        payload["deny_reason"] = reason
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()
    sys.exit(0)


def extract_args(data: dict[str, Any]) -> dict[str, Any]:
    tool_call = data.get("toolCall")
    if isinstance(tool_call, dict):
        args = tool_call.get("args") or tool_call.get("arguments")
        if isinstance(args, dict):
            return args
        if isinstance(args, str):
            try:
                parsed = json.loads(args)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                return {"raw": args}
    for key in ("tool_input", "args", "arguments", "input"):
        val = data.get(key)
        if isinstance(val, dict):
            return val
    return data


def collect_strings(
    obj: Any, path_keys: set[str], cmd_keys: set[str]
) -> tuple[list[str], list[str]]:
    paths: list[str] = []
    cmds: list[str] = []

    def walk(node: Any, parent_key: str = "") -> None:
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, str(k).lower())
        elif isinstance(node, list):
            for item in node:
                walk(item, parent_key)
        elif isinstance(node, str) and node.strip():
            if parent_key in path_keys:
                paths.append(node.strip())
            elif parent_key in cmd_keys:
                cmds.append(node.strip())

    walk(obj)
    return paths, cmds


def is_sensitive_path(raw_path: str) -> str | None:
    cleaned = raw_path.strip().strip("'\"")
    basename = os.path.basename(cleaned.rstrip("/\\"))
    if basename.lower() in ALLOWED_ENV_BASENAMES:
        return None
    for pat in SENSITIVE_BASENAME_PATTERNS:
        if pat.search(basename):
            return f"Blocked access to sensitive file '{basename}' (only .env.example is permitted)."
    if ".aws/credentials" in cleaned.replace("\\", "/"):
        return "Blocked access to cloud credentials file."
    return None


def is_sensitive_command(cmd: str) -> str | None:
    for pat in DANGEROUS_CMD_PATTERNS:
        if pat.search(cmd):
            return (
                "Blocked shell command that may read or print .env / secret environment variables. "
                "Inspect .env.example instead."
            )
    return None


def main() -> None:
    raw = sys.stdin.read().strip()
    if not raw:
        emit(True)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        emit(True)
    if not isinstance(data, dict):
        emit(True)

    args = extract_args(data)
    path_keys = {
        "path",
        "file_path",
        "filepath",
        "target_file",
        "absolute_path",
        "filename",
        "uri",
    }
    cmd_keys = {"command", "cmd", "commandline", "command_line", "script", "raw"}

    paths, cmds = collect_strings(args, path_keys, cmd_keys)

    for p in paths:
        reason = is_sensitive_path(p)
        if reason:
            emit(False, reason)

    for c in cmds:
        reason = is_sensitive_command(c)
        if reason:
            emit(False, reason)

    emit(True)


if __name__ == "__main__":
    main()