---
name: vertical-slice-build
disable-model-invocation: true
description: Execute a single vertical slice from docs/VERTICAL_SLICES.md using RED-first verification, minimal implementation, lint/typecheck, and git diff audit. Don't use for ad-hoc Q&A, architecture brainstorming, multi-slice bulk builds, or docs-only edits.
---

# Vertical Slice Build Workflow

Follow these 4 steps strictly in order for the requested slice (`Slice 1`–`Slice 5`):

## 1. Scoped Context Load
- Read ONLY the requested slice section in `docs/VERTICAL_SLICES.md`, `AGENTS.md`, and the exact schemas/entry-point files referenced by that slice (plus the specific relevant section of `docs/architecture-research.md` if needed).
- Do NOT read unrelated slices, future modules, or `.env`.
- Verify every file you plan to touch appears in the slice's **Exact Files to Create / Edit** list and violates nothing in **Strict Out of Scope**.

## 2. RED-First Verification Oracle
- Author the exact test/check specified in the slice's **Red-Capable Verification Oracle** before writing production code.
- Run that exact single-file test command and confirm it fails **RED** for the expected missing behavior (not a syntax/import typo in the test).

## 3. Minimal Vertical Implementation to GREEN
- Implement only the minimal backend and frontend code required to satisfy the slice's **Exact Implementation Contract** and turn the RED oracle **GREEN**.
- Enforce all Dec-2026 pins, banned-API rules, Pydantic `ConfigDict(extra="forbid")`, cross-family/Monty invariants, and React Flow v13 + Tailwind v4 CSS rules from `AGENTS.md`.
- If blocked by the same error 3 times, stop immediately per the **3-Strike Architectural Stop Rule**.

## 4. Lint, Typecheck, Diff Audit & Report
- Run exact verification commands for touched layers:
  - Backend: `uv run pytest <slice_tests> -q`, `uv run ruff check backend tests`, `uv run ty check backend/app`
  - Frontend: `npx --prefix frontend tsc --noEmit`, `npm --prefix frontend run lint`
  - Slice 5 only: Playwright E2E spec in Replay Mode
- Inspect `git status` and `git diff --stat` to confirm zero bloat, zero unrequested docs (`PLAN.md`/`CHANGELOG.md`), and zero untouched-file edits.
- Report the exact commands executed and their verbatim passing output before stopping.