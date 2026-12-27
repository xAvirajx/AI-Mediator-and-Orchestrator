# Live Agent QA & Hackathon Judge Audit

**App Under Test:** `http://localhost:5173` (`AI Verification Mediator`)  
**Audit Method:** Interactive live browser testing in Chrome (no `pytest`, `ruff`, `ty`, Playwright scripts, source edits, or `.env` inspection).  
**Date:** December 27, 2026

> **Evidence Note:** All tests on `http://localhost:5173` were directly executed and captured in the host-verified browser session (`0` browser console errors across the entire run; screenshots verified under `browser_evidence/`). External handoff URL checks (`https://aws.amazon.com/amplify/` and `https://supabase.com`) were inspected from the subagent's secondary tabs; because the live tab returned to `http://localhost:5173` at step end, those external origins are noted as secondary observations rather than host-verified screenshots, and live snake-game external execution was blocked upstream by the reproducible `POST /api/v1/mode2/plan` `HTTP 500` crash.

---

## 1. Executive Verdict

**Verdict: PARTIAL (Strong Replay Demo, Broken Live Critical Path) — Score: `5.5 / 10`**

This app has genuinely strong engineering bones and a sharp hackathon-ready visual identity: the dark-mode terminal aesthetic, `DiffInspector` (`diffLines` / `diffWords` with score-monotonicity rollback), SQLite `?run_id=` reload persistence on paused HITL handoffs, `Record to Replay`, and the honest hybrid `auto_exec` / `guided_handoff` DAG model all *look and feel* like a real product — **when Replay Mode is ON**.

**When Replay Mode is turned OFF (real live usage), the product currently breaks in front of a judge:**
1. **Mode 2 live DAG planning crashes 5/5 times (`HTTP 500 Internal Server Error`)** after hanging ~75–80 seconds across 3 different models (`google:gemini-3.5-flash-lite`, `groq:openai/gpt-oss-120b`, `google:gemma-4-31b-it`) and with `Live web discovery` both ON and OFF.
2. **Mode 1's default executor (`nim:qwen/qwen4-35b-a3b`) times out at 60 seconds 2/2 times** with zero primary-executor failover.
3. **Mode 1's verification pipeline hurts itself on real prompts:** it attached `json_parse` to a `python_code` task (`DET-JSON-1: Invalid JSON` on valid Python that passed Monty!), and the cross-family verifier hallucinated `"Draft:"` wrapper text not present in the actual output (`FMT-OUT-1`, `FMT-JSON-1`, `BLOAT-001`).

**Bottom line:** Right now, this is a **compelling 9/10 offline Replay demo** paired with a **3.5/10 live experience**. Fixing the `HTTP 500` Mode 2 crash, switching the default model (or adding primary failover), and stripping the `json_parse` / `"Draft:"` wrapper bugs will immediately turn this into a genuinely judge-winning live demo.

---

## 2. Feature-by-Feature Coverage Matrix

| Phase | Feature / Control | Status | Observed Latency | Observed Behavior & Console/Network Evidence |
|---|---|---:|---:|---|
| Phase 1 | Initial load (`http://localhost:5173`) | **PARTIAL** | Fast | `0` JS console errors; all `/api/v1/health`, `/models`, `/tools` returned `200 OK`. **Defect:** immediately redirected to prior run `/?run_id=m2_5310bcaa646d` in Mode 2 instead of a clean Mode 1 landing screen. |
| Phase 1 | Top Bar & Mode 1 / Mode 2 Toggle | **PARTIAL** | Instant | Labels clear (`MODE 1 · MEDIATOR` / `MODE 2 · DAG`, `Mode 1` / `Mode 2 DAG`, `Replay Mode`). At ~720px container width, pills wrap onto 2 lines; switching back to `Mode 1` leaves `?run_id=m2_...` in URL. |
| Phase 1 | Executor Model Dropdown | **PASS** | Instant | Lists all 12 models cleanly (`nim:qwen/qwen4-35b-a3b ●` default, 3 NIM, 4 Google, 2 Groq, 2 OpenRouter, 1 `ollama:gemma4:12b (key unset)`). Native `<select>` popup renders white in dark mode. |
| Phase 1 | Replay Mode Toggle | **PARTIAL** | Instant | Visually clear amber `REPLAY ON` state (`aria-checked="true"`). **Defect:** resets to OFF after browser reload even when reloaded URL is a Replay run. |
| Phase 2 | Preset 1: Monty Self-Fix (Replay ON) | **PASS** | `1240 ms` wall (`684 ms` UI) | `POST /api/v1/mode1/mediate` `200 OK`. Amber `REPLAY` pill, `qwen → gemma`, `repairs: 1`, `caught: 3`, `DET PASS`, `monty: passed`, `score: 32% → 98%`. Clean `DiffInspector` (`+4/-5` diff, `MONTY-01`, `MONTY-02`, `XFAM-01`). `Copy` → `Copied`. |
| Phase 2 | Preset 2: Cross-Family Rollback (Replay ON) | **PASS** | `669 ms` wall (`521 ms` UI) | `POST /api/v1/mode1/mediate` `200 OK`. Shows `failover`, `ROLLBACK`, `REPLAY`, `qwen → glm`. Final output strictly obeys raw JSON contract (zero markdown fences). `DiffInspector` clearly explains rollback (`0.91 → 0.58`). |
| Phase 2 | Preset 3: `$0/mo` MVP Stack DAG (Replay ON) | **PASS** | `729 ms` wall (`315 ms` UI) | Cleanly switched to Mode 2 (`/?run_id=m2_ce17a8383fd2`), planned 5 nodes (`3 auto_exec`, `2 guided_handoff`). No overlapping nodes. |
| Phase 2 | DAG Canvas Zoom / Fit / Inspector | **PASS** | Instant | Zoom In (`+`), Zoom Out (`-`), and Fit View (`[ ]`) visibly transformed nodes and restored framing. Clicking `cost_cap_check` and `handoff_amplify` updated inspector cleanly. Long node ID `handoff_vercel_supabase` truncates (`handoff_vercel_supaba...`). |
| Phase 2 | Copy Verified Prompt + SQLite Reload Persistence | **PASS** | Instant | `Copy Verified Prompt` → `Copied Prompt`. Full browser reload at `/?run_id=m2_ce17a8383fd2` fetched `GET /api/v1/mode2/runs/m2_ce17a8383fd2` (`200 OK`) and restored exact paused `handoff_amplify` drawer (`int_a30eaadae77e`) with zero data loss. |
| Phase 2 | Negative Test: Empty Paste Resume | **PARTIAL** | Instant | Did not crash or advance (`0` network requests). Showed `INBOUND GATE WARNING` (`FAIL 20%`, `"Pasted output is empty..."`). **Defect:** still offered **`Accept As-Is & Continue`** on completely empty input! |
| Phase 2 | Preset 3 Resume to `COMPLETED` (Replay ON) | **PASS** | `1182 ms` wall (`481 ms` UI) | Completed `handoff_amplify` (`24ms`), paused at `handoff_vercel_supabase` (`int_554d0b3af2e2`), resumed to `status: COMPLETED` (`synthesize_decision` 155ms, recommendation table). |
| Phase 3 | Prompt A — `"I want to build a cricket game."` (Default `nim:qwen/qwen4-35b-a3b`) | **FAIL** | `~60 s` | `Ctrl+Enter` worked. `POST /api/v1/mode1/mediate` SSE streamed `narrowing` → `executing` → `event: run_error` (`ModelRequestTimeout` after 60s). No primary failover. Stage label stuck on `"Streaming primary executor..."`. |
| Phase 3 | Prompt A Retry (`google:gemini-3.5-flash-lite`) | **PARTIAL** | `71623 ms` UI | Completed (`google → openai`, `DET PASS`, `repairs: 1`, `caught: 2`, `60% → 93%`). **Defects:** `suggest_mode2_escalation: false` (no Mode 2 banner for vague multi-component build goal); dumped rigid AAA `Unreal Engine 5.3` / `C++` / `PC` / `Console` JSON spec. |
| Phase 3 | Prompt B — `parse_price` (Default `nim:qwen/qwen4-35b-a3b`) | **FAIL** | `~60 s` | Timed out at 60s with `ModelRequestTimeout`. IntentSpec mistakenly attached `json_parse` to a Python code task. |
| Phase 3 | Prompt B Retry (`google:gemini-3.5-flash-lite`) | **PARTIAL** | `72931 ms` UI | Single fenced Python block (no prose outside), `monty: passed`, `ROLLBACK`, `google → groq (failover)`. **Defects:** false-positive `DET-JSON-1` (`DET FAIL` on valid Python!); verifier flagged non-existent `"Draft:"` wrapper (`FMT-OUT-1`, `FMT-JSON-1`); generated code returns `55.0` for `"5-5"` and `1020.0` for `"$10abc20"`. |
| Phase 3 | Mode 1 `Copy` & `Record to Replay` | **PASS** | Instant | `Copy` → `Copied`. `POST /api/v1/replay/record/m1_788c0428206a` → `200 OK` (`{"cache_key":"rec_m1_m1_788c0428206a","saved":true}`), button updated to disabled `Saved to Replay`. |
| Phase 3 | Prompt C — Model Switch (`google:gemini-3.5-flash-lite`, 3 bullets ≤15w) | **PASS** (with advisory bug) | `29495 ms` UI | Switch took effect, verifier stayed cross-family (`google:gemini-3.5-flash-lite → nim:qwen/qwen4-35b-a3b`). Returned **exact 3 bullets** (`10`, `10`, `11` words — all ≤15w). **Defect:** advisory `BLOAT-001` hallucinated `"Draft:"` wrapper text. |
| Phase 4 | `Tool Registry (17)` Modal/Grid | **PASS** | Instant | Clean 2-column grid showing all 17 tools (`5 auto_exec`, `12 guided_handoff`), zero clipping, closes cleanly. |
| Phase 4 | Mode 2 Live `Plan DAG` (`Build a simple browser snake game...`) | **FAIL (P0)** | `~75–80 s` × 5 | **`POST /api/v1/mode2/plan` returned `HTTP 500 Internal Server Error` 5/5 times** across `google:gemini-3.5-flash-lite` (`Live web discovery` ON ×2 & OFF ×1), `groq:openai/gpt-oss-120b` (OFF), and `google:gemma-4-31b-it` (OFF). UI showed only bare `HTTP 500` above stale Preset 3 run. |
| Phase 4 | Mode 2 `Load MVP Stack Preset` (Replay OFF) | **PARTIAL** | Instant | Replaced textarea text only; fired `0` requests, left `Live web discovery` unchecked, left red `HTTP 500` banner and stale `m2_ce17a8383fd2` DAG visible (inconsistent with Mode 1's Preset 3 auto-plan). |
| Phase 4 | Mode 2 `Plan DAG` + `Execute Workflow` (Replay ON) | **PASS** | `699 ms` plan / `284 ms` exec | Re-planned cleanly to `/?run_id=m2_465a637d2434` and paused on `handoff_amplify` (`int_71f145d7580e`). |
| Phase 4 | Handoff Drawer `Hide` / Reopen | **PASS** | Instant | `Hide` collapsed drawer and exposed clear full-width reopen banner: `"Paused at handoff_amplify (AWS Amplify Basic) — Click to reopen Handoff Drawer"`. Reopened with zero state loss. |
| Phase 4 | Negative Test: Inbound Gate `"done"` | **PASS** | Fast | `POST .../resume` → `200 OK` (SSE `handoff_validating` → `handoff_validation_warning`). Rejected `"done"` cleanly: `FAIL · 20%`, `[blocking] INB-GATE-1 (deterministic_python): Pasted output looks incomplete (4 chars; expected >= 12).`, kept run paused (`AWAITING_HANDOFF`). |
| Phase 4 | Mode 2 `Record to Replay` | **PASS** | Fast | `POST /api/v1/replay/record/m2_ce17a8383fd2` → `200 OK` (`{"cache_key":"rec_m2_m2_ce17a8383fd2","saved":true}`), button updated to disabled `Saved to Replay`. |

---

## 3. Real-World External Handoff Audit (Mode 2)

### A. Live Snake Game Goal (`"Build a simple browser snake game with a high-score leaderboard and deploy it for free"`)
- **Outcome:** **BLOCKED at `Plan DAG` (`HTTP 500 Internal Server Error`)** across every tested live configuration:

| Attempt | Executor Model | Live Web Discovery | Elapsed | Status |
|---|---|---|---:|---|
| 1 | `google:gemini-3.5-flash-lite` | Checked | ~80 s | `HTTP 500` (`Internal Server Error`) |
| 2 | `google:gemini-3.5-flash-lite` | Checked | ~75 s | `HTTP 500` (`Internal Server Error`) |
| 3 | `google:gemini-3.5-flash-lite` | Unchecked | ~75 s | `HTTP 500` (`Internal Server Error`) |
| 4 | `groq:openai/gpt-oss-120b` | Unchecked | ~75 s | `HTTP 500` (`Internal Server Error`) |
| 5 | `google:gemma-4-31b-it` | Unchecked | ~75 s | `HTTP 500` (`Internal Server Error`) |

Because `POST /api/v1/mode2/plan` fails before generating any DAG nodes, a real user cannot plan, execute, or deploy the snake game goal in live Mode 2 at all.

### B. Preset 3 Guided Handoff Landing URL & UX Fit Audit
Because the app's `Tool Registry (17)` and Preset 3 handoff drawer link directly to generic product root URLs, we audited the two Preset 3 handoff URLs:

1. **`handoff_amplify` → `https://aws.amazon.com/amplify/`**
   - **Landing Page vs. Expected Action:** Lands on the generic AWS Amplify **marketing homepage** (`0` prompt boxes/textareas, login wall to AWS Console), not an AI chat tool or the IAM / AWS Budgets / Amplify Console deep link.
   - **Prompt Mismatch:** The drawer tells the user *"Copy the verified prompt below and run it in the external tool"* and injects `<upstream_artifact node_id="cost_cap_check" verified="true">` XML tags designed for an LLM — **there is nowhere on `aws.amazon.com/amplify/` to paste a prompt.**
2. **`handoff_vercel_supabase` → `https://supabase.com`**
   - **Landing Page vs. Expected Action:** Lands on the generic Supabase **marketing homepage** (`0` prompt boxes/textareas, requires clicking `Sign in` / `Start your project` or navigating to `Pricing`/`Docs`).
   - **Prompt Mismatch:** Same fundamental flaw — the prompt mentions checking Supabase Free quotas and pairing with Vercel Hobby (`https://vercel.com`), which is a manual docs/dashboard lookup or an AI research question, not something you can paste into `supabase.com`.

*(Note: `internal` node `synthesize_decision · llm_reasoning` also displays `VERIFIED URL: https://ai.pydantic.dev`, which is misleading to a user inspecting the node — it is the library docs site, not an artifact or tool destination.)*

---

## 4. Problem Statement Fulfillment Analysis

### Mode 1 — Single-Tool Verification Tax
- **Where it succeeded:**
  - Strict constraint enforcement worked on Prompt C (`3` bullets, `10/10/11` words ≤ 15w) with cross-family verification (`google → qwen`).
  - `DiffInspector` (`diffLines` / `diffWords`) + score-monotonicity rollback + `monty` runtime checks make verification genuinely transparent and auditable (best-in-class UI concept).
  - `Ctrl+Enter`, `Copy`, and `Record to Replay` all work cleanly.
- **Where it failed a real human user:**
  - **60s timeouts with zero executor failover** on the default `nim:qwen/qwen4-35b-a3b` model.
  - **False-positive `DET-JSON-1` check on Python code** corrupted scoring (`49%`) and triggered rollback on valid code.
  - **Verifier `"Draft:"` wrapper leak** (`FMT-OUT-1`, `FMT-JSON-1`, `BLOAT-001`) caused the verifier to critique its own prompt scaffolding instead of the actual response.
  - **Weak handling of ambiguous build goals:** `"I want to build a cricket game."` did not trigger Mode 2 escalation (`suggest_mode2_escalation: false`) and returned a rigid Unreal Engine 5.3 JSON blob instead of clarifying questions or a practical plan.
  - **Slow live turnaround:** `29s–73s` per Mode 1 run even on `gemini-3.5-flash-lite`.
  - **Incomplete edge-case checking on `parse_price`:** accepted `"5-5"` (`55.0`) and `"$10abc20"` (`1020.0`).

### Mode 2 — Multi-Tool Orchestration Tax
- **Where it succeeded:**
  - Honest hybrid DAG architecture (`auto_exec` vs `guided_handoff`), clean visual graph with zoom/fit controls, SQLite `?run_id=` reload persistence with zero data loss, clear `Hide`/reopen banner, working `"done"` inbound verification gate (`INB-GATE-1`), and working `Record to Replay`.
- **Where it failed a real human user:**
  - **Complete live failure:** `POST /api/v1/mode2/plan` returns unhandled `HTTP 500` after ~75s on every model and discovery mode.
  - **Prompt-box mismatch in `guided_handoff` instructions:** tells users to *"paste the prompt"* into non-AI websites (`aws.amazon.com/amplify/`, `supabase.com`) with marketing root URLs instead of deep links or clear human checklists.
  - **Empty-paste override hazard:** shows `"Accept As-Is & Continue"` even when the paste box is literally empty (`0` chars).

---

## 5. Prioritized Bug & UX Defect List

### P0 — Showstoppers / Broken Core Promise
1. **Live Mode 2 `POST /api/v1/mode2/plan` reproducibly returns `HTTP 500 Internal Server Error` (~75–80s hang)**
   - **Repro:** Mode 2 DAG, `Replay Mode` OFF, goal `"Build a simple browser snake game with a high-score leaderboard and deploy it for free"`, click `Plan DAG`.
   - **Scope:** Fails 5/5 times across `google:gemini-3.5-flash-lite` (`Live web discovery` ON & OFF), `groq:openai/gpt-oss-120b` (OFF), and `google:gemma-4-31b-it` (OFF).
   - **Evidence:** Plain-text `500 Internal Server Error` from uvicorn; UI shows only bare `HTTP 500` with stale previous DAG underneath.
2. **Default Mode 1 executor (`nim:qwen/qwen4-35b-a3b`) times out at 60s with zero primary failover**
   - **Repro:** Mode 1, `Replay Mode` OFF, leave default model selected, run Prompt A or Prompt B.
   - **Evidence:** `POST /api/v1/mode1/mediate` streams `narrowing` → `executing` → `event: run_error` (`ModelRequestTimeout: Request to model 'qwen/qwen4-35b-a3b' timed out after 60 seconds`).

### P1 — Major UX Friction, Verification Bugs & Misleading Behavior
3. **False-positive `json_parse` deterministic check attached to `python_code` tasks**
   - **Repro:** Mode 1, `Replay Mode` OFF, `google:gemini-3.5-flash-lite`, Prompt B (`parse_price`).
   - **Evidence:** `output_format: "python_code"` received `deterministic_checks: ["python_monty", "json_parse"]`, producing blocking `DET-JSON-1: Invalid JSON: Expecting value at line 1.` (`DET FAIL` while `monty: passed`), tanking score to `49%` and triggering unnecessary rollback.
4. **Cross-family verifier critiques internal `"Draft:"` / diagnostic wrapper text**
   - **Repro:** Mode 1, `Replay Mode` OFF, Prompts B & C.
   - **Evidence:** Verifier emitted `FMT-OUT-1`, `FMT-JSON-1`, and advisory `BLOAT-001` referencing `"Draft:"` labels and diagnostic wrappers not present in the actual output stream.
5. **Mode 2 `guided_handoff` UX assumes every external tool is a chat prompt box**
   - **Repro:** Inspect Preset 3 `handoff_amplify` (`https://aws.amazon.com/amplify/`) and `handoff_vercel_supabase` (`https://supabase.com`).
   - **Evidence:** Generic marketing root URLs with no prompt input, paired with `"run this prompt"` instructions and raw `<upstream_artifact>` XML tags.
6. **`Accept As-Is & Continue` override shown on completely empty paste box**
   - **Repro:** Pause on `handoff_amplify`, leave textarea empty, click `Verify & Resume`.
   - **Evidence:** Gate catches `[blocking] Pasted output is empty` (`FAIL 20%`), yet still renders `"Accept As-Is & Continue"`.
7. **Mode 1 fails to escalate vague multi-component build goal to Mode 2**
   - **Repro:** Mode 1, `Replay Mode` OFF, `google:gemini-3.5-flash-lite`, `"I want to build a cricket game."`
   - **Evidence:** `suggest_mode2_escalation: false`; no escalation banner; outputs hardcoded `Unreal Engine 5.3` / `PC` / `Console` JSON spec.
8. **Opaque Mode 2 error banner & stale previous run left visible**
   - **Repro:** Trigger `HTTP 500` on `Plan DAG` or click `Load MVP Stack Preset` with `Replay Mode` OFF.
   - **Evidence:** Error box shows literally `HTTP 500`; stale `m2_ce17a8383fd2 · COMPLETED` (`REPLAY MODE`) card stays rendered under the new goal.

### P2 — Visual, State & Cosmetic Polish
9. **Initial load to `http://localhost:5173` auto-opens a previous `?run_id=` Mode 2 run** instead of starting clean in Mode 1.
10. **TopBar `Replay Mode` toggle resets to OFF on page reload**, desyncing the header control from a reloaded `REPLAY` run (`?run_id=...`).
11. **Stuck pipeline caption (`"Streaming primary executor..."`)** remains displayed above the red `ERROR` banner after a 60s timeout.
12. **Switching from Mode 2 to `Mode 1` leaves `?run_id=m2_...` in the browser URL.**
13. **`Execute Workflow` stays enabled/green while paused at `AWAITING_HANDOFF`.**
14. **Responsive wrapping & truncation (~720px container width):** TopBar pills wrap to 2 lines, Preset 2 telemetry wraps to 3 rows, `handoff_vercel_supabase` truncates to `handoff_vercel_supaba...`, and native `<select>` dropdown opens with a white background in dark mode.
15. **Misleading `VERIFIED URL: https://ai.pydantic.dev`** displayed on internal `auto_exec` `llm_reasoning` nodes (e.g., `synthesize_decision`).
16. **Inconsistent Preset button behavior:** Mode 1's `Preset 3` switches + auto-plans; Mode 2's `Load MVP Stack Preset` only fills text without clearing errors or stale DAG state.

---

## 6. Judge-Readiness Top 5 Fixes

1. **Fix the `POST /api/v1/mode2/plan` `HTTP 500` crash AND surface real error JSON** (timeout/provider/validation details) instead of plain `"HTTP 500"`, clearing stale previous DAG runs when a new `Plan DAG` starts.
2. **Change the default executor off timing-out `nim:qwen/qwen4-35b-a3b`** (e.g., to `google:gemini-3.5-flash-lite` or `groq:openai/gpt-oss-120b`) **and add automatic primary-executor failover** mirroring the verifier's failover.
3. **Fix Mode 1 verification hygiene:** never attach `json_parse` when `output_format == "python_code"`, and strip/isolate `"Draft:"` wrapper text before cross-family verification so `FMT-OUT-1` / `BLOAT-001` hallucinations disappear.
4. **Make `guided_handoff` instructions match real non-AI websites:** distinguish *chat/prompt tools* (copy-ready prompt) from *cloud dashboards/docs* (actionable checklist + deep console/pricing URL), and **hide `Accept As-Is & Continue` when the paste box is empty**.
5. **Polish first-impression & escalation flow:** land on clean Mode 1 on `/`, trigger the Mode 2 escalation banner on vague multi-component build prompts (`"I want to build a cricket game."`), and sync the TopBar `Replay Mode` toggle when reloading a replay `?run_id=`.

---

### Verified Host-Captured Screenshots Referenced
- `browser_evidence/694f9a29-8e13-4cb2-85e8-c4d201b64346/final_step_32.png` — Completed Preset 3 DAG & `synthesize_decision` inspector (`VERIFIED URL: https://ai.pydantic.dev`, TopBar wrapping).
- `browser_evidence/694f9a29-8e13-4cb2-85e8-c4d201b64346/final_step_80.png` — Mode 1 Prompt A (`"I want to build a cricket game."`) `DiffInspector` (`google → openai`, `60% → 93%`, `+2/-2` JSON diff).
- `browser_evidence/694f9a29-8e13-4cb2-85e8-c4d201b64346/final_step_108.png` — Mode 2 live `Plan DAG` failure (`HTTP 500` above stale `m2_ce17a8383fd2 · COMPLETED` Replay run).
- `browser_evidence/694f9a29-8e13-4cb2-85e8-c4d201b64346/final_step_135.png` — `Load MVP Stack Preset` clicked with `Replay Mode` OFF (text replaced, `HTTP 500` & stale DAG retained).
- `browser_evidence/694f9a29-8e13-4cb2-85e8-c4d201b64346/final_step_152.png` — Re-planned Preset 3 DAG (`m2_465a637d2434`) paused at `handoff_amplify` (`awaiting_handoff`).
