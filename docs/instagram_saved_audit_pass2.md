# Instagram Saved Reels & Posts Audit — Pass 2 (Leftovers & Tech-Adjacent Collections)

**Account:** `@_aviraj_88` (`https://www.instagram.com/_aviraj_88/saved/`)  
**Audit Date:** December 27, 2026 (100% read-only; no posts modified, unsaved, liked, or followed; no rate limits or login walls encountered)  
**Deduplication Baseline:** Pass 1 report ([`docs/instagram_saved_audit.md`](instagram_saved_audit.md))  
**Project Constraints:** `AGENTS.md` and `docs/VERTICAL_SLICES.md` (Irys Hackathon MVP due Dec 31, 2026 — locked Dec-2026 pins, banned legacy APIs, 4-Day Cut List, Antigravity 20K skill/MCP token budget, `include_instructions=False` on every MCP toolset).

> **Verification Note:** High-signal net-new repos (`cloudspannerecosystem/spannercg`, `microsoft/FreeHand` [`arXiv:2612.02442`], `garrytan/gstack`, `ripienaar/free-for-dev`, Google Stitch `DESIGN.md`, Meta `Astryx`, `gitdiagram.com`, `gitingest.com`, and `reactbits.dev`) were verified via web search on Dec 27, 2026.

---

## 1. Pass 2 Coverage Summary

| Scope / Collection | Items Scanned / Total Visible | Duplicates Skipped vs Pass 1 | Cross-Collection Dups Skipped (Pass 2) | Net-New Relevant Items | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| **Part A.1 — `Hackathon`** | **19 / 19** (complete) | 0 | — | **16** | Skipped 3 non-tool ad/jersey/exam memes |
| **Part A.2 — `UI/UX & Design`** | **35 / 35** (complete) | 0 | 0 | **21** | Under 50 cap; skipped 14 interior/print/PPT/drawing reels |
| **Part A.3 — `Design & UI`** | **0 / 0** (empty) | 0 | 0 | **0** | Shows "Start Saving" |
| **Part A.4 — `Tech Tips & Utilities`** | **40 / 48+** (cap) | 0 | 0 | **16** | Skipped consumer/gaming/food/scam-alert reels |
| **Part A.5 — `Gadgets & Hardware`** | **30 / 36+** (cap) | 0 | 0 | **12** | Filtered strictly for local AI/dev/hackathon utility |
| **Part B.6 — `GitHub Repos & Open-Source` (#41–end)** | **96 / 96 tail** (`#41–136` of 136) | 0 | 0 | **82** | Complete to bottom of collection |
| **Part B.7 — `AI Tools & Coding` (#41–end)** | **212 / 212 tail** (`#41–252` of 252) | 1 (`DgOekWNAErA`) | 0 | **~95** | Complete to bottom of collection |
| **Part C.8 — `All posts` (#61+)** | **107 additional** (`#62–168`) | 7 | 19 | **4** | Passed #160 cap slightly; spinner active past #168 (Instagram hides total archive count) |
| **Pass 2 Total** | **539 slots reviewed** | **8** | **19** | **~246 net-new** | All named tech/AI/UI/Hackathon collections are now 100% scanned except `Tech Tips` (8+) and `Gadgets` (6+) tails |

---

## 2. Bucket A (Pass 2 Net-New) — Use RIGHT NOW for Irys Hackathon (Dec 27–31, 2026)

High-impact, zero-bloat additions that respect `AGENTS.md` and the 4-Day Cut List.

| Item / Repo | From Collection | Exact Slice / Demo Role (Slice 1–5 or Pitch/UI) | Exactly How We Will Use It | Effort (Mins) | Cut-List Safe? (Yes/No) |
| --- | --- | --- | --- | ---: | --- |
| **`DESIGN.md` Spec** (Google Stitch, open standard) | `AI Tools & Coding` (#41–252) | Slice 1 (`DESIGN.md` at repo root) & UI polish | Create a concise `DESIGN.md` defining our exact color tokens, single accent color (`@uxui_shrut`), typography, and anti-purple-gradient aesthetic (`@josephbadiger`). Coding agents read it before editing React/Tailwind UI so Slices 1–5 stay visually cohesive. | 10 | **Yes** |
| **Optical Icon Alignment & Anti-Slop Rules** (`@charles.unemployed`, `@uxui_shrut`) | `UI/UX & Design` | Slice 1 & Slice 4/5 (UI polish) | Apply visual-weight offsets to play/send/arrow icons in `Mode1Workspace.tsx` and use one deliberate accent color across status pills, stage ticker, and Replay badge. Zero extra packages. | 5 | **Yes** |
| **`reactbits.dev` / `60fps.design`** (copy-paste animated React/Tailwind patterns) | `AI Tools & Coding` / `UI/UX & Design` | Slice 5 (Demo Polish) | Copy at most 1–2 lightweight pure-Tailwind/CSS transitions (e.g., shimmer/stage pulse, subtle card entrance) — do **not** install heavy animation frameworks that bloat Vite build. | 10 | **Yes** |
| **`ripienaar/free-for-dev`** + Zero-Cost Infra Prompt | `Hackathon` | Slice 3/4 (`tools_registry.json` & Mode 2 Demo) | Use as the canonical reference source when seeding free-tier SaaS entries (no credit card required) in `backend/data/tools_registry.json`. Also a great narrative point in our pitch: *"100% free-tier AI Mediator."* | 10 | **Yes** |
| **`gitdiagram.com/<user>/<repo>`** (19.3K stars) & **`gitingest.com`** | `GitHub Repos & Open-Source` (#41–136) | Slice 5 (README / Pitch Deck) | Generate one clean architecture diagram for the hackathon README/pitch deck once Slice 5 completes. Zero repo code. | 5 | **Yes** |
| **Free Custom Subdomain Service** (`@vashishtthinks`) | `Hackathon` | Slice 5 (Submission URL polish) | Optional custom URL if deploying a static demo/frontend (note: do **not** spend time deploying Docker/Postgres — Replay Mode static build or local demo video is primary). | 5 | **Yes** |
| **Hackathon Anti-Chatbot Framing** (`@deon_tech`, `@vansh.vashist14`) | `Hackathon` | Pitch / Demo Script | Lead the 90-second pitch with **deterministic verification + cross-family repair + on-demand DAG orchestration** rather than "another AI chatbot wrapper." | 5 | **Yes** |
| **Gemini PPT / Pitch Deck + `Brag` Demo Video Idea** (`@tejas.algo`, `@v.i.s.h.ai`) | `Hackathon` | Post-Slice 5 (Submission) | Use Gemini for concise 5-slide pitch deck structure; evaluate `Brag` alongside `rammcodes/rust-studio` (Pass 1) for recording the 90-second demo. | 10 | **Yes** |

---

## 3. Bucket B (Pass 2 Net-New) — General Antigravity 2.0 Workflow (Now or Post-Hackathon)

| Item / Repo | From Collection | Category (Skill / MCP / Hook / UI Tool / Repo) | How to Use It in Antigravity | Security / Token-Tax Warning |
| --- | --- | --- | --- | --- |
| **`cloudspannerecosystem/spannercg`** (Google Cloud) | `AI Tools & Coding` (#41–252) | MCP / Tool | Code-graph MCP server indexing symbols, calls, and imports; Google claims up to 50% fewer tokens and 65% fewer tool calls. Supports local Spanner Omni (Docker) or Cloud Spanner. | **Heavy post-hackathon setup** (requires Docker/Spanner Omni). Keep lazy with `include_instructions=False` per `AGENTS.md`. Skip during 4-day sprint. |
| **`microsoft/FreeHand`** (`arXiv:2612.02442`) | `GitHub Repos & Open-Source` (#41–136) | Repo / Reference | Minimalist agent harness (~200-word runtime prompt, 1 `bash` tool, editable transcript memory, per-turn token/cost meter) outperforming heavy scaffolds at lower cost. Essential study for AI Mediator v2. | Architectural reference only; not a drop-in Antigravity plugin. |
| **`garrytan/gstack`** (~142K stars, MIT) | `GitHub Repos & Open-Source` (#41–136) | Skill Pack | Role-based slash commands (`/office-hours`, `/review`, `/qa`, `/ship`) turning coding agents into a structured software team. Cherry-pick individual workflows via `project-skill-loader`. | Do not install globally (20K budget). Audit commands before enabling. |
| **`GoogleChrome/modern-web-guidance`** | `GitHub Repos & Open-Source` (#41–136) | Skill Pack | Official Chrome modern web API/CSS/perf/a11y guidance. **Already installed** as a skill in this Antigravity session! | Zero extra action needed — already active. |
| **Meta `Astryx`** (React + StyleX design system) | `UI/UX & Design` | UI Tool / Repo | Agent-ready open-source React design system (150+ accessible components, global CLI built for coding agents). Great candidate for future post-hackathon React apps. | **Do NOT use in Irys MVP** (we are locked to Tailwind CSS `4.3.5` + `@xyflow/react@13.0.3`, not StyleX). |
| **`awesome-freellm-apis` / 296+ Free AI APIs** (`@fullstackparody`) | `GitHub Repos & Open-Source` (#41–136) | Repo / Reference | MIT directories of 296–452+ free LLM API endpoints with base URLs and model IDs. Ideal source to refresh failover lists after the hackathon. | Verify every endpoint's rate limit and privacy policy before wiring production keys; never replace locked Dec-2026 pins mid-sprint. |
| **`OmniRoute`** (`@nick_saraev`) | `GitHub Repos & Open-Source` (#41–136) | Tool / Proxy | Routes coding CLIs across 200+ free providers with prompt compression claims. | **Security:** Never route sensitive API keys or proprietary code through unverified third-party proxies. Local/self-hosted only after audit. |
| **`Anthropic Honeytokens` Rust Hook Server** (`@baqar.dev`) | `GitHub Repos & Open-Source` (#41–136) | Hook / Security | Pre-inference Rust tripwire blocking secret exfiltration by rogue agents. Great post-hackathon hardening idea. | Audit before deploying; not needed before Dec 31. |
| **`OpenSpec`** (`@githubrepo.cloud`, 72.6K stars) | `GitHub Repos & Open-Source` (#41–136) | Tool / Skill | Local spec-driven development (SDD) framework complementing `docs/VERTICAL_SLICES.md`. | Overlaps with Karpathy rules + `VERTICAL_SLICES.md`; revisit post-hackathon. |
| **`Graphify`**, **`SkillSpector`**, **`Ponytail`**, **`Elephant Goldfish Model`** | `GitHub Repos` / `AI Tools` | Skill / Plugin | Codebase knowledge graph (`Graphify`), skill security scanner (`SkillSpector`), minimal-code skill (`Ponytail`), design-first zero-context reviewer (`Elephant Goldfish`). | Load selectively via `project-skill-loader` to respect the 20K budget. |
| **`Benji Taylor UI Skill`** / **`apple-design`** | `UI/UX & Design` / `AI Tools` | Skill | Design craft & animation frame-inspection skills to eliminate generic vibe-coded UIs. | Audit SKILL.md before installing; moderate token tax for animation checks. |
| **`PaperOrchestra`** (Google Cloud AI) | `GitHub Repos & Open-Source` (#41–136) | Repo / Reference | 5-agent LaTeX research writer with Semantic Scholar citation verification — strong inspiration for Mode 2 verification loops in v2. | Out of scope before Dec 31. |
| **`anomalyco/rune`** (MIT, Rust) | `GitHub Repos & Open-Source` (#41–136) | Repo / UI Tool | Headless Rust UI rendering PNGs + JSON element trees so coding agents can inspect and fix layouts. | Interesting future reference; we use Playwright for our React SPA. |
| **`OpenHands Agent Canvas`** (MIT) | `GitHub Repos & Open-Source` (#41–136) | Tool / Dashboard | Multi-agent dashboard running Claude Code, Codex, Gemini, and OpenCode on schedules. | Heavy; save for post-hackathon exploration. |
| **Claude Code PR / CI / Agent-Review Loop** (`@aic_hugo`) | `Gadgets & Hardware` | Workflow | One branch per task → PR → CI → agent review → merge. Adopt for multi-contributor post-hackathon repos. | Keep single-branch speed during the 4-day sprint unless running parallel subagents. |
| **`Free 128 TPU/wk` & `Google Colab NVIDIA GPU`** | `Gadgets & Hardware` | Compute Perk | Good free cloud GPU/TPU headroom for future fine-tuning or local open-weight benchmarks (outside Irys Cut List). | Out of scope during the hackathon (no fine-tuning). |

---

## 4. Bucket C — Save for Later (Post-Dec 31, 2026)

Solid tools/repos worth bookmarking for **January 2027+**:
- **Local Inference / Edge:** `Strata` (55K stars, local MoE), `Needle 3` (8–29MB tool-calling model on Pi 5), `Kev` (sub-500ms local triage), `ULTRON` (voice desktop assistant), `AskHalos` (MacBook local context manager), `Mimvox` (local Rust+Python ElevenLabs alternative with MCP).
- **Productivity / Dev Apps:** `Lode` (Rust+Tauri Obsidian twin), `RSCode` (`rokartur/vsrustium`), `Prism` (32-connection downloader), `Maglev` (Android download/torrent manager), `Phone Desk Panel` (`@chiefagent.ai`, old Android desk monitor for Claude), `Sunshine + Moonlight` (120fps local streaming), `net-merge`.
- **Open-Source Paid-App Twins:** `n8n`, `AppFlowy`, `Stirling-PDF`, `Cal.com`, `Chatwoot`, `Cap`, `OpenSEO`, `TryPost`, `OpenClaw`, `SaaSfly`, `R2R`, `Scira`, `Lago`, `Langfuse`, `Crawl4AI`, `Repomix`, `Hoplite`.
- **Media / 3D / Game Dev:** `Awesome Game Dev Agent Skills` (79 skills / 12 engines), `Visualize` (`Aaryan1524/Visualize`), `Hypit`, `autoshorts`, `HyperFrames` video stack, `94 Blender MCP Skills`, `Remotion Agent Skills`, `Real-ESRGAN`, `Swarmline` Chrome extension, `Higgsfield GPU Harness`.
- **Learning / Competitions:** Early-2027 hackathons (`@hackonomics.ai`: Google, Microsoft, Stanford, EY), `GSoC/LFX/Outreachy 2027 Tracker`, `MIT 6.858`, Microsoft *AI Agents for Beginners* & *MCP for Beginners*, `Kaggle Winners Archive`, `Museum of Hack the North`, `Spaceship`, `TRIBE v2`, `REA` (Ghidra agent bridge).

---

## 5. Bucket D — Skip / Duplicate / Outdated

- **Pass 1 Duplicates Skipped (8 total):** `DgOekWNAErA` (`AI Tools & Coding` tail) + 7 posts in `All posts #62–168` (`DhFuJslpi7S`, `DhMnA2ugYep`, `DhOb4LnoSwT`, `DhH59AkTaq2`, `DhH0mqnNwA8`, `DhHQLrioOnT`, `DhGFDQlRzMu`).
- **Cross-Collection Duplicates Skipped in `All posts #62–168` (19 total):** Already captured in Pass 2 Parts A/B.
- **Already Installed / Native in Antigravity 2.0:** `GoogleChrome/modern-web-guidance` (skill already active), Antigravity `/swarm` & Rules/Artifacts/Skills guides, `388-Model API` promos, `Context7` (Pass 1).
- **Risky / TOS-Gray / Out-of-Scope:** `gemini-web2api` (unofficial web-session proxy — never use with production/hackathon creds or risk account suspension), `Anthropic` jailbreak/bypass tools, `Arcads` promo monetization clip, `The CollectivX` invite, `Vaibhav Sisinty` podcast clips, `Email OSINT`, generic Windows tweaks/RAM hacks, `Civic`/`Civ50` Minecraft demo, `T3 Code` / `Vela` (competing clients), `Docker MCP` (violates no-Docker cut list for this MVP).
- **Empty Collection:** `Design & UI` (0 items).

---

## 6. Combined Final Action Plan (Pass 1 + Pass 2)

### A. Exact Lightweight Additions to Fold into Slices 1–5 (Total Added Effort: **~75 Mins**)
Everything below obeys `AGENTS.md`, locked Dec-2026 pins, and the 4-Day Cut List:

| # | Action | Source | Target Slice | Est. Mins |
| --- | --- | --- | --- | ---: |
| 1 | Claim **Google AI Pro 3 months free via Coursera** (before Dec 31 deadline) for extra Gemini quota. | Pass 1 (`AI Models`) | Pre-Slice 1 | 10 |
| 2 | Add **`DESIGN.md`** at repo root (single accent color, typography, dark/light tokens, anti-purple-gradient rule) so every React/Tailwind UI edit stays cohesive. | Pass 2 (`AI Tools`) | Slice 1 | 10 |
| 3 | Add the **"80% ASD-STE100"** rule (`active voice, short declarative sentences, consistent terms, no filler`) to `backend/app/mode1/narrower.py` system prompt. | Pass 1 (`AI Tools`) | Slice 1 | 10 |
| 4 | Seed **`backend/data/tools_registry.json`** using verified free-tier 2026 tools (`Firecrawl`, `Scrapling`, `API Anything`, `Bridge Anything`, `Cloudflare Workers AI`, `AWS Amplify Basic`, `Remotion`) cross-checked against `ripienaar/free-for-dev`. Add the *"AWS Amplify Basic vs Vercel + Supabase ($0/mo MVP stack)"* Mode 2 demo prompt. | Pass 1 + Pass 2 (`Hackathon`) | Slice 3 / 4 | 20 |
| 5 | Apply **optical icon alignment** + max 1–2 pure-CSS/Tailwind transitions inspired by `reactbits.dev` / `60fps.design`. | Pass 2 (`UI/UX`) | Slice 4 / 5 | 10 |
| 6 | Generate one **`gitdiagram.com`** architecture image for README + lead the pitch with **anti-chatbot deterministic verification**, then record a crisp 90s demo video with **`rammcodes/rust-studio`** (outside repo). | Pass 1 + Pass 2 (`Hackathon` / `GitHub`) | Post-Slice 5 | 15 |
| | **Total Added Effort** | | | **75 mins** |

### B. Post-Hackathon Antigravity 2.0 Upgrade Checklist (January 2027+)
1. **Minimalist Harness Study:** Read `microsoft/FreeHand` (`arXiv:2612.02442`) and `google-research/harness2` to inform AI Mediator v2 architecture.
2. **Selective Skill Loading (Stay Under 20K Tokens):** Cherry-pick 2–4 individual skills via `project-skill-loader` from `obra/superpowers`, `DeadInternetStudios/100x-engineer-skill`, `RinDig/icm-architect`, `garrytan/gstack`, and `Benji Taylor UI Skill`. Audit every `SKILL.md` / script first (consider `SkillSpector`).
3. **Lean Code-Graph & Web MCPs (All Lazy, `include_instructions=False`):**
   - Evaluate **`cloudspannerecosystem/spannercg`** (local Spanner Omni in Docker) for large multi-repo sessions.
   - Evaluate **`D4Vinci/Scrapling`** (`pip install "scrapling[ai]" && scrapling install`) and **`h4ckf0r0day/obscura`** for resilient research/scraping.
4. **Free Quota & Maintainer Perks:** Apply to **`OpenAI Codex for Open Source`** (`developers.openai.com`) once the Irys repo is public, and refresh fallback model lists from **`awesome-freellm-apis`** / **`Cloudflare Workers AI`** (10K Neurons/day free).
5. **Security & Workflow:** Explore **`Anthropic Honeytokens`** hook server and the branch→PR→CI→agent-review loop (`@aic_hugo`) for multi-contributor repos.
