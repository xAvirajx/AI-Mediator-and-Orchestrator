# AI Verification Mediator & On-Demand Orchestrator

A dual-mode AI workbench built with **FastAPI `0.168.5` (native `fastapi.sse`)**, **Pydantic AI V2 `2.84.0`**, **`pydantic-monty==1.7.0`**, **SQLite WAL**, and **React 19 + Vite + Tailwind CSS v4 + `@xyflow/react@13.0.3`**.

- **Mode 1 (Verification Mediator):** Intent Narrower → Primary Executor → Layer 3a deterministic Python / Monty sandbox (`ty`) → Layer 3b Cross-Family Verifier → Bounded Surgical Fixer with score-monotonicity rollback and Myers `DiffInspector` (`diff@9.0.0`).
- **Mode 2 (On-Demand DAG Orchestrator):** Kahn-validated 2–6 node hybrid DAG mixing `auto_exec` scoped tools and `guided_handoff` HITL checkpoints persisted in SQLite WAL across browser reloads.

## Quickstart

### 1. Install Dependencies

```bash
# Backend (Python 3.13 + uv)
uv sync

# Frontend (Node 20+ / npm)
npm --prefix frontend install
```

### 2. Configure Environment (Optional for Replay Mode)

Copy `.env.example` to `.env` only when running live multi-provider calls:

```bash
cp .env.example .env
```

Keys in `.env.example`:

- `GEMINI_API_KEY` — Google Gemini / Gemma free tier (`google:*`)
- `NVIDIA_API_KEY` — NVIDIA NIM (`nim:*`)
- `GROQ_API_KEY` — Groq (`groq:*`, 8K TPM budget guard)
- `OPENROUTER_API_KEY` — OpenRouter free models (`openrouter:*:free`)
- `EXA_API_KEY` / `TAVILY_API_KEY` — Optional Mode 2 live web discovery (falls back to `ddgs==9.16.1`)
- `OLLAMA_ENABLED=false`, `OLLAMA_BASE_URL=http://127.0.0.1:11434/v1` — Local fallback

> **Troubleshooting Live Providers:**
> - **OpenRouter 404 on `:free` endpoints:** In your OpenRouter account Privacy settings, enable the free-endpoint / data-policy toggle so `:free` routes are allowed.
> - **Ollama context truncation:** Start Ollama with `OLLAMA_CONTEXT_LENGTH=64000` to avoid silently clipping Mode 2 DAG context and verification prompts.

### 3. Run Locally

```bash
# Terminal 1 — Backend API (port 8000)
uv run uvicorn backend.app.main:app --reload --port 8000

# Terminal 2 — Frontend Vite dev server (port 5173)
npm --prefix frontend run dev
```

Open `http://localhost:5173`. On startup, FastAPI idempotently seeds all checked-in `backend/data/replay_fixtures/*.json` presets into SQLite (`INSERT OR IGNORE`).

## Zero-Network Replay Mode Demo Guide

Toggle **REPLAY ON** in the TopBar (automatically active when zero API keys are configured) to run all 3 golden presets with **zero outbound HTTP calls** (`served_from_replay=true`):

1. **Preset 1: Monty Self-Fix** (Mode 1) — Shows Layer 3a Monty catch + cross-family catch of a hallucinated import and off-by-one bug, surgical repair, and highlighted Myers `DiffInspector`.
2. **Preset 2: Cross-Family Rollback** (Mode 1) — Shows cross-family failover, strict JSON contract enforcement, and score-monotonicity rollback preserving the valid initial draft.
3. **Preset 3: $0/mo MVP Stack DAG** (Mode 2) — Plans a 5-node hybrid DAG comparing AWS Amplify Basic vs. Vercel + Supabase, pauses at a SQLite-persisted `HandoffDrawer`, survives a full `page.reload()`, and resumes to `COMPLETED`.

You can snapshot any completed Mode 1 or Mode 2 run into SQLite with the **Record to Replay** button (`POST /api/v1/replay/record/{run_id}`).

## Verification & Checks

```bash
uv run pytest tests/ -q
uv run python benchmarks/mode1_verification_eval.py
uv run ruff check backend tests
uv run ty check backend/app
npm --prefix frontend run build
frontend/node_modules/.bin/playwright test tests/e2e/test_app_playwright.spec.ts
```
