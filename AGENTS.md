---

### FILE 2: `AGENTS.md`

*(Strictly under 60 lines — 52 lines total; symlink via `ln -s AGENTS.md CLAUDE.md`.)*

```markdown
# AGENTS.md — Project Invariants

## Commands
- Backend dev: `uv run uvicorn backend.app.main:app --reload --port 8000`
- Backend lint: `uv run ruff check backend tests`
- Backend typecheck: `uv run ty check backend/app`
- Single pytest: `uv run pytest tests/test_file.py::test_name -q`
- All backend tests ($0 offline): `uv run pytest tests/ -q`
- Frontend dev: `npm --prefix frontend run dev`
- Frontend lint: `npm --prefix frontend run lint`
- Frontend typecheck: `npx --prefix frontend tsc --noEmit`
- E2E (Replay Mode): `npx --prefix frontend playwright test tests/e2e/test_app_playwright.spec.ts`

## Locked Dec-2026 Pins & Banned Legacy APIs
- Pin: `fastapi==0.168.5` (`fastapi.sse`), `pydantic-ai==2.84.0`, `pydantic==2.14.4`, `pydantic-ai-harness==1.0.0` (`DetectLoops` only), `pydantic-monty==1.7.0`, `ddgs==9.16.1`, `fastmcp==4.2.11`, `@xyflow/react@13.0.3`, `tailwindcss@4.3.5`, `diff@9.0.0`.
- BANNED: `litellm`, `RefineOutput`, `Goal`, `HandleDeferredToolCalls`, `AGUIAdapter`, `duckduckgo-search`, `MCPServerStdio`, `applyNodeChanges`, React Flow `colorMode`, `tailwind.config.js`, and deprecated models (`gemini-2.0-*`, `gemini-2.5-*`, `gemini-4-argon`, `deepseek-v4.1-flash`, `llama-3.1-8b-instant`, `llama-3.3-70b-versatile`).
- React Flow v13 + Tailwind v4: line 1 of `frontend/src/index.css` MUST be `@layer base, xyflow, utilities;`; use `changes.applyTo(current)`; memoize `nodeTypes` at module scope.
- NIM `nemotron-3-ultra-550b-a55b` MUST use `ToolOutput` (no native JSON mode). Every MCP toolset MUST set `include_instructions=False`.

## Karpathy's 4 Engineering Rules
1. **Think Before Coding:** Surface ambiguity and verify contracts against `docs/architecture-research.md` before writing code; never silently invent architecture.
2. **Simplicity First:** Write the minimum clear code that satisfies the current vertical slice; no speculative abstractions, plugin systems, or premature wrappers.
3. **Surgical Changes:** Touch only files listed in the active slice; never refactor, reformat, or "clean up" unrelated code.
4. **Verifiable Goals:** Every change starts with a failing RED test/check and ends only when exact verification commands pass GREEN.

## 3-Strike Architectural Stop Rule
- If the same test, typecheck, or runtime error fails 3 consecutive fix attempts, STOP editing immediately.
- Summarize the exact root cause, failing output, and 2 concrete options for the user instead of thrashing or hacking workarounds.

## Hard Constraints
- NEVER read, print, log, or commit `.env`, API keys, or secrets (only `.env.example` is allowed).
- NEVER weaken, skip, xfail, or alter assertions in tests just to make a failing check pass.
- NEVER create unrequested meta files (`PLAN.md`, `CHANGELOG.md`, `NOTES.md`, `TODO.md`).
- NEVER exceed the active vertical slice or reintroduce anything on the 4-Day Cut List.