<div align="center">

<p align="center">
  <img alt="AI Verification Mediator & On-Demand Orchestrator" src="./assets/hero-banner.svg" width="100%" />
</p>

<p align="center">
  <img alt="Backend: FastAPI + Pydantic AI" src="./assets/badges/backend.svg" />
  <img alt="Sandbox: Pydantic Monty (Rust)" src="./assets/badges/sandbox.svg" />
  <img alt="Frontend: React 19 + Flow v13" src="./assets/badges/frontend.svg" />
  <img alt="Storage: SQLite WAL" src="./assets/badges/storage.svg" />
  <img alt="Tests: 98 passed" src="./assets/badges/tests.svg" />
  <img alt="Eval: 6/6 catch · 0/4 reg" src="./assets/badges/eval.svg" />
  <img alt="Spend: $0 / mo" src="./assets/badges/spend.svg" />
</p>

<p align="center">
  <a href="#architecture">Architecture</a> ·
  <a href="#two-mode-design">Two-Mode Design</a> ·
  <a href="#60-second-judge-demo">60-Second Judge Demo</a> ·
  <a href="#verification-proof">Verification Proof</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#track-2-irys-benchmark">Track 2: Irys Benchmark</a>
</p>

</div>

---

## The Problem → Our Solution

Shipping AI outputs reliably today forces teams to pay two hidden taxes:

- **The AI Verification Tax (Mode 1):** Chatbots generate confident hallucinations, off-by-one bugs, and broken JSON contracts—forcing engineers to manually audit, re-prompt, and copy-paste outputs.
- **The AI Orchestration Tax (Mode 2):** Autonomous wrappers pretend every SaaS console is automatable, hallucinate URLs or integrations, and lose workflow state the moment a tab reloads.

| Pain Point | Standard Chatbots / DIY Wrappers | This Workbench |
| :--- | :--- | :--- |
| **Hallucinated code, imports & JSON** | Prompt-and-pray; model grades its own homework in the same family. | **Layer 3a** deterministic `pydantic-monty` (`ty`) + JSON/word/URL checks, then **Layer 3b** cross-family verifier with untrusted-output isolation. |
| **Regressive "self-fixes"** | Blind retries overwrite a valid draft with worse prose or broken fences. | Bounded surgical fixer (1–2 passes) gated by **score-monotonicity rollback**—only strictly better outputs are accepted. |
| **Fake SaaS automation** | Agents claim they clicked through closed consoles or invent API URLs. | Honest hybrid DAG: **5 scoped local `auto_exec` tools** vs. **12 curated `guided_handoff` tools** with verbatim URL + HTTP 200 + SSRF gates. |
| **Brittle multi-step state** | In-memory loops vanish on browser refresh or provider 429s. | **SQLite WAL** state persistence across reloads (`?run_id=`) plus **4-provider failover** across distinct model families. |
| **Demo reliability under rate limits** | Live hackathon demos stall on 429s, missing keys, or slow cold starts. | Built-in **zero-network Replay Mode** (`served_from_replay=true`) with 3 seeded golden presets and zero outbound HTTP calls. |

---

## Architecture

<p align="center">
  <img alt="System Architecture — Mode 1 Verification Mediator and Mode 2 Hybrid DAG Orchestrator" src="./assets/architecture.svg" width="100%" />
</p>

<details>
<summary><b>Clickable Module Source Map</b></summary>

- **Clients:** [`App.tsx`](frontend/src/App.tsx) · [`sseClient.ts`](frontend/src/api/sseClient.ts) · [`Mode1Workspace.tsx`](frontend/src/components/Mode1Workspace.tsx) · [`Mode2Workspace.tsx`](frontend/src/components/Mode2Workspace.tsx)
- **API:** [`main.py`](backend/app/main.py) · [`routes_mode1.py`](backend/app/api/routes_mode1.py) · [`routes_mode2.py`](backend/app/api/routes_mode2.py) · [`routes_meta.py`](backend/app/api/routes_meta.py)
- **Mode 1:** [`mediator.py`](backend/app/mode1/mediator.py) · [`narrower.py`](backend/app/mode1/narrower.py) · [`deterministic.py`](backend/app/mode1/deterministic.py) · [`verifier.py`](backend/app/mode1/verifier.py)
- **Mode 2:** [`planner.py`](backend/app/mode2/planner.py) · [`runner.py`](backend/app/mode2/runner.py) · [`tools.py`](backend/app/mode2/tools.py) · [`registry.py`](backend/app/mode2/registry.py) · [`discovery.py`](backend/app/mode2/discovery.py)
- **Routing & Storage:** [`model_policy.py`](backend/app/router/model_policy.py) · [`providers.py`](backend/app/router/providers.py) · [`sqlite_store.py`](backend/app/storage/sqlite_store.py) · [`replay.py`](backend/app/storage/replay.py)

</details>

<details>
<summary>Editable Mermaid Source</summary>

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320, "padding": 14, "nodeSpacing": 28, "rankSpacing": 42}}}%%
flowchart TD

subgraph group_clients["Clients"]
  node_engineer(("Engineer"))
  node_react["React Workbench<br/>App.tsx"]
  node_sse["SSE Client<br/>sseClient.ts"]
  node_m1_ui["Mode 1 Workspace<br/>Mode1Workspace.tsx"]
  node_m2_ui["Mode 2 Workspace<br/>Mode2Workspace.tsx"]
end

subgraph group_api["API"]
  node_app["FastAPI App<br/>main.py"]
  node_m1_api["Mode 1 Routes<br/>routes_mode1.py"]
  node_m2_api["Mode 2 Routes<br/>routes_mode2.py"]
  node_meta["Meta Routes<br/>routes_meta.py"]
end

subgraph group_mediation["Mode 1 — Verification Mediator"]
  node_med["Mediator & Fixer<br/>mediator.py"]
  node_nar["Intent Narrower<br/>narrower.py"]
  node_det["Layer 3a Oracle<br/>deterministic.py"]
  node_ver["Layer 3b Verifier<br/>verifier.py"]
end

subgraph group_orchestration["Mode 2 — Dynamic Orchestrator"]
  node_plan["DAG Planner (2–6)<br/>planner.py"]
  node_run["Hybrid Runner<br/>runner.py"]
  node_tools["5 Local Tools<br/>tools.py"]
  node_reg["17-Tool Registry<br/>registry.py"]
  node_disc["Tool Discovery<br/>discovery.py"]
end

subgraph group_routing["Model Routing"]
  node_pol["Model Policy<br/>model_policy.py"]
  node_prov["Provider Registry<br/>providers.py"]
  node_llm{{"Free LLM Providers<br/>Google · NIM · Groq · OR"}}
end

subgraph group_store["Persistence & Demo Safety"]
  node_db[("SQLite WAL Store<br/>sqlite_store.py")]
  node_rep["Replay Fixtures<br/>replay.py"]
end

node_engineer -->|"opens"| node_react
node_react -->|"Mode 1"| node_m1_ui
node_react -->|"Mode 2"| node_m2_ui
node_m1_ui -->|"streams"| node_sse
node_m2_ui -->|"streams & handoff"| node_sse
node_sse -->|"Mode 1 SSE"| node_m1_api
node_sse -->|"Mode 2 SSE"| node_m2_api

node_m1_api -->|"mediates"| node_med
node_m1_api -->|"replay"| node_rep
node_med -->|"narrows intent"| node_nar
node_med -->|"Monty & format"| node_det
node_med -->|"cross-family"| node_ver
node_med -->|"selects model"| node_pol
node_ver -->|"verifier family"| node_prov

node_m2_api -->|"plans DAG"| node_plan
node_m2_api -->|"runs & resumes"| node_run
node_m2_api -->|"replay"| node_rep
node_plan -->|"curated tools"| node_reg
node_plan -->|"live lookup"| node_disc
node_run -->|"auto_exec"| node_tools
node_run -->|"inter-step check"| node_ver
node_run -->|"oracle check"| node_det
node_run <-->|"pause/reload WAL"| node_db
node_tools -->|"fetch markdown"| node_disc
node_tools -->|"Monty sandbox"| node_det

node_pol -->|"routes"| node_prov
node_prov -->|"calls APIs"| node_llm
node_rep -->|"seeds & loads"| node_db
node_meta -->|"health & runs"| node_db
node_app -->|"init WAL"| node_db

classDef cBlue fill:#12161C,stroke:#60A5FA,stroke-width:1.5px,color:#F3F4F6
classDef cAmber fill:#12161C,stroke:#F59E0B,stroke-width:1.5px,color:#F3F4F6
classDef cMint fill:#12161C,stroke:#10B981,stroke-width:1.5px,color:#F3F4F6
classDef cRose fill:#12161C,stroke:#F43F5E,stroke-width:1.5px,color:#F3F4F6
classDef cViolet fill:#12161C,stroke:#A78BFA,stroke-width:1.5px,color:#F3F4F6
classDef cTeal fill:#12161C,stroke:#2DD4BF,stroke-width:1.5px,color:#F3F4F6

class node_engineer,node_react,node_sse,node_m1_ui,node_m2_ui cBlue
class node_app,node_m1_api,node_m2_api,node_meta cAmber
class node_med,node_nar,node_det,node_ver cMint
class node_plan,node_run,node_tools,node_reg,node_disc cRose
class node_pol,node_prov,node_llm cViolet
class node_db,node_rep cTeal
```

</details>

---

## Two-Mode Design

### Mode 1 — Direct Verification & Self-Fixing Mediator (Default)

Single-shot prompts run through a strict, observable 5-stage SSE pipeline backed by `backend/app/mode1/`:

1. **Intent Narrower (`narrower.py`):** Classifies the prompt into a typed `IntentSpec` written ~80% of the way to ASD-STE100 (active voice, short declarative sentences, zero filler) and flags vague multi-component build goals for Mode 2 escalation.
2. **4-Provider Failover Execution (`model_policy.py`):** Routes primary generation across free-tier chains (Google AI Studio, NVIDIA NIM, Groq with an 8K TPM budget guard, OpenRouter `:free`, plus optional local Ollama fallback) via native `pydantic-ai` `ModelFallback`.
3. **Layer 3a — Deterministic Oracle (`deterministic.py`):** Executes generated Python inside `pydantic-monty==1.7.0` (with static `ty` checks), plus deterministic JSON schema parsing, word limits, filler stripping, and URL syntax validation.
4. **Layer 3b — Cross-Family Verifier (`verifier.py`):** Enforces `assert_cross_family` so the verifier always belongs to a **different model family** than the executor. Wraps candidate text inside `<candidate_output source="external_untrusted">` with tag neutralization so prompt injections inside drafts are treated strictly as data.
5. **Bounded Surgical Fixer & Rollback Gate (`mediator.py`):** Runs up to `max_repairs` (1 or 2) targeted passes. A **score-monotonicity rollback gate** restores the prior valid draft whenever a repair candidate regresses score or contract compliance.
6. **Provenance UI (`DiffInspector.tsx`):** Streams Myers line diffs (`diff@9.0.0`), executor vs. verifier family badges, latency breakdown, and issues-caught/fixed telemetry.

### Mode 2 — On-Demand Dynamic AI Orchestrator (Toggle)

Complex multi-tool goals switch to a hybrid human-in-the-loop DAG orchestrated by `backend/app/mode2/`:

- **17 Curated Free-Tier Tools + Live Discovery (`registry.py`, `discovery.py`):** Seeded in `backend/data/tools_registry.json` and augmented on demand by live search (Exa/Tavily when keyed, `ddgs==9.16.1` fallback) with **verbatim URL matching, HTTP 200 checks, and SSRF protection**.
- **Bounded 2–6 Node Kahn-Validated DAG (`planner.py`):** Enforces cardinality (`2 <= nodes <= 6`), unique node IDs, and **Kahn topological sort** cycle rejection before saving a plan.
- **Honest Execution Split (`tools.py`, `runner.py`):**
  - **5 scoped local `auto_exec` tools:** `web_search`, `url_fetch`, `python_sandbox`, `artifact_exporter`, `llm_reasoning` (guarded by `pydantic-ai-harness==1.0.0` `DetectLoops` and inter-step verification).
  - **12 external `guided_handoff` tools:** SaaS/open-source consoles (AWS Amplify Basic, Vercel, Supabase, Neon Postgres, Cloudflare Pages/Workers AI, Render, Firecrawl, Scrapling, API Anything, Bridge Anything, Remotion) pause cleanly behind **Outbound/Inbound Mediator Gates**—copying a verified prompt out and checking pasted artifacts before resuming.
- **SQLite WAL Persistence (`sqlite_store.py`):** Every node transition, `interrupt_id`, and `HandoffPacket` is persisted to SQLite WAL so reloading the browser with `?run_id=` cleanly re-hydrates paused drawers.
- **Interactive Graph UI (`Mode2Workspace.tsx`, `HandoffDrawer.tsx`):** Renders DAG layouts with `@dagrejs/dagre` + `@xyflow/react@13.0.3` and provides one-click prompt copy, artifact paste validation, and **Accept As-Is** warning overrides.

---

## 60-Second Judge Demo

> [!TIP]
> **Zero-key, zero-rate-limit evaluation:** Toggle **REPLAY ON** in the TopBar (enabled automatically when zero API keys are configured) to run every preset offline with **zero outbound HTTP calls** (`served_from_replay=true`). Completed live runs can also be snapshotted into SQLite with **Record to Replay** (`POST /api/v1/replay/record/{run_id}`).

| Preset Name | Mode | What It Proves |
| :--- | :--- | :--- |
| **Preset 1: Monty Self-Fix** *(Python Bug + Hallucination Trap)* | Mode 1 | Layer 3a `pydantic-monty` + `ty` catches an off-by-one loop and `list[str]` type mismatch; Layer 3b cross-family verifier catches hallucinated `import numpy_fast_avg` and missing `ValueError` guard; surgical fixer resolves **3/3 issues** in 1 pass with a highlighted Myers `DiffInspector`. |
| **Preset 2: Cross-Family Rollback** *(Strict JSON Contract)* | Mode 1 | Simulated primary verifier 429 triggers cross-family failover (`qwen` → `glm`). When the repair candidate drops JSON strictness (`0.91` → `0.58`), **score-monotonicity rollback** automatically restores the valid initial draft. |
| **Preset 3: $0/mo MVP Stack DAG** *(Hybrid Handoff)* | Mode 2 | Plans a 5-node hybrid DAG comparing AWS Amplify Basic vs. Vercel + Supabase. Executes `auto_exec` nodes, pauses at a SQLite-persisted `HandoffDrawer`, survives a full `page.reload()`, and resumes to `COMPLETED`. |

---

## Verification Proof

All checks below were verified against this repository snapshot (`EXIT=0` for the first 5 automated checks run in the current session):

| Check | Exact Command | Verified Result |
| :--- | :--- | :--- |
| **Backend Test Suite ($0 offline)** | `uv run pytest tests/ -q` | **98 passed in 22.07s** |
| **Mode 1 Verification Eval** | `uv run python benchmarks/mode1_verification_eval.py` | **10 cases \| `catch_rate=100.0%` (6/6) \| `regression_rate=0.0%` (0/4)** |
| **Python Lint** | `uv run ruff check backend tests` | **All checks passed!** |
| **Python Static Typecheck** | `uv run ty check backend/app` | **All checks passed!** |
| **Frontend Typecheck + Build** | `npm --prefix frontend run build` | **`tsc --noEmit && vite build` succeeded (built in 925ms)** |
| **Playwright E2E (Replay Mode)** | `frontend/node_modules/.bin/playwright test tests/e2e/test_app_playwright.spec.ts` | 2 specs covering Flow A (Preset 1) & Flow B (Preset 3 pause → reload → `COMPLETED`) with external LLM domains blocked |

---

## Quickstart

### 1. Install Dependencies

```bash
# Backend (Python 3.12+ / uv)
uv sync

# Frontend (Node 20+ / npm)
npm --prefix frontend install
```

### 2. Run Locally (Zero-Key Replay Mode Works Immediately)

```bash
# Terminal 1 — Backend API (port 8000)
uv run uvicorn backend.app.main:app --reload --port 8000

# Terminal 2 — Frontend Vite dev server (port 5173)
npm --prefix frontend run dev
```

Open `http://localhost:5173`. On startup, FastAPI idempotently seeds all checked-in `backend/data/replay_fixtures/*.json` presets into SQLite (`INSERT OR IGNORE`).

### 3. Optional: Enable Live Multi-Provider Routing

Copy `.env.example` to `.env` only when running live LLM calls:

```bash
cp .env.example .env
```

Optional environment keys from `.env.example`: `GEMINI_API_KEY`, `NVIDIA_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `EXA_API_KEY` / `TAVILY_API_KEY` (falls back to `ddgs==9.16.1`), and `OLLAMA_ENABLED` / `OLLAMA_BASE_URL` (local fallback).

> **Live-provider tips:** On OpenRouter `:free` models, enable the free-endpoint data policy toggle in your OpenRouter Privacy settings to prevent HTTP 404s. When running local Ollama, start it with `OLLAMA_CONTEXT_LENGTH=64000` to avoid truncating Mode 2 DAG context.

---

## Track 2: Irys Benchmark

As a separate Track 2 deliverable for **IRYS Presents Prove & Build (Irys AI Olympiad)**, [`benchmarks/irys-comparison.md`](benchmarks/irys-comparison.md) documents the complete 20-prompt (`P01–P20`, 80 total responses) head-to-head evaluation comparing **Irys vs. ChatGPT vs. Claude vs. Gemini** on a locked 0–10 rubric (`200` points max).

| Rank | Tool | Batch 1: Code (`P01–P05`) | Batch 2: Format (`P06–P10`) | Batch 3: Arch (`P11–P15`) | Batch 4: Traps (`P16–P20`) | Total (`/200`) | Score % |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **1** | **Claude** | **50 / 50** | **49 / 50** | **50 / 50** | 49 / 50 | **198** | **99.0%** |
| **2** | **ChatGPT** | **50 / 50** | 47 / 50 | **50 / 50** | 48 / 50 | **195** | **97.5%** |
| **3** | **Gemini** | 49 / 50 | **49 / 50** | 46 / 50 | **50 / 50** | **194** | **97.0%** |
| **4** | **Irys** | 47 / 50 | 45 / 50 | **50 / 50** | **50 / 50** | **192** | **96.0%** |

**Key takeaways:** Irys tied **#1 (`100/100`)** on **Architecture (`50/50`) & Traps (`50/50`)**, and **0/4 models scored `200/200`**—empirically validating Track 1's cross-family verification and deterministic oracle architecture. See the full per-prompt audit in [`benchmarks/irys-comparison.md`](benchmarks/irys-comparison.md).

---

<details>
<summary><strong>Locked Tech Stack & Zero-Cost Routing ($0 Spend)</strong></summary>

| Layer | Locked Version / Choice | Source |
| :--- | :--- | :--- |
| **API & SSE** | `fastapi==0.168.5` (native `fastapi.sse`) + `uvicorn[standard]>=0.34.0` | `pyproject.toml` |
| **Agent Framework** | `pydantic-ai==2.84.0` + `pydantic==2.14.4` + `pydantic-ai-harness==1.0.0` (`DetectLoops` only) | `pyproject.toml` |
| **Deterministic Sandbox** | `pydantic-monty==1.7.0` (Rust Python sandbox) + `ty>=0.0.1a1` | `pyproject.toml` |
| **Free Search Fallback** | `ddgs==9.16.1` (optional Exa / Tavily when keyed) | `pyproject.toml` |
| **Persistence** | `aiosqlite>=0.20.0` (SQLite WAL mode) | `pyproject.toml` |
| **Frontend UI** | `react@19.3.1` + `vite@8.4.2` + `tailwindcss@4.3.5` + `@xyflow/react@13.0.3` + `@dagrejs/dagre@^3.1.5` + `diff@9.0.0` | `frontend/package.json` |
| **E2E Testing** | `@playwright/test@^1.66.1` | `frontend/package.json` |
| **Routing Policy** | Narrower / Executor / Verifier / Fixer / Planner chains across `google:*`, `nim:*`, `groq:*`, `openrouter:*:free`, and optional `ollama:*` | `backend/app/router/model_policy.py` |

- **Design system:** Dark editorial technical workbench (`#0B0D10` canvas, `#12161C` panels, `#1B212B` elevated, `#10B981` emerald primary accent, `#F59E0B` amber replay/handoff status, `#EF4444` red deterministic fail). See [`DESIGN.md`](DESIGN.md).
- **MCP hygiene:** Every optional MCP toolset entry in `backend/data/tools_registry.json` sets `"include_instructions": false`.

</details>

<details>
<summary><strong>Repository Layout & Key API Endpoints</strong></summary>

```text
backend/
  app/
    main.py                  # FastAPI entrypoint, WAL init, replay fixture seeding
    config.py                # pydantic-settings configuration
    schemas.py               # IntentSpec, VerificationReport, DAGPlan, HandoffPacket
    api/
      routes_meta.py         # /health, /models, /replay/fixtures, /replay/record/{run_id}
      routes_mode1.py        # /mode1/mediate (SSE)
      routes_mode2.py        # /tools, /mode2/plan, /mode2/runs/{id}, stream & resume (SSE)
    mode1/
      narrower.py            # IntentSpec narrower (~80% ASD-STE100)
      deterministic.py       # Layer 3a: pydantic-monty + ty + JSON/word/URL checks
      verifier.py            # Layer 3b: cross-family verifier + prompt-injection isolation
      mediator.py            # SSE stream, surgical fixer, score-monotonicity rollback
    mode2/
      registry.py            # 17-tool registry loader (5 auto_exec / 12 guided_handoff)
      discovery.py           # Live tool discovery + HTTP 200 / SSRF gate
      planner.py             # Bounded 2–6 node Kahn cycle-checked DAG planner
      tools.py               # 5 scoped local auto_exec tools
      runner.py              # Hybrid DAG runner, SQLite pause/resume, secret sanitization
    router/
      model_policy.py        # Failover chains & cross-family selection
      providers.py           # Provider registry & model ID validation
    storage/
      sqlite_store.py        # SQLite WAL persistence
      replay.py              # Offline replay fixture playback & seeding
  data/
    tools_registry.json      # 17 curated free-tier tools + MCP server stub
    replay_fixtures/         # 5 checked-in JSON fixtures (including 3 golden presets)
benchmarks/
  mode1_verification_eval.py # 10-case deterministic oracle benchmark
frontend/
  src/
    App.tsx                  # Workbench shell & ?run_id= URL sync
    api/sseClient.ts         # Typed SSE streaming client
    components/              # TopBar, Mode1Workspace, Mode2Workspace, DiffInspector, DAGNodeCard, HandoffDrawer
tests/
  test_*.py                  # 98 offline pytest tests
  e2e/test_app_playwright.spec.ts
```

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Configured providers, `monty_ready`, `sqlite_wal`, replay fixture count |
| `GET` | `/api/v1/models` | Catalog of configured free-tier models (`?refresh=true` refreshes OpenRouter) |
| `GET` | `/api/v1/tools` | Curated 5 `local_executable` + 12 `external_closed` tools + MCP entries |
| `GET` | `/api/v1/replay/fixtures` | Lists seeded offline replay fixtures |
| `POST` | `/api/v1/replay/record/{run_id}` | Snapshots a completed Mode 1 or Mode 2 run into SQLite replay storage |
| `POST` | `/api/v1/mode1/mediate` | Streams Mode 1 verification & repair pipeline over SSE |
| `POST` | `/api/v1/mode2/plan` | Plans and Kahn-validates a bounded 2–6 node Mode 2 DAG |
| `GET` | `/api/v1/mode2/runs/{run_id}` | Re-hydrates persisted workflow state across browser reloads |
| `POST` | `/api/v1/mode2/runs/{run_id}/stream` | Streams Mode 2 `auto_exec` execution until pause or `COMPLETED` |
| `POST` | `/api/v1/mode2/runs/{run_id}/nodes/{node_id}/resume` | Validates `interrupt_id` + pasted handoff artifact and resumes DAG over SSE |

</details>
