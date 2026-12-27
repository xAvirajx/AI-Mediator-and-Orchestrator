# Vertical Slice Execution Plan — AI Mediator & Orchestrator MVP

Strictly honors `docs/architecture-research.md` (FastAPI `0.168.5` + native `fastapi.sse`, Pydantic AI V2 `2.84.0`, `pydantic==2.14.4`, `pydantic-ai-harness==1.0.0` [`DetectLoops` only], `pydantic-monty==1.7.0`, SQLite WAL via `aiosqlite`, React `19.3.1` + Vite `8.4.2` + Tailwind CSS `4.3.5` + `@xyflow/react@13.0.3` + `@dagrejs/dagre` + `diff@9.0.0`, Exa → Tavily → `ddgs==9.16.1` + Jina Reader, optional FastMCP `4.2.11`).

**Global 4-Day Cut List (Never Build in Any Slice):** No user auth/RBAC/billing, no OS hotkey daemon or tray app, no live OAuth SaaS integrations, no Docker/Postgres/Redis/Celery/Temporal/vector DBs, no OCR/voice/fine-tuning, no drag-and-drop visual DAG editor, and no `litellm`, `RefineOutput`, `Goal`, `HandleDeferredToolCalls`, or `AGUIAdapter`.

---

## Slice 1 — Skeleton + Mode 1 Bare Loop

### 1. Goal & User-Visible Outcome
Boot the monorepo end-to-end so a user can open the React SPA, pick any configured free-tier executor model (or toggle Replay Mode), submit a prompt, and watch **Intent Narrower → Primary Executor** stream live tokens over native FastAPI SSE with automatic 4-provider failover.

### 2. Strict Out of Scope
- No Stage 3 deterministic Python / Pydantic Monty sandbox checks (`mode1/deterministic.py`).
- No Cross-Family LLM Verifier (`mode1/verifier.py`), bounded surgical fixer, rollback gate, or `DiffInspector.tsx`.
- No Mode 2 registry, web discovery, planner, SQLite workflow tables (`workflow_runs`/`workflow_nodes`), or React Flow canvas.
- No Playwright E2E suite or 3-preset demo selector (only 1 Mode 1 stub replay fixture).

### 3. Exact Files to Create / Edit
- `pyproject.toml`, `.env.example`
- `backend/app/config.py`
- `backend/app/schemas.py` (Mode 1 contracts only: `IntentSpec`, `VerificationIssue`, `VerificationReport`, `MediatorResult`)
- `backend/app/router/providers.py`
- `backend/app/router/model_policy.py`
- `backend/app/mode1/narrower.py`
- `backend/app/mode1/mediator.py` (bare Stage 1 → Stage 2 streaming loop; stubbed pass-through `VerificationReport`)
- `backend/app/storage/sqlite_store.py` (`replay_fixtures` table + WAL pragmas only)
- `backend/app/storage/replay.py` (Mode 1 replay stub player)
- `backend/app/api/routes_meta.py` (`/api/v1/health`, `/api/v1/models`, `/api/v1/replay/fixtures`)
- `backend/app/api/routes_mode1.py` (`/api/v1/mode1/mediate`)
- `backend/app/main.py` (FastAPI `0.168.5`, CORS, SQLite WAL lifespan)
- `backend/data/replay_fixtures/mode1_bare_stub.json`
- `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json`, `frontend/index.html`
- `frontend/src/index.css` (Line 1: `@layer base, xyflow, utilities;`, `@import "tailwindcss";` — React Flow `colorMode` is never used)
- `frontend/src/types/contracts.ts` (Mode 1 TS mirrors)
- `frontend/src/api/sseClient.ts` (`fetch()` + `ReadableStream` POST SSE parser + REST helpers)
- `frontend/src/components/TopBar.tsx` (Model Picker + Replay Mode toggle pill; Mode 2 toggle hidden/disabled)
- `frontend/src/components/Mode1Workspace.tsx` (Prompt composer with `Cmd/Ctrl+Enter`, live stage ticker, streamed output + 1-click Copy; read root `DESIGN.md` before styling)
- `frontend/src/App.tsx`
- `tests/test_failover_and_replay.py`

### 4. Exact Implementation Contract
- **Schemas (`backend/app/schemas.py`):** Implement exact `IntentSpec`, `VerificationIssue`, `VerificationReport`, and `MediatorResult` from `docs/architecture-research.md` §5.1 with `ConfigDict(extra="forbid")`.
- **Provider Factory (`router/providers.py`):**
  - Support `google:`, `groq:`, `openrouter:`, `ollama:`, and `nim:` (`OpenAICompatibleProvider` at `https://integrate.api.nvidia.com/v1`).
  - Strip `frequency_penalty`, `presence_penalty`, `temperature`, and `top_k` on `google:gemini-3.5-flash-lite`; strip `temperature`/`top_p` on `google:gemini-helium`.
  - Cap `groq:openai/gpt-oss-20b` to low reasoning effort; reject Groq routes when prompt payload > 3,000 tokens (8K TPM cap).
  - Fetch `GET https://openrouter.ai/api/v1/models` on startup/refresh filtering `id.endswith(":free")` and `"tools"` in `supported_parameters`, keeping `openrouter/free` as terminal OpenRouter fallback.
  - Ban deprecated IDs (`gemini-2.0-flash*`, `gemini-2.5-*`, `gemini-4-argon`, `deepseek-ai/deepseek-v4.1-flash`, `llama-3.1-8b-instant`, `llama-3.3-70b-versatile`).
- **Failover Policy (`router/model_policy.py`):**
  - Wrap Pydantic AI `ModelFallback` with `fallback_on=(ModelAPIError, ModelRequestTimeout, ModelEmptyResponseError, ContentFilterError, OutputTokenLimitExceeded)` plus `first_event_timeout` and `request_timeout`.
  - **Intent Narrower chain:** `google:gemini-3.5-flash-lite` (`thinking='minimal'`, `first_event=8s`, `request=20s`, `ToolOutput(IntentSpec)`) → `nim:nvidia/nemotron-3.5-lightning-30b-a3b` → `groq:openai/gpt-oss-20b` → `ollama:gemma4:12b`.
  - **Primary Executor chain:** User pick (default `nim:qwen/qwen4-35b-a3b`, `first_event=12s`, `request=60s`, streamed text + `DetectLoops(action='error')` + `UsageLimits(request_limit=4, tool_calls_limit=6)`) → `google:gemma-4-31b-it` → `openrouter:z-ai/glm-5.3:free` → `openrouter:openrouter/free` → `ollama:gemma4:12b`.
- **Intent Narrower Prompt Rule (`backend/app/mode1/narrower.py`):**
  - Include the 80% ASD-STE100 rule verbatim in the system prompt:
    > "Write IntentSpec fields, constraints, and summaries ~80% of the way to ASD-STE100: use active voice, short declarative sentences, consistent technical terms, and zero conversational filler."
- **Frontend Styling Rule (read `DESIGN.md` first):**
  - Frontend agents MUST read `DESIGN.md` at the repo root before styling `Mode1Workspace.tsx` and UI components: single primary accent `#10B981`, optical icon alignment `+1px` right via `translate-x-[1px]` on triangular play/send/arrow icons, zero purple gradients, and native Tailwind `4.3.5` transitions only (no external animation libraries).
  - Re-confirm: line 1 of `frontend/src/index.css` MUST be `@layer base, xyflow, utilities;`, and React Flow `colorMode` is never used.
- **Endpoints:**
  - `GET /api/v1/health` → `{status, providers_configured, monty_ready: false, sqlite_wal: true, replay_fixtures_count}`.
  - `GET /api/v1/models?refresh=false` → `{models: [{id, provider, family, free_limits, active, supports_native_json}]}`.
  - `POST /api/v1/mode1/mediate` via `fastapi.sse.EventSourceResponse` accepting `{prompt, executor_model?, max_repairs?: 1|2, replay_mode?: bool, replay_fixture_id?}` and emitting `run_started` → `stage_update` → `intent_spec` → `token_delta` → `run_finished(MediatorResult)` | `run_error`.
- **UI States:** Idle composer, streaming stage indicator (`narrowing` → `executing` → `complete`), assumption chips from `intent_spec.ambiguity_assumptions`, live token append, replay badge when `served_from_replay=true`, error banner on `run_error`.

### 5. Red-Capable Verification Oracle
Write `tests/test_failover_and_replay.py` **first** (fails RED before implementation):
1. `test_429_cascade_failover_and_zero_network_replay`: Inject `ModelHTTPError(status_code=429)` on Primary and `ModelRequestTimeout` on Failover 1 using Pydantic AI `FunctionModel`; assert `ModelFallback` succeeds on Failover 2. Then call `POST /api/v1/mode1/mediate` with `replay_mode=True` while monkeypatching `httpx.AsyncClient.send` to raise `RuntimeError`, asserting HTTP 200 SSE stream ends with valid `MediatorResult(served_from_replay=True)`.
2. `curl -sf http://127.0.0.1:8000/api/v1/health | grep '"sqlite_wal":true'` and Vite dev server (`http://localhost:5173`) renders Mode 1 prompt box and streams the Replay Mode stub cleanly.

### 6. Tool Assignment
- **Antigravity Orchestrator Mode:** Scaffold repo, build `providers.py`, `model_policy.py`, `narrower.py`, bare `mediator.py`, SSE routes, and React Mode 1 bare UI.
- **Codex Free (Optional):** Write `tests/test_failover_and_replay.py` and Pydantic schema strictness edge-case tests (`extra="forbid"`, Groq >3K token guard, Gemini penalty stripping).
- **Claude Code Free Review:** **No** (save scarce reviews for Slices 2 and 4).

### 7. Copy-Paste Kickoff Prompt for Antigravity
```text
/vertical-slice-build Slice 1
Build Slice 1 from docs/VERTICAL_SLICES.md strictly honoring docs/architecture-research.md and AGENTS.md. Start by writing and running the failing RED tests in tests/test_failover_and_replay.py, then implement only Slice 1 files to turn pytest, ruff, and frontend tsc green.
```

---

> **Note:** When these approved hackathon tweaks were folded in, `docs/VERTICAL_SLICES.md` only contained Slice 1 (truncated at line 74). The sections below record only the approved additive requirements for Slices 2, 3, and 5 so they are preserved without inventing missing slice specs.

## Slice 2 — Additive Requirements (`backend/app/mode1/verifier.py`)
- Reuse the same 80% ASD-STE100 conciseness rule in the Layer 3b cross-family verifier's critique prompt/schema so repair instructions passed to the Bounded Surgical Fixer remain terse, unambiguous, and deterministic:
  > "Write IntentSpec fields, constraints, and summaries ~80% of the way to ASD-STE100: use active voice, short declarative sentences, consistent technical terms, and zero conversational filler."

## Slice 3 — Additive Requirements (`backend/data/tools_registry.json`)
- Seed `backend/data/tools_registry.json` with 12–18 verified 2026 free-tier tools as **JSON metadata ONLY** (strict guardrail: do NOT install these tools as runtime dependencies or add packages to Python/Node).
- Required schema fields per registry entry: `id`, `name`, `category`, `url`, `free_tier_summary`, `execution_mode` (`auto_exec` or `guided_handoff`), `strengths`, `tradeoffs`.
- Explicitly include these verified 2026 external entries (free-tier metadata cross-checked against `ripienaar/free-for-dev`):
  - Firecrawl, Scrapling, API Anything, Bridge Anything, Cloudflare Workers AI, AWS Amplify Basic, Vercel, Supabase, and Remotion.
- Include the 5 scoped local `auto_exec` tools:
  - `web_search`, `url_fetch`, `python_sandbox`, `artifact_exporter`, `llm_reasoning`.

## Slice 5 — Additive Requirements (3 Demo Presets, Replay Hardening & Playwright E2E)
- Lock the 3 required demo presets (each backed by a deterministic Cached Replay fixture with `served_from_replay=true` and zero network calls):
  1. **Preset 1 — Mode 1 (Code / Monty Self-Fix):** A Python data-processing or algorithm task where Layer 3a deterministic Python + `pydantic-monty==1.7.0` (`ty`) catches a real bug or edge case and triggers the Bounded Surgical Fixer (max 2 Monty passes) with visible `DiffInspector` (`diff@9.0.0`) proof.
  2. **Preset 2 — Mode 1 (Cross-Family Verification & Rollback):** A technical architecture or factual prompt with strict constraints where the Primary Executor (Family A) slips and the Layer 3b Cross-Family Verifier (`verifier_family != executor_family`) catches and repairs it (max 1 prose pass) or cleanly demonstrates the score-monotonicity rollback gate.
  3. **Preset 3 — Mode 2 (On-Demand DAG + HITL Handoff):** *"Plan a $0/mo MVP deployment stack comparing AWS Amplify Basic vs. Vercel + Supabase with Postgres, auth, and hard cost caps"* — triggers a bounded 3–5 node DAG, `auto_exec` registry/web comparison, a persisted `guided_handoff` `HandoffPacket` in SQLite WAL that survives a full browser refresh, and a final Inter-Step-verified recommendation with zero live OAuth.
- In the Slice 5 Playwright E2E test (`npx --prefix frontend playwright test tests/e2e/test_app_playwright.spec.ts`), explicitly assert **zero browser console errors** and **zero broken layouts** in Replay Mode (skip Lighthouse score tuning).