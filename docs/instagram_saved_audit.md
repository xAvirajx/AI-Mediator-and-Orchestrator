# Instagram Saved Reels & Posts Audit

**Account:** `@_aviraj_88` (`https://www.instagram.com/_aviraj_88/saved/`)  
**Audit Date:** December 27, 2026 (100% read-only; no posts modified, unsaved, liked, or followed; no rate limits or login walls encountered)  
**Project Context Evaluated Against:** `AGENTS.md` and `docs/VERTICAL_SLICES.md` (Irys Hackathon MVP due Dec 31, 2026 — FastAPI `0.168.5`, Pydantic AI `2.84.0`, `pydantic-ai-harness==1.0.0` [`DetectLoops` only], `pydantic-monty==1.7.0`, SQLite WAL, React `19.3.1` + Tailwind `4.3.5` + `@xyflow/react@13.0.3`, Exa → Tavily → `ddgs==9.16.1` + Jina Reader, optional FastMCP `4.2.11` with `include_instructions=False`, 4-Day Cut List, Antigravity 20K skill/MCP token budget).

> **Note:** Several high-signal repos were verified online via web search on Dec 27, 2026. Items gated behind "comment keyword for DM" with no public repo name are flagged accordingly.

---

## 1. Audit Coverage Summary

### All 33 Saved Collections Found on Profile
`All posts`, `Audio`, `Comedy & Memes`, `Mindset & Motivation`, `GitHub Repos & Open-Source`, `Culture & Lifestyle`, `Other`, `History & Science`, `Photography`, `Automotive & Cars`, `Travel & Places`, `Food & Recipes`, `Fitness & Health`, `Sports`, `Gaming`, `edits`, `Cinema & Entertainment`, `Music & Audio`, `DHH & Hip-Hop`, `Career & Jobs`, `Finance & Investing`, `Business & Startups`, `UI/UX & Design`, `Hackathon`, `Tech Tips & Utilities`, `Gadgets & Hardware`, `AI Tools & Coding`, `AI Models & Releases`, `Anime & Manga`, `Design & UI`, `Art & Creativity`, `Books & Writing`, `Avi na manav`.

### Scan Coverage & Counts
| Collection | Category Match | Items Reviewed | Total Visible | Relevant Items Extracted | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| `GitHub Repos & Open-Source` | GitHub repos | 40 | ≥ 48 | 40 | Stopped at 40-item cap |
| *(none matching Search / Research / Discovery / Resources)* | Search | 0 | 0 | 0 | No such collection exists on profile |
| `AI Tools & Coding` | AI | 40 | ≥ 48 | 38 | Stopped at 40-item cap; 2 pure meme/clipping posts skipped |
| `AI Models & Releases` | AI | 19 | 19 | 19 | Complete scan |
| `All posts` (Unsorted Catch-All) | Unsorted | 60 | ≥ 84 | 20 | Stopped at 60-item cap; **2 duplicates skipped** (`@laeshaai` `DhYpEgxBcLU`, `@codernormie` `DhVCr4shv1I`) |
| **Total** | — | **159** | **≥ 199** | **117** | **2 duplicates skipped** |

> **Unscanned Tech-Adjacent Collections (Available for a Second Pass):** `UI/UX & Design`, `Hackathon`, `Tech Tips & Utilities`, `Gadgets & Hardware`, `Design & UI`. The `GitHub Repos & Open-Source` (≥ 8 more), `AI Tools & Coding` (≥ 8 more), and `All posts` (≥ 24 more) grids also continue beyond the scope cap.

---

## 2. Bucket A — Use RIGHT NOW for the Irys Hackathon MVP (Dec 27–31, 2026)

Only high-ROI, zero-bloat items that respect `AGENTS.md`, locked Dec-2026 pins, and the 4-Day Cut List.

| Item / Repo | From Collection | Exact Slice It Fits (Slice 1–5) | Exactly How We Will Use It | Effort (Mins) | Cut-List Safe? (Yes/No) |
| --- | --- | --- | --- | ---: | --- |
| **ASD-STE100 Prompting ("80% Rule")** (`@thevarunmayya`) | `AI Tools & Coding` | Slice 1 (`backend/app/mode1/narrower.py`) & Slice 2 (verifier prompts) | Add a 3-line instruction to our Intent Narrower system prompt (`80% ASD-STE100: active voice, short declarative sentences, consistent terms, zero filler`) to produce sharper, unambiguous `IntentSpec` outputs and cleaner Mode 1 responses. Zero deps. | 10 | **Yes** |
| **Google AI Pro 3 Months Free (Coursera)** (`@buildwithkodo`, `@d2cwithsarvi`) | `AI Models & Releases` / `All posts` | Before Slice 1 (tooling/quota) | Claim Coursera's `Google AI Professional Certificate` promo **before Dec 31, 2026** to unlock 3 months of free Gemini Pro + NotebookLM + higher Antigravity/AI Studio headroom during the 4-day sprint. | 10 | **Yes** |
| **Mode 2 Registry Seed Pack** (`Firecrawl`, `Scrapling`, `API Anything`, `Bridge Anything`, `Cloudflare Workers AI`, `AWS Amplify Basic`, `Remotion`) | Multiple (`GitHub Repos & Open-Source`, `AI Models & Releases`, `All posts`) | Slice 3/4 (`backend/data/tools_registry.json`) | Seed these verified, active 2026 developer tools into our Mode 2 JSON registry (metadata + pricing + strengths/tradeoffs only — do **not** integrate them as live dependencies). Makes Mode 2 orchestration DAGs and comparison outputs genuinely impressive in demos. | 20 | **Yes** |
| **AWS Amplify Basic vs Vercel + Supabase Comparison** (`@aaditya.co`) | `All posts (Unsorted)` | Slice 4/5 (Mode 2 Demo Preset) | Use as a realistic Mode 2 orchestration scenario (*"Plan a $0/mo MVP deployment stack with Postgres + auth + hard cost caps"*), showcasing tool discovery, tradeoff ranking, and DAG planning without live OAuth. | 10 | **Yes** |
| **APIs vs MCP Architecture Framing** (`@algorithmswithpeterbackup`) | `AI Tools & Coding` | Slice 5 (Pitch / README / Demo Script) | Borrow the clear Tools / Resources / Prompts framing when explaining why our Mode 1/2 mediator uses deterministic Python + Pydantic AI tools rather than bloated eager MCP servers. | 5 | **Yes** |
| **Rust Studio** (`github.com/rammcodes/rust-studio`) | `All posts (Unsorted)` | Post-Slice 5 (Hackathon Submission Video) | External Windows screen recorder (`egui` + `wgpu` + `ffmpeg`, auto-zoom, smooth cursor, 4K export) to record a crisp 90-second Irys Hackathon demo video. Zero changes to repo code. | 15 | **Yes** |
| **Playwright E2E + Lighthouse Checklist** (`@sohail_systems`) | `AI Tools & Coding` | Slice 5 (Verification) | Already aligned with `AGENTS.md` (`npx --prefix frontend playwright test tests/e2e/test_app_playwright.spec.ts`). Pair with one quick Lighthouse check before submission to verify zero CLS/console errors in Replay Mode. | 10 | **Yes** |

---

## 3. Bucket B — Adopt for General Google Antigravity 2.0 Workflow (Now or Post-Hackathon)

Verified, genuinely useful tools, skills, and repos for daily Antigravity development.

| Item / Repo | From Collection | Category (Skill / MCP / Hook / Tool / Repo) | How to Use It in Antigravity | Security / Token-Tax Warning |
| --- | --- | --- | --- | --- |
| **`obra/superpowers`** (~332K–344K stars) | `All posts (Unsorted)` | Skill Pack | Spec-first design, git worktree isolation, 2–5 min task breakdown, red/green TDD, and review lifecycle. Load **only** the individual skills you use via `project-skill-loader` (overlaps nicely with our Karpathy rules). | Do not load all skills globally — keep under the 20K customization token budget. Review SKILL.md files before installing. |
| **`DeadInternetStudios/100x-engineer-skill`** | `All posts (Unsorted)` | Skill | Breaks tasks into small blocks with state/transition/invariant checks, peer model review, UI screenshot testing, and an `.100x/REPORT.html` evidence ledger. Strong post-hackathon upgrade for production apps. | Moderate token tax during runs (extra review/verification passes). Audit scripts before granting shell execution. |
| **`RinDig/icm-architect`** (`osp.fyi/icm-architect`) | `GitHub Repos & Open-Source` | Skill | Implements Interpretable Context Methodology (ICM): structures multi-step agent workflows into numbered folders and Markdown files instead of heavy orchestration code. Great for complex repos and vaults. | Low token tax (`SKILL.md` only). Safe to inspect and adapt after the hackathon. |
| **`google-research/harness2`** | `GitHub Repos & Open-Source` | Repo / Reference | Google Cloud AI Research framework for recursive agent harnessing (*Propose–Probe–Compose* + persistent improvement library without weight updates). Study its text/code-based harness architecture for v2 of the AI Mediator. | Not a drop-in Antigravity plugin; use as architectural reference post-hackathon. |
| **`D4Vinci/Scrapling`** (`pip install "scrapling[ai]"`) | `AI Models & Releases` | Tool / MCP | Fast adaptive Python scraper with TLS fingerprinting, self-healing selectors, optional stealth browser (`scrapling install`), and built-in MCP server. Great alternative when Jina Reader / Exa hits anti-bot walls. | **Token/Safety:** Heavy Playwright/Patchright install; if wired as MCP, keep **lazy** and set `include_instructions=False` per `AGENTS.md`. Respect ToS/anti-bot rules. |
| **`goodnight000/api-anything`** | `GitHub Repos & Open-Source` | Tool / Repo | Learns a website's frontend network calls and exposes reusable plain-HTTP APIs so agents avoid slow browser clicking; self-heals on changes. | Only use on endpoints you are authorized to access; never bypass auth/CAPTCHAs or store cookies in git. |
| **`duozokker/bridge-anything`** | `AI Tools & Coding` | Skill / Tool | Agent skill that reverse-engineers software lacking APIs and builds REST/MCP/CLI bridges (uses Reverse Engineer Anything). Handy for internal/legacy tools. | Audit generated bridge code and keep generated MCP servers lazy (`include_instructions=False`). |
| **`h4ckf0r0day/obscura`** (Rust, Apache-2.0) | `All posts (Unsorted)` | Tool / MCP | Lightweight Rust headless browser with V8 JS engine, CDP endpoint (Playwright/Puppeteer drop-in), ~30 MB RAM, and MCP server. Strong post-hackathon option for fast low-RAM agent browsing. | Audit binary/build provenance before running. Do not use stealth features to bypass CAPTCHAs or site protections. |
| **`context-dot-dev/blood-browser`** | `All posts (Unsorted)` | Tool / MCP | ~26 MB standalone non-Chromium headless browser with Playwright/Puppeteer/Selenium compatibility and built-in MCP server. | Written in the new Blood language — experimental; verify stability and security before adopting in prod workflows. |
| **`erkamyaman/sleepytoken`** (Rust) | `AI Tools & Coding` | Tool / CLI | Overnight runner that spends leftover daily quotas across coding CLIs on backlog TODOs/issues and leaves a morning summary report. | **Security:** Unattended agent edits carry blast-radius risk. Run only in isolated git worktrees/branches with strict read/write scopes. |
| **`Leonxlnx/cinetic`** | `All posts (Unsorted)` | Tool / Repo | Open-source TypeScript tool for coding-agent-directed cinematic launch films and motion design from code. Great for post-hackathon product launch videos. | Out of scope before Dec 31; zero token tax until run locally. |
| **`Cloudflare Workers AI`** (Free Tier) | `AI Models & Releases` | Tool / Provider | 10,000 free Neurons/day (resets 00:00 UTC, hard stop with no surprise bills) with OpenAI-compatible `/ai/v1/chat/completions` endpoint. Good extra free-tier provider **after** Slice 1 ships. | Do **not** add as a 5th provider during Slice 1; locked stack already has Google/NIM/Groq/OpenRouter/Ollama. |
| **`Context7` MCP** (`@nick_saraev`) | `AI Tools & Coding` | MCP | Live, version-accurate library documentation lookup. **Already installed** as a lazy MCP in this Antigravity session — keep it lazy! | Already minimal; call `resolve-library-id` + `query-docs` on demand. |
| **`OpenAI Codex for Open Source`** (`developers.openai.com`) | `All posts (Unsorted)` | Program | Grants approved open-source maintainers 6 months of free ChatGPT Pro with Codex and API credits. Worth applying **after** publishing the Irys repo publicly. | Requires an eligible open-source project and approval. |
| **`Graphify` & `Strix`** (`@nick_saraev`, `@sohail_systems`) | `AI Tools & Coding` | Tool / Plugin | Codebase knowledge graph (`Graphify`) and security testing (`Strix`). Worth evaluating for larger post-hackathon codebases. | Eager MCP/graph indexing can burn context budget — keep lazy or run as CLI. |
| **`nexu-io/opengame`** | `GitHub Repos & Open-Source` / `AI Models & Releases` | Repo | 25-template game studio harness for coding agents. Fun weekend side project, unrelated to Irys MVP. | None (separate project). |

---

## 4. Bucket C — Worth Saving for Later (Good Ideas, Wrong Timing for This 4-Day Build)

Strong projects worth revisiting in **January 2027+** once the Irys Hackathon MVP ships:

- **Agent Frameworks & Personal Assistants:** `OpenJarvis` (Stanford local assistant), `Linger` (PolyStrata local multi-agent suite), `OpenHands` (self-hosted coding agent), `CrewAI` & `Karpathy Autoresearch` (`@saraevarchive`), `Claude Cookbooks`, `Affaan Mustafa` Claude Code setup.
- **Self-Hosted Apps & CRMs:** `eve` MIT AI CRM (`osp.fyi/crm`, Bun + Postgres — violates no-Postgres cut list now), WhatsApp CRM (`@alchemystguy`), `Immich` / `Jellyfin` / `Navidrome` / `Nextcloud` Raspberry Pi stack, `PhoneBox`.
- **Local / Edge Inference Experiments:** `Colibri` (SSD-streamed LLM runner), `FareedKhan-dev/kimi-k3-in-c` (2.78T MoE in plain C), `TinyStories` on `ESP32-S3`.
- **Video / Media / Creative Pipelines:** `AutoClip`, `Remotion`, `SupoClip`, `FreeFlow` (macOS dictation; irrelevant on Windows right now), `Agentic Liquid Glass` (paid UI skill), `Higgsfield MCP`.
- **Research & Simulation:** `666ghj/MiroFish` (AGPL-3.0 customer-crowd simulator), Anthropic `Rattle` / `AnTT` (formally verified Rust-like research language), 20-repo Game Dev / 3D / `ComfyUI` / `TRELLIS.2` stack (`@alexsssaint`), `79 Game Dev Skills Router`.
- **Learning & Utilities:** `Anthropic Academy` (`anthropic.skilljar.com` — 13 free certified courses), `Full Stack Open`, `The Odin Project`, `SQL Murder Mystery`, `Roadmap.sh`, `Insomnia` (macOS sleep preventer).

---

## 5. Bucket D — Skip / Redundant / Outdated

Safe to ignore (do not spend time or tokens on these):

- **Outdated model cheat sheets:** `@ishansharma7390` referencing `Claude Sonnet 3.7` / `o1` — superseded by Dec 2026 models.
- **Already native in Antigravity 2.0:** `@dcod8_` (Antigravity Nov 2026 upgrades: `/swarm`, Gemini 4, MCP Apps), `@underscore.code` (`Gemini 4 Carbon` & `/swarm`), `@nick_saraev` (Google AI tools overview incl. Antigravity & Stitch), `@tarun_ent` (Antigravity mobile skills) — good validation, nothing new to install.
- **Duplicate / DM-gated lead-magnet reels without verifiable repo links:** `@laeshaai` (`ruflo`, dup in All Posts), `@codernormie` (dup in All Posts), `@sahni.ai` ("REPO"), `@reyanshbuilds` ("Claude"), `@artem.novitckii` ("spec"), `@codewith_random` ("REPOS"), `@jarvis_daily_ai` ("LOCALAI"), `@scalebysarthak` ("browser" / "GAME"), `@unscripteddayswithkunal` ("email"), `@codingmermaid.ai` ("POST"), `@genzbestie` ("BUILD"), `@millee.md` ("MOTION"), `@shareefico` ("STIER"), `@volkan.js` ("Project"), `@madetoscale2026` ("SKILLS"), `@ali.builds.things` ("ORBIT"/"NITRO"), `@sanji.chien` ("LINKEDIN"/"ZACK").
- **Pure hype / promo / sponsored / off-scope:** `IBM Bob` (`#sponsored`), `Manus` (`#manuspartner` x2), `Claude Usernames` (cosmetic beta), `AI Jailbreak Prompts` (`togg53192-cmd/jailbreaks` — safety/noise risk), `ChatGPT Anime Selfie` / `Blueprint Prompt`, `Faceless Channel Planning Prompt`, `There's An AI For That` / `24 Brahmastra` (generic directories), `Flowtica` (hardware pen), `Awesome GTA 6 Reverse Engineering`, `Windows 11 RAM Saving Tool` (risky system tweak).

---

## 6. Recommended Next Actions (Top 5 Priority Checklist)

### Before Slice 1 / During Hackathon (Dec 27–31, 2026)
1. **Claim 3 Months Free Google AI Pro via Coursera** *(10 mins, deadline Dec 31, 2026)*  
   - Check the Coursera `Google AI Professional Certificate` offer noted in `@buildwithkodo` / `@d2cwithsarvi` so you have extra Gemini quota headroom throughout the sprint.
2. **Add the "80% ASD-STE100" Rule to Slice 1's Intent Narrower Prompt** *(10 mins)*  
   - When implementing `backend/app/mode1/narrower.py` in Slice 1, include: *"Write specifications and summaries ~80% of the way to ASD-STE100: active voice, short declarative sentences, consistent terminology, no filler."*
3. **Seed `backend/data/tools_registry.json` & Demo Scenarios in Slices 3–4** *(20 mins)*  
   - Add verified 2026 entries (`Firecrawl`, `Scrapling`, `API Anything`, `Bridge Anything`, `Cloudflare Workers AI`, `AWS Amplify Basic`, `Remotion`) plus an *"AWS Amplify Basic vs Vercel + Supabase ($0/mo MVP stack)"* Mode 2 demo prompt.
4. **Install `rammcodes/rust-studio` Only for Recording the Final Demo Video** *(15 mins, after Slice 5)*  
   - Clone/build or grab the release binary outside this repo to record a crisp 4K/60fps demo walkthrough with auto-zoom and cursor smoothing.

### After Hackathon (January 2027+)
5. **Selectively Adopt Verified Antigravity Skills & Lazy MCPs (Staying Under 20K Tokens)**  
   - Inspect and cherry-pick individual skills from `obra/superpowers`, `DeadInternetStudios/100x-engineer-skill`, and `RinDig/icm-architect` via `project-skill-loader` (never dump full packs globally).
   - If you add `D4Vinci/Scrapling` (`pip install "scrapling[ai]" && scrapling install`) or `h4ckf0r0day/obscura` as an MCP toolset, keep it **lazy** and set `include_instructions=False` to stay compliant with `AGENTS.md`.
   - Apply to `OpenAI Codex for Open Source` (`developers.openai.com`) once the Irys Hackathon repo is publicly documented.
