# UI Research, Audit & Curation Plan

> **Scope:** Read-only research & curation blueprint for the final frontend polish pass on React `19.3.1` + Vite `8.4.2` + Tailwind CSS `4.3.5` + `@xyflow/react` `13.0.3` before the 4K demo (deadline: Dec 31, 2026). No files in `frontend/src/`, `backend/`, or `benchmarks/` were modified in this session.
>
> **Inspection Honesty Note:** Local files (`DESIGN.md`, `frontend/index.html`, `frontend/package.json`, `frontend/src/index.css`, `frontend/src/main.tsx`, `frontend/src/App.tsx`, `frontend/src/api/sseClient.ts`, `frontend/src/types/contracts.ts`, all 6 components in `frontend/src/components/`, and `tests/e2e/test_app_playwright.spec.ts`) were read directly. External repositories and sites (`VoltAgent/awesome-design-md`, `getdesign.md`, `poyrazavsever/copy-any-ui`, `funboy322/avoid-ai-design`, `kwakseongjae/oh-my-design`, `VoltAgent/official-design-md`, `ui.shadcn.com/blocks`, `21st.dev`, `originui.com`, `tweakcn.com`) were inspected via web search results and indexed snippets only (no repo cloning or direct raw-file scraping). No unverified file paths, line numbers, or hidden CSS values are fabricated from those external sites.

---

## 1. Current UI AI-Slop Audit (`avoid-ai-design` P0 / P1 / P2 Lens)

Severity criteria follow `funboy322/avoid-ai-design`:
- **P0 (Layperson-visible):** Immediately breaks product trust, leaks template/demo artifacts, or blocks the intended UX.
- **P1 (Designer/Developer-visible):** Classic AI-scaffolded tells (unloaded default font stack, glassmorphism blur on matte surfaces, off-palette hardcodes, inconsistent geometry, boilerplate empty states, WCAG AA contrast failures).
- **P2 (Craft & Polish):** Optical/typographic micro-craft gaps (`tabular-nums`, hover hex drift, micro-text proliferation, redundant pills, focus rings, inconsistent copy).

### P0 Findings (Must Fix First)

| Location | Tell / Issue | Exact Fix |
| :--- | :--- | :--- |
| `Mode1Workspace.tsx:49-51` | Pre-filled dummy prompt (`'Summarize the CAP theorem in three concise bullet points for backend engineers.'`) violates clean Normal Use landing state. | Initialize `useState('')`. Let empty state stay calm and intentional until user types or picks a preset from `Judge Demo`. |
| `Mode2Workspace.tsx:41-42`, `:161` | Pre-filled `PRESET_MVP_GOAL` (`'Plan a $0/mo MVP deployment stack...'`) lands dirty with hardcoded demo text instead of an empty goal input. | Initialize `useState(initialGoal?.text ?? '')`. Keep `PRESET_MVP_GOAL` inside the shared preset registry used by `Judge Demo`. |
| `Mode1Workspace.tsx:185-225` | Permanent inline `"Demo Presets"` horizontal bar above the prompt composer crowds Normal Use with demo chrome. | Remove the inline preset section from `Mode1Workspace.tsx`. Move all 3 presets into the amber-accented **`Judge Demo`** popover/drawer in `TopBar.tsx` (each with **`Run Demo`** and **`Load Prompt`**). |
| `Mode2Workspace.tsx:640-660` | Redundant `"Load MVP Stack Preset"` button inside the Mode 2 composer header competes with `Tool Registry`. | Remove it once `Judge Demo` in `TopBar.tsx` owns preset loading for both Mode 1 and Mode 2. |
| `TopBar.tsx:25-124` | Missing **`Judge Demo`** button/drawer and missing **`Guide`** 3-tab drawer (`How It Works`, `Do's & Don'ts`, `Glossary`) with Escape / outside-click dismissal. | Add both controls to the right side of `TopBar.tsx` using the reference implementations in Section 4. |

### P1 Findings (Template & Craft Tells)

| Location | Tell / Issue | Exact Fix |
| :--- | :--- | :--- |
| `frontend/index.html:1-12` + `frontend/src/index.css:10,16` | `index.css` declares `Inter` and `"JetBrains Mono"`, but neither font is loaded in `index.html` or via `@font-face`. On Windows 4K capture without local installs, the browser silently falls back to `Segoe UI` + `Consolas` (generic system font stack). | Either bundle self-hosted `Inter` / `JetBrains Mono` `.woff2` files (zero network failure risk during offline Replay demo) OR add Google Fonts `<link>` with `display=swap` (see Section 5 tradeoff). Keep `system-ui` / `ui-monospace` fallbacks. |
| `TopBar.tsx:27` | `bg-[#0B0D10]/95 backdrop-blur-sm` introduces frosted-glass blur on a matte workbench header despite `DESIGN.md` banning glassmorphism clutter. | Replace with solid matte `bg-[#0B0D10] border-b border-[#262F3D]`. |
| `TopBar.tsx:29-31` | Generic rounded emerald box with a centered dot circle as the "logo mark" — textbook AI-generated placeholder emblem. | Replace with a crisp `20×20` geometric `<svg>` verification mark (e.g., bracketed check / split-node glyph) inside a tight `rounded-[6px]` `1px` border frame. |
| `TopBar.tsx:28` vs `Mode1Workspace.tsx:184` vs `Mode2Workspace.tsx:618` | Horizontal width mismatch: `TopBar` and `Mode2Workspace` use `max-w-6xl`, while `Mode1Workspace` uses `max-w-5xl`. Switching tabs shifts the outer frame inward/outward horizontally. | Align `TopBar`, `Mode1Workspace`, and `Mode2Workspace` to the same container width: `max-w-6xl` (`1152px`, clean framing at 16:9 4K with readable line length). |
| `Mode2Workspace.tsx:1066-1074` | Centered dashed-border placeholder card (`flex h-[320px] flex-col items-center justify-center rounded-lg border border-dashed border-[#262F3D] bg-[#12161C]/50 text-center`) — classic boilerplate empty state. | Replace with a solid-hairline `bg-[#12161C]` schematic canvas placeholder anchored left-aligned (showing the 3-step Kahn pipeline summary: `Goal → 2–6 Node DAG → Verified Auto + HITL`) with no dashed border and no centered fluff. |
| `TopBar.tsx:79-94` + `Mode2Workspace.tsx:686-691` | Raw unstyled native `<select>` dropdown arrow and raw native `<input type="checkbox" accent-[#10B981]>` look dated in dark mode on Windows at 4K. | Style `<select>` with `appearance-none pr-7` + crisp inline chevron SVG (`pointer-events-none`). Keep `<input type="checkbox">` semantically native with custom peer-styled `14px × 14px` hairline box (no Radix/shadcn install needed). |
| **All TSX files** (`#667085` on `#0B0D10`, `#12161C`, `#1B212B`) | **Measured WCAG AA contrast failure:** `#667085` yields **3.91:1** on `#0B0D10`, **3.65:1** on `#12161C`, and **3.25:1** on `#1B212B` — failing 4.5:1 AA at `10px–12px` text sizes! | Keep `#0B0D10`/`#12161C`/`#1B212B` untouched. Use `#9AA4B2` (**7.72 / 7.20 / 6.41:1**) for readable metadata/labels/hints, reserving `#667085` strictly for disabled controls, decorative dividers, or inactive dots. (If a distinct 3rd legible text step is wanted later, `#8490A3` hits **6.02 / 5.62 / 5.00:1** — AA on all 3 surfaces.) |
| `DiffInspector.tsx:65-107`, `Mode1Workspace.tsx:260,359,488`, `TopBar.tsx:112` | **Repeated `REPLAY` badge spam:** A single Mode 1 replay run renders `REPLAY ON` (TopBar) + `REPLAY MODE` (composer) + `REPLAY` (telemetry strip) + `served_from_replay` (Output Stream) + `REPLAY MODE` (DiffInspector) = **5 amber pills on one screen**. | Keep **2 clear, intentional spots**: TopBar switch (`REPLAY ON`) + Telemetry Strip (`REPLAY`, required by Playwright test!). Remove redundant `served_from_replay` snake_case text from Output Stream header and duplicate `REPLAY MODE` pill from Composer footer (keep `REPLAY MODE` in DiffInspector only when inspecting collapsed/standalone). |
| `HandoffDrawer.tsx:109,164`, `Mode1Workspace.tsx:385` | Off-palette hardcoded Tailwind shades: `#FCD34D` (amber-300) and `#FCA5A5` (red-300) instead of locked tokens. | Use `#F3F5F8` for readable body copy inside semantic warning/error banners, with `#F59E0B` / `#EF4444` reserved strictly for borders, tint fills, and short uppercase status labels (`ERROR`, `INBOUND GATE WARNING`). Note: `#EF4444` text on `#1B212B` is **4.30:1** (slightly under AA), whereas `#EF4444` on `#0B0D10` is **5.17:1** and on `#12161C` is **4.82:1**. |
| `frontend/src/index.css:1-34` + all components | Zero Tailwind v4 `@theme` design tokens — raw hex strings repeated >120 times across 6 components. | Define semantic `@theme` variables in `frontend/src/index.css` (right below `@import "@xyflow/react/dist/style.css";`, preserving line 1 `@layer base, xyflow, utilities;`) so components use clean, consistent tokens. |

### P2 Findings (Micro-Craft, Consistency & Keyboard Polish)

| Location | Tell / Issue | Exact Fix |
| :--- | :--- | :--- |
| **All TSX files** | **Zero `tabular-nums`** anywhere in `frontend/src/`. Live SSE telemetry (`ms`, `%`, `retries`, `caught`, `issues: X/Y`) jitters horizontally as digits update. | Add `tabular-nums` to every latency readout, score percentage, retry/issue counter, node latency footer (`DAGNodeCard.tsx:126`), telemetry strip (`Mode1Workspace.tsx:330`, `Mode2Workspace.tsx:743`), and `DiffInspector.tsx:110`. |
| `Mode1Workspace.tsx:269`, `HandoffDrawer.tsx:191` vs `Mode2Workspace.tsx:718` | Primary emerald button hover hex drift: `#0EA572` in Mode 1 & HandoffDrawer vs `#0EA571` in Mode 2. | Unify via `--color-accent-hover: #0EA572` (contrast `#0B0D10` on `#0EA572` = **6.16:1**). Also check `Mode1Workspace.tsx:441` amber hover `#D98A09` (`#0B0D10` on `#D98A09` = **7.03:1**) — formalize as `--color-warn-hover: #D98A09`. |
| `TopBar.tsx:54,67`, `DAGNodeCard.tsx:90`, `Mode1Workspace.tsx:186,228,269`, `DiffInspector.tsx:42`, `HandoffDrawer.tsx:54`, `Mode2Workspace.tsx:619,861,912` | Mixed border radii (`rounded-sm` 2px, `rounded` 4px, `rounded-md` 6px, `rounded-lg` 8px) with no clear hierarchy rule. | Lock a 3-step workbench radius scale (Section 3): `4px` (`rounded`) for badges/chips/inner code boxes, `6px` (`rounded-md`) for buttons/inputs/selects/DAG nodes, `8px` (`rounded-lg`) for major panels/drawers/popovers. |
| `Mode2Workspace.tsx:832` | Sub-10px text (`text-[9px]`) on Tool Registry execution-mode pill — unreadable at normal viewing distance even on 4K. | Enforce **`10px` hard floor** (`text-[10px]`) for monospace badges; `11px`–`12px` for metadata and code; `13px`–`14px` for UI body and labels. |
| `Mode1Workspace.tsx:235` vs `Mode2Workspace.tsx:697` | Inconsistent shortcut microcopy: `"Cmd/Ctrl + Enter to run"` vs `"Ctrl/Cmd + Enter"`. | Use matching `<kbd>` keycap chips (`Ctrl`/`⌘` `↵` `Run`) in both composers (inspired by Raycast keycap discipline). |
| `Mode1Workspace.tsx:385` vs `Mode2Workspace.tsx:734` | Inconsistent error banner styling (`text-[#FCA5A5]` sans with `ERROR` prefix in Mode 1 vs `text-[#EF4444]` mono in Mode 2). | Unify into one restrained error banner pattern (`border-[#EF4444]/50 bg-[#EF4444]/10`, `ERROR` mono pill + crisp `#F3F5F8` message text). |
| `TopBar.tsx`, `Mode1Workspace.tsx`, `Mode2Workspace.tsx`, `DiffInspector.tsx`, `HandoffDrawer.tsx` | Textareas/selects rely on border-color-only focus; buttons have **no explicit `focus-visible:` outline** for keyboard navigation (especially bad during tabbing in `Judge Demo` and `Guide` drawers). | Add `focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#10B981]/60` (or amber ring on amber actions) consistently on interactive controls. |
| `Mode1Workspace.tsx:509-511` | Plain single-line empty output text reads like a placeholder note rather than an idle workbench surface. | Render a subtle left-aligned 3-step pipeline skeleton (`01 Narrow` → `02 Execute` → `03 Verify / Repair`) with zero filler adjectives and zero centered box clutter. |
| `DiffInspector.tsx:169,171` | Diff row tints use `/12` (`bg-[#10B981]/12`, `bg-[#EF4444]/12`), while every other tinted surface in the repo uses `/10` or `/15`. | Standardize tinted fills to `/10` (subtle surface) and `/15` (pill/diff highlight) for visual coherence. |
| `Mode1Workspace.tsx:249` vs `Mode2Workspace.tsx:681` | Prompt textarea in Mode 1 uses `resize-y` with `rows={4}`, Mode 2 uses `resize-none` with `rows={2}`. | Use `rows={3} resize-y min-h-[84px]` in Mode 1 and `rows={2} resize-y min-h-[68px]` in Mode 2 for balanced density and parity. |
| `DiffInspector.tsx:42` + `Mode1Workspace.tsx:467-477` | Minor duplication of `executor_family → verifier_family` and `DET PASS`/`ROLLBACK` pills directly above each other when DiffInspector is immediately below Output Stream. | Keep Output Stream header focused on stream content (`OUTPUT STREAM` + `Copy`); keep verification provenance (`family → family`, `DET PASS/FAIL`, `monty`, `ROLLBACK`, `score`, `passes`, `issues`) authoritative in **Telemetry Strip + DiffInspector**. |

**Verified Good Patterns Already Present (Keep Untouched):**
- `frontend/src/index.css:1` already starts with `@layer base, xyflow, utilities;`.
- Zero `tailwind.config.js`, zero Framer Motion, zero purple/pink/indigo gradients, zero `shadow-lg` bloat, zero `rounded-2xl` bloat.
- Optical `+1px` right nudge (`translate-x-[1px]`) already present on triangular play/chevron SVGs (`Mode1Workspace.tsx:277,449`, `Mode2Workspace.tsx:721`, `DiffInspector.tsx:55`, `HandoffDrawer.tsx:199`).
- `@xyflow/react` v13 rules strictly respected (`nodeTypes` memoized at module scope `Mode2Workspace.tsx:33-35`, `changes.applyTo(current)` at `:286,290`, no `colorMode`, no `applyNodeChanges`).
- `DiffInspector.tsx` diffLines/diffWords switcher and `HandoffDrawer.tsx` amber semantic framing are structurally clean.

---

## 2. Source Verdict Table (`KEEP` / `ADAPT` / `REJECT`)

| Source / Repo | Verdict | Specific Elements Taken | Why Other Parts / Source Rejected | Reference |
| :--- | :---: | :--- | :--- | :--- |
| **`VoltAgent/awesome-design-md` — Raycast** | **ADAPT** | **4-step dark surface ladder** + **`1px` crisp hairline border discipline** (zero drop shadows for cards); **compact `6px/8px/10px` radius discipline**; **keycap (`<kbd>`) micro-chrome** for `Ctrl/⌘ + ↵`. | Reject Raycast's macro `96px` marketing section spacing, command-palette hero mockups, and `rgba(255,255,255,...)` white CTA pills (we keep our locked `#10B981` emerald primary action and `#0B0D10`–`#262F3D` hexes). | https://github.com/VoltAgent/awesome-design-md (`raycast/DESIGN.md`) |
| **`VoltAgent/awesome-design-md` — Linear** | **ADAPT** | **Elevation via background luminance stepping, NOT drop shadows** (`#0B0D10` canvas → `#12161C` panel → `#1B212B` elevated hover/popover); whisper-thin hairlines to separate dense rows without visual noise. | Reject Linear's purple/violet accent palette completely (violates our `#10B981` emerald guardrail) and its custom proprietary display sans. | https://github.com/VoltAgent/awesome-design-md (`linear.app/DESIGN.md`) |
| **`VoltAgent/awesome-design-md` — Vercel** | **ADAPT** | **Bimodal tight radius for functional chrome (`6px` buttons/inputs/selects)** + **crisp `1px` structural borders**; strong mono-vs-sans functional pairing (UI chrome in sans, data/code/labels in mono); reserve whisper shadow *only* for floating popovers/drawers. | Reject Vercel's stark pure `#000`/`#FFF` light/marketing theme, `100px` full-pill marketing CTAs, and marketing landing-page grids. | https://github.com/VoltAgent/awesome-design-md (`vercel/DESIGN.md`) |
| **`VoltAgent/awesome-design-md` — Cursor** | **REJECT** | — (only confirmed compact `4px/6px/8px` radius alignment with Raycast/Vercel). | Warm brown-charcoal (`#14120B`/`#1B1913`) canvas, cream light bands, and orange `#F54E00` accent clash with our cool matte slate `#0B0D10` + emerald `#10B981`. | https://github.com/VoltAgent/awesome-design-md (`cursor`) |
| **`VoltAgent/awesome-design-md` — GitHub, GitLab, Nuxt, Retool, Vite, Warp, LangChain, Ollama, OpenCode AI, Together AI** | **REJECT** | — | **Vite:** violet/electric-purple texture (banned). **GitHub/GitLab:** graph-paper / light-band marketing grids and GitLab gradient accents. **Warp:** Instrument Serif italics + marketing terminal mockups. **Retool:** warm bone/charcoal marketing tone. **LangChain:** pale ice-blue accent + ultra-light marketing headlines. **Nuxt:** Outfit display marketing font. **Ollama/OpenCode/Together AI:** too sparse (all-mono loses sans/mono hierarchy) or blueprint marketing fluff. | https://github.com/VoltAgent/awesome-design-md / https://getdesign.md |
| **`poyrazavsever/copy-any-ui`** | **REJECT (CLI) / Skip** | Only confirms keeping theme tokens cleanly inside marked CSS blocks. | Rust CLI injects blocks/themes targeting multi-framework stacks (shadcn/daisyUI/MUI/Mantine/Bootstrap) and Next.js-style workflows. **Do NOT run `npx copy-any-ui apply` against `frontend/src/index.css`** — it risks clobbering `@layer base, xyflow, utilities;` line 1 and our locked `DESIGN.md` tokens. Better to hand-author our 2 small drawers in pure Tailwind v4. | https://github.com/poyrazavsever/copy-any-ui |
| **`funboy322/avoid-ai-design`** | **KEEP (Audit Rubric)** | P0/P1/P2 severity triage rubric; explicit audit checks for default unloaded `Inter`, `backdrop-blur` overuse, inconsistent radii, generic placeholder logo dots, and centered dashed empty-state boilerplate. | Not installed as a dependency; used strictly as our audit framework (Section 1). | https://github.com/funboy322/avoid-ai-design |
| **`kwakseongjae/oh-my-design`** | **REJECT** | — | Heavy focus on CJK typography/line-break rules and installing agent workflow packs across coding assistants; explicitly skipped per constraints. | https://github.com/kwakseongjae/oh-my-design |
| **`VoltAgent/official-design-md`** | **REJECT** | — | Redundant with `awesome-design-md` for our already-locked `DESIGN.md`; no extra tokens needed for our single-workbench app. | https://github.com/VoltAgent/official-design-md |
| **`ui.shadcn.com/blocks`** | **ADAPT (Pattern Only)** | Structural composition concepts only: flat header-plus-workspace shell, bordered slide-over `Sheet`/drawer overlay with header + scrollable body, and underline/segmented `Tabs` state layout. | **Do NOT run `npx shadcn add`** (no need for Radix UI, `class-variance-authority`, `clsx`, `tailwind-merge`, or sidebar chrome for a 2-mode workbench). | https://ui.shadcn.com/blocks |
| **`21st.dev`** | **REJECT (Runtime) / Skip** | Only concept: keep UI static + CSS-transition-only. | Most popular entries pull `motion` / `framer-motion` and `lucide-react` showcase effects built for marketing heroes, not restrained 4K dev tools. | https://21st.dev |
| **`originui.com`** | **ADAPT (Pattern Only)** | Micro-chrome ergonomics: compact badge/status dot geometry, clean inline `<kbd>` hint styling, segmented tab bar proportions, and crisp bordered button hierarchy (primary solid / secondary hairline / amber semantic ghost). | Skip copying Radix/CVA/Lucide-dependent source files; replicate purely with semantic HTML + Tailwind v4 utilities + inline minimal SVGs. | https://originui.com |
| **`tweakcn.com`** | **ADAPT (Discipline Only)** | Tailwind v4 `@theme` CSS-variable structure (mapping semantic surface, border, text, and accent tokens + unified radius variable instead of scattering raw hex strings). | **Do NOT apply any tweakcn preset or OKLCH recolor.** Our hex tokens are locked in `DESIGN.md`. | https://tweakcn.com |
| **Banned Heavy UI / Motion Libraries** (`framer-motion`, `reactbits.dev`, `60fps.design`, MUI, Mantine, Chakra, Ant, Bootstrap, daisyUI) | **REJECT** | — | Explicitly banned by project guardrails and `DESIGN.md` (zero motion libs, zero heavy UI frameworks, zero glow/neon gimmicks). | Project invariants |

---

## 3. Final Mixed UI Formula (Cohesive Single Aesthetic)

### Core Aesthetic Identity
**"Linear Luminance Ladder × Raycast Keycap Chrome × Vercel Structural Hairlines"** — mapped strictly onto our matte dark `#0B0D10`–`#262F3D` palette with single emerald accent (`#10B981`) and semantic amber (`#F59E0B`) / red (`#EF4444`).

### 1 Layout Shell
- **Sticky Matte TopBar (`h-14`, solid `#0B0D10`, `1px` bottom `#262F3D`, no blur) + Centered Workbench (`max-w-6xl mx-auto px-4 sm:px-6 py-5`, zero horizontal jump between Mode 1 and Mode 2) + Right-Anchored Slide-Over Drawers / Popovers** (`Judge Demo` popover anchored under button; `Guide` 3-tab drawer sliding from right edge with flat matte scrim `bg-black/55`, closing on `Escape` or outside click).

### 3 Curated Component Patterns
1. **Prompt Composer + Empty-State Pipeline Cue:**
   - Lands **100% empty** in both Mode 1 and Mode 2 (no dummy text, no auto-run).
   - Compact header bar (`label` left, `<kbd>` shortcut hint right), dark recessed textarea (`#0B0D10` inside `#12161C` panel), single bottom action strip (executor tag / discovery checkbox left; secondary hairline + solid emerald primary button with `translate-x-[1px]` play glyph right).
   - Below composer when idle: restrained left-aligned 3-step pipeline strip (`01 Narrow` → `02 Execute` → `03 Verify & Diff` in Mode 1; `Goal` → `2–6 Node DAG` → `Auto + HITL` in Mode 2) — solid `#262F3D` hairline, zero dashed boxes, zero centered fluff.
2. **Amber `Judge Demo` Popover + 3-Tab `Guide` Drawer (in `TopBar.tsx`):**
   - **`Judge Demo`** (amber-accented button: `border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#F59E0B]`): opens a crisp matte elevated popover (`bg-[#12161C] border border-[#262F3D]`) listing our **3 Offline Replay presets** (`Preset 1: Monty Self-Fix`, `Preset 2: Cross-Family Rollback`, `Preset 3: $0/mo MVP Stack DAG`). Each preset row displays its mode tag (`MODE 1` / `MODE 2`), 1-line technical summary, **`Load Prompt`** (secondary hairline button — fills input & switches mode without running), and **`Run Demo`** (amber primary button with `translate-x-[1px]` play icon — enables Replay Mode & executes immediately).
   - **`Guide`** (neutral hairline button): opens a `w-full max-w-md` right-side drawer (`bg-[#12161C] border-l border-[#262F3D]`) with **3 underline/segmented tabs**: **`How It Works`**, **`Do's & Don'ts`**, and **`Glossary`**. Closes cleanly on `Escape`, scrim click, or explicit `×` button. Restores focus to the triggering button on close.
3. **Tabular Telemetry Strip + Unified Inspector Chrome (`DiffInspector` / `HandoffDrawer` / `DAGNodeCard`):**
   - Single-row compact hairline strip (`py-2 px-3.5`) with **`tabular-nums font-mono text-[11px]`** for every number (`ms`, `repairs`, `caught`, `retries`, `%`).
   - Clear visual separation between **verified pass/emerald** (`#10B981`), **replay/handoff/rollback/amber** (`#F59E0B`), and **deterministic fail/deletion/red** (`#EF4444`).
   - `DAGNodeCard` retains `248px` width, module-scope `nodeTypes`, and `changes.applyTo(current)`, polished with `tabular-nums` on latency and `text-[10px]` floor.

### Locked Design Token Spec

| Category | Exact Value / Rule |
| :--- | :--- |
| **UI Sans Font** | `"Inter", ui-sans-serif, system-ui, -apple-system, sans-serif` (weights `400`, `500`, `600`). Note: add bundled `.woff2` or Google Fonts link (see Section 5) so 4K Windows capture renders real `Inter`, not `Segoe UI`. |
| **Monospace Font** | `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` (weights `400`, `500`, `600`). Apply **`tabular-nums`** on all latency, scores, diffs, retry/issue counts, and IDs. |
| **Type Scale** | Floor **`10px`** (`text-[10px]`, mono badges/tags only) · `11px` mono metadata/controls · `12px` (`text-xs`) code/diff/secondary body/buttons · `13px–14px` (`text-[13px]`/`text-sm`) titles/inputs/drawer prose. **Ban `text-[9px]`.** |
| **Spacing Scale** | Tight 4px base rhythm: `p-3` (`12px`) compact cards/DAG nodes, `p-4` (`16px`) primary panels & drawers, `gap-2` (`8px`) chip/button clusters, `gap-4` (`16px`) major vertical workbench rhythm (both Mode 1 & Mode 2). |
| **Border Radius Scale** | **3 levels only:** `rounded` (`4px` — badges, pills, `<kbd>`, inner code blocks), `rounded-md` (`6px` — buttons, inputs, selects, DAG cards), `rounded-lg` (`8px` — panels, popover, drawer sections). `rounded-full` strictly for `6px` status dots. |
| **Elevation Rules** | **In-flow panels/cards:** **Zero drop shadow** — depth strictly by luminance step (`#0B0D10` → `#12161C` → `#1B212B`) + `1px` border (`#262F3D`; hover `#3A4659`). **Floating overlays only** (`Judge Demo` popover, `Guide` drawer): `shadow-[0_16px_40px_rgba(0,0,0,0.55)]` paired with `1px border-[#262F3D]`. |
| **Color Mapping** | Canvas `#0B0D10` · Panel `#12161C` · Elevated/Hover `#1B212B` · Border `#262F3D` · Border Strong/Hover/Edge `#3A4659` · Primary Text `#F3F5F8` (17.8:1) · Secondary/Readable Meta `#9AA4B2` (7.2:1 on panel) · Disabled/Decorative `#667085` (do NOT use for small readable text!) · Primary Accent `#10B981` (hover `#0EA572`) · Semantic Warn/Replay/Handoff `#F59E0B` (hover `#D98A09`) · Semantic Fail/Delete `#EF4444` (text on `#0B0D10`/`#12161C` only, paired with `#F3F5F8` body). |
| **Motion & Optical Rules** | Native Tailwind `4.3.5` only: `transition-colors duration-150`, `animate-pulse` on active SSE stage dot only. Keep **`translate-x-[1px]`** on all triangular play/send/chevron icons. |

### Explicit Anti-Patterns — Do NOT Copy in Chat #2
- **NO** purple, indigo, violet, pink, or cyan gradients anywhere (including Tailwind `from-*` / `to-*` text gradients).
- **NO** neon/glowing box-shadows (`shadow-emerald-*`, `ring-4`, `drop-shadow` glows).
- **NO** `backdrop-blur-*` glassmorphism on sticky headers or panels (use solid matte `#0B0D10` / `#12161C`).
- **NO** `rounded-xl`, `rounded-2xl`, `rounded-3xl`, or full-pill marketing CTAs.
- **NO** centered dashed-border empty states or chatbot bubble metaphors (`"Ask me anything..."`, AI sparkles icon, greeting copy).
- **NO** pre-filled dummy prompts, inline preset strips cluttering Mode 1, or auto-run on page load.
- **NO** `framer-motion`, `motion`, `lucide-react` (unless explicitly approved—inline 16px SVGs cover all ~5 icons needed with 0 deps!), `clsx`/`cva`, shadcn CLI, `copy-any-ui` CLI, MUI/Mantine/Chakra/Ant/Bootstrap/daisyUI.
- **NO** `tailwind.config.js`, NO React Flow `colorMode`, NO `applyNodeChanges`, NO moving `nodeTypes` inside components.
- **NO** removing `data-testid="telemetry-strip"`, `data-testid="mode2-telemetry-strip"`, `aria-label="Guided handoff drawer"`, `#handoff-paste-textarea`, or existing provenance badges (`executor → verifier`, `DET PASS/FAIL`, `monty`, `ROLLBACK`, `REPLAY`).
- **NO** `text-[9px]` and **NO** `#667085` for readable body/metadata copy.

---

## 4. Copy-Ready Tailwind v4 Reference Snippets

> These snippets are structural blueprints for Chat #2 — adapt props/callbacks cleanly to match `App.tsx`, `Mode1Workspace.tsx`, and `Mode2Workspace.tsx`. Every snippet obeys `@layer base, xyflow, utilities;`, Tailwind v4, zero extra dependencies, WCAG contrast, `tabular-nums`, and `translate-x-[1px]`.

### 4.1 `frontend/src/index.css` (Line 1 Locked + `@theme` Tokens)

```css
@layer base, xyflow, utilities;
@import "tailwindcss";
@import "@xyflow/react/dist/style.css";

@theme {
  --color-canvas: #0B0D10;
  --color-panel: #12161C;
  --color-elevated: #1B212B;
  --color-hairline: #262F3D;
  --color-hairline-strong: #3A4659;

  --color-ink: #F3F5F8;
  --color-ink-secondary: #9AA4B2;
  --color-ink-disabled: #667085;

  --color-accent: #10B981;
  --color-accent-hover: #0EA572;
  --color-warn: #F59E0B;
  --color-warn-hover: #D98A09;
  --color-danger: #EF4444;

  --font-sans: "Inter", ui-sans-serif, system-ui, -apple-system, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

@layer base {
  html,
  body {
    background-color: var(--color-canvas);
    color: var(--color-ink);
    font-family: var(--font-sans);
  }

  code,
  pre,
  .font-mono {
    font-family: var(--font-mono);
  }
}

.react-flow {
  --xy-background-color: #0B0D10;
  --xy-edge-stroke: #3A4659;
  --xy-edge-stroke-selected: #10B981;
  --xy-controls-button-background-color: #12161C;
  --xy-controls-button-background-color-hover: #1B212B;
  --xy-controls-button-color: #9AA4B2;
  --xy-controls-button-color-hover: #F3F5F8;
  --xy-controls-button-border-color: #262F3D;
  --xy-attribution-background-color: transparent;
}

.react-flow__attribution {
  display: none;
}
```

### 4.2 `TopBar.tsx` (Matte Header + Geometric Mark + `Judge Demo` + `Guide`)

```tsx
import { useEffect, useRef, useState } from 'react'
import type { ModelInfo } from '../types/contracts'
import { JudgeDemoPopover } from './JudgeDemoPopover'
import { GuideDrawer } from './GuideDrawer'

export type ActiveMode = 'mode1' | 'mode2'

export interface DemoPreset {
  id: string
  mode: ActiveMode
  label: string
  summary: string
  promptText: string
}

interface TopBarProps {
  activeMode: ActiveMode
  onSelectMode: (mode: ActiveMode) => void
  models: ModelInfo[]
  selectedModel: string
  onSelectModel: (modelId: string) => void
  replayMode: boolean
  onToggleReplay: () => void
  providersConfigured: string[]
  presets: DemoPreset[]
  onRunPreset: (preset: DemoPreset) => void
  onLoadPresetPrompt: (preset: DemoPreset) => void
}

export function TopBar({
  activeMode,
  onSelectMode,
  models,
  selectedModel,
  onSelectModel,
  replayMode,
  onToggleReplay,
  providersConfigured,
  presets,
  onRunPreset,
  onLoadPresetPrompt,
}: TopBarProps) {
  const [demoOpen, setDemoOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const demoContainerRef = useRef<HTMLDivElement | null>(null)
  const demoButtonRef = useRef<HTMLButtonElement | null>(null)
  const guideButtonRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!demoOpen) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDemoOpen(false)
        demoButtonRef.current?.focus()
      }
    }
    const handleClick = (e: MouseEvent) => {
      if (!demoContainerRef.current?.contains(e.target as Node)) {
        setDemoOpen(false)
      }
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('mousedown', handleClick)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('mousedown', handleClick)
    }
  }, [demoOpen])

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-hairline bg-canvas">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Brand — crisp geometric mark, no placeholder dot */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-hairline bg-panel">
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                className="h-4 w-4 text-accent"
              >
                <path
                  d="M2.5 4.25h4.25M2.5 8h3M2.5 11.75h4.25M9.5 9.25l1.5 1.5 3-3.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h1 className="truncate text-[13px] font-semibold tracking-tight text-ink sm:text-sm">
              AI Verification Mediator
            </h1>
          </div>

          {/* Right Controls */}
          <div className="flex shrink-0 items-center gap-2">
            {/* Mode Switch */}
            <div
              role="tablist"
              aria-label="Workspace mode"
              className="inline-flex rounded-md border border-hairline bg-panel p-0.5"
            >
              {(['mode1', 'mode2'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={activeMode === mode}
                  onClick={() => onSelectMode(mode)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60 ${
                    activeMode === mode
                      ? 'bg-elevated text-accent'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {mode === 'mode1' ? 'Mode 1' : 'Mode 2 DAG'}
                </button>
              ))}
            </div>

            {/* Custom-styled native select */}
            <div className="relative hidden md:block">
              <label className="sr-only" htmlFor="executor-model-select">
                Executor model
              </label>
              <select
                id="executor-model-select"
                value={selectedModel}
                onChange={(e) => onSelectModel(e.target.value)}
                className="w-[210px] appearance-none rounded-md border border-hairline bg-panel py-1.5 pl-2.5 pr-7 font-mono text-[11px] text-ink transition-colors duration-150 hover:border-hairline-strong focus:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
              >
                {models.length === 0 ? (
                  <option value={selectedModel}>{selectedModel}</option>
                ) : (
                  models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} {m.active ? '●' : '(key unset)'}
                    </option>
                  ))
                )}
              </select>
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-secondary"
              >
                <path
                  d="M4.5 6.25L8 9.75l3.5-3.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            {/* Replay Mode Switch (preserves role="switch" & /replay/i label for E2E) */}
            <button
              type="button"
              role="switch"
              aria-checked={replayMode}
              onClick={onToggleReplay}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60 ${
                replayMode
                  ? 'border-warn/60 bg-warn/15 text-warn'
                  : 'border-hairline bg-panel text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  replayMode ? 'bg-warn' : 'bg-ink-disabled'
                }`}
              />
              {replayMode ? 'REPLAY ON' : 'Replay Mode'}
            </button>

            {/* Judge Demo Popover Trigger */}
            <div ref={demoContainerRef} className="relative">
              <button
                ref={demoButtonRef}
                type="button"
                aria-expanded={demoOpen}
                aria-haspopup="dialog"
                onClick={() => {
                  setGuideOpen(false)
                  setDemoOpen((prev) => !prev)
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/70 ${
                  demoOpen
                    ? 'border-warn bg-warn/20 text-warn'
                    : 'border-warn/50 bg-warn/10 text-warn hover:border-warn/80 hover:bg-warn/15'
                }`}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className="h-3 w-3 translate-x-[1px]"
                >
                  <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
                </svg>
                <span>Judge Demo</span>
              </button>

              {demoOpen && (
                <JudgeDemoPopover
                  presets={presets}
                  onRun={(preset) => {
                    setDemoOpen(false)
                    onRunPreset(preset)
                  }}
                  onLoad={(preset) => {
                    setDemoOpen(false)
                    onLoadPresetPrompt(preset)
                  }}
                />
              )}
            </div>

            {/* Guide Drawer Trigger */}
            <button
              ref={guideButtonRef}
              type="button"
              aria-expanded={guideOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setDemoOpen(false)
                setGuideOpen(true)
              }}
              className="rounded-md border border-hairline bg-panel px-2.5 py-1.5 font-mono text-[11px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
            >
              Guide
            </button>

            {!replayMode && providersConfigured.length === 0 && (
              <span className="hidden font-mono text-[10px] text-warn xl:inline">
                no keys
              </span>
            )}
          </div>
        </div>
      </header>

      <GuideDrawer
        open={guideOpen}
        onClose={() => {
          setGuideOpen(false)
          guideButtonRef.current?.focus()
        }}
      />
    </>
  )
}
```

### 4.3 `JudgeDemoPopover.tsx` (3 Offline Replay Presets — `Run Demo` + `Load Prompt`)

```tsx
import type { DemoPreset } from './TopBar'

interface JudgeDemoPopoverProps {
  presets: DemoPreset[]
  onRun: (preset: DemoPreset) => void
  onLoad: (preset: DemoPreset) => void
}

export function JudgeDemoPopover({
  presets,
  onRun,
  onLoad,
}: JudgeDemoPopoverProps) {
  return (
    <div
      role="dialog"
      aria-label="Judge demo replay presets"
      className="absolute right-0 top-[calc(100%+8px)] z-30 w-[360px] rounded-lg border border-hairline bg-panel p-3 shadow-[0_16px_40px_rgba(0,0,0,0.55)] sm:w-[400px]"
    >
      <div className="mb-2.5 flex items-center justify-between border-b border-hairline pb-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-warn">
            Offline Replay Presets
          </span>
          <span className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 font-mono text-[10px] text-warn">
            $0 deterministic
          </span>
        </div>
        <span className="font-mono text-[10px] text-ink-secondary">Esc</span>
      </div>

      <div className="space-y-2">
        {presets.map((preset) => (
          <div
            key={preset.id}
            className="rounded-md border border-hairline bg-canvas p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">
                {preset.label}
              </span>
              <span className="shrink-0 rounded border border-hairline bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                {preset.mode === 'mode1' ? 'MODE 1' : 'MODE 2 DAG'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              {preset.summary}
            </p>
            <div className="mt-2.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => onLoad(preset)}
                className="rounded-md border border-hairline bg-panel px-2.5 py-1 font-mono text-[11px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
              >
                Load Prompt
              </button>
              <button
                type="button"
                onClick={() => onRun(preset)}
                aria-label={`Run Demo — ${preset.label}`}
                className="inline-flex items-center gap-1.5 rounded-md bg-warn px-2.5 py-1 font-mono text-[11px] font-semibold text-canvas transition-colors duration-150 hover:bg-warn-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn"
              >
                <span>Run Demo</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className="h-3 w-3 translate-x-[1px]"
                >
                  <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
                </svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
```

### 4.4 `GuideDrawer.tsx` (3 Tabs: `How It Works`, `Do's & Don'ts`, `Glossary`)

```tsx
import { useEffect, useState } from 'react'

type GuideTab = 'how' | 'rules' | 'glossary'

interface GuideDrawerProps {
  open: boolean
  onClose: () => void
}

const TABS: { id: GuideTab; label: string }[] = [
  { id: 'how', label: 'How It Works' },
  { id: 'rules', label: "Do's & Don'ts" },
  { id: 'glossary', label: 'Glossary' },
]

export function GuideDrawer({ open, onClose }: GuideDrawerProps) {
  const [activeTab, setActiveTab] = useState<GuideTab>('how')

  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      {/* Matte scrim — click outside closes drawer */}
      <button
        type="button"
        aria-label="Close guide drawer"
        onClick={onClose}
        className="h-full flex-1 cursor-default bg-black/55"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Workbench guide"
        className="flex h-full w-full max-w-md flex-col border-l border-hairline bg-panel shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-ink">
              Guide
            </h2>
            <span className="rounded border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
              Esc to close
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="rounded-md border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] text-ink-secondary transition-colors duration-150 hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
          >
            Close
          </button>
        </div>

        {/* 3-tab underline bar */}
        <div
          role="tablist"
          aria-label="Guide sections"
          className="flex border-b border-hairline px-4"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`-mb-px border-b-2 px-3 py-2.5 font-mono text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60 ${
                  active
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {/* Scrollable tab panel */}
        <div
          role="tabpanel"
          className="flex-1 space-y-4 overflow-y-auto p-4 text-xs leading-relaxed text-ink-secondary"
        >
          {activeTab === 'how' && (
            <>
              <div className="rounded-md border border-hairline bg-canvas p-3">
                <div className="font-mono text-[10px] uppercase tracking-wider text-accent">
                  Mode 1 · Mediator
                </div>
                <p className="mt-1.5 text-ink">
                  Intent Narrower extracts hard constraints → Executor drafts →
                  deterministic Python &amp; Monty sandbox check → cross-family
                  Verifier audits → Fixer repairs up to 2 passes with automatic
                  rollback if quality regresses.
                </p>
              </div>
              <div className="rounded-md border border-hairline bg-canvas p-3">
                <div className="font-mono text-[10px] uppercase tracking-wider text-warn">
                  Mode 2 · Hybrid DAG
                </div>
                <p className="mt-1.5 text-ink">
                  Decomposes multi-tool goals into a Kahn-validated 2–6 node DAG.
                  Local steps run <span className="font-mono">auto_exec</span>;
                  external SaaS steps pause at <span className="font-mono">guided_handoff</span>,
                  persisted in SQLite across page reloads.
                </p>
              </div>
            </>
          )}

          {activeTab === 'rules' && (
            <div className="space-y-3">
              <div className="rounded-md border border-accent/40 bg-accent/10 p-3">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-accent">
                  Do
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink">
                  <li>Specify output format, hard constraints, and edge cases.</li>
                  <li>Use Judge Demo for zero-cost deterministic Replay checks.</li>
                  <li>Inspect DiffInspector and Monty traces before trusting edits.</li>
                </ul>
              </div>
              <div className="rounded-md border border-danger/40 bg-danger/10 p-3">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-danger">
                  Don&apos;t
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink">
                  <li>Expect auto-execution on external SaaS dashboards (use handoff).</li>
                  <li>Treat unverified raw drafts as final without checking DET PASS/FAIL.</li>
                  <li>Paste secrets or API keys into prompts or handoff outputs.</li>
                </ul>
              </div>
            </div>
          )}

          {activeTab === 'glossary' && (
            <dl className="divide-y divide-hairline rounded-md border border-hairline bg-canvas">
              {[
                ['IntentSpec', 'Structured contract extracted before execution (format, strictness, checks).'],
                ['pydantic-monty', 'Sandboxed Python interpreter validating generated code deterministically.'],
                ['Cross-Family Verifier', 'Separate model family auditing the primary executor draft to cut blind spots.'],
                ['Rollback', 'Triggered when a repair pass degrades score or breaks deterministic checks.'],
                ['guided_handoff', 'Human-in-the-loop pause for external tools with copy-ready prompt + inbound gate.'],
                ['Replay Mode', 'Offline deterministic SSE replay from recorded SQLite fixtures ($0 cost).'],
              ].map(([term, desc]) => (
                <div key={term} className="px-3 py-2.5">
                  <dt className="font-mono text-[11px] font-semibold text-ink">{term}</dt>
                  <dd className="mt-0.5 text-xs text-ink-secondary">{desc}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </aside>
    </div>
  )
}
```

### 4.5 Empty-State Prompt Composer (Mode 1 — No Pre-fill, Raycast Keycap Chrome)

```tsx
<section className="rounded-lg border border-hairline bg-panel p-4">
  <div className="mb-2 flex items-center justify-between gap-2">
    <label
      htmlFor="mode1-prompt-input"
      className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary"
    >
      Prompt Composer
    </label>
    <span className="hidden items-center gap-1 font-mono text-[10px] text-ink-secondary sm:inline-flex">
      <kbd className="rounded border border-hairline bg-canvas px-1.5 py-0.5 text-ink">
        Ctrl/⌘
      </kbd>
      <span>+</span>
      <kbd className="rounded border border-hairline bg-canvas px-1.5 py-0.5 text-ink">
        ↵
      </kbd>
      <span className="ml-1">to run</span>
    </span>
  </div>

  <textarea
    id="mode1-prompt-input"
    value={prompt}
    onChange={(e) => setPrompt(e.target.value)}
    onKeyDown={(e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault()
        void handleRun()
      }
    }}
    rows={3}
    placeholder="Enter a technical prompt with constraints, format, or code requirements..."
    className="min-h-[84px] w-full resize-y rounded-md border border-hairline bg-canvas p-3 text-sm leading-relaxed text-ink placeholder:text-ink-disabled transition-colors duration-150 focus:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/50"
  />

  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-center gap-2 font-mono text-[11px] text-ink-secondary">
      <span>executor:</span>
      <span className="rounded border border-hairline bg-elevated px-1.5 py-0.5 text-ink">
        {selectedModel}
      </span>
    </div>

    <button
      type="button"
      onClick={() => void handleRun()}
      disabled={isRunning || !prompt.trim()}
      className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-canvas transition-colors duration-150 hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span>{isRunning ? 'Streaming...' : 'Run Mediator'}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="currentColor"
        className="h-3.5 w-3.5 translate-x-[1px]"
      >
        <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
      </svg>
    </button>
  </div>
</section>

{/* Idle schematic pipeline cue — no dashed border, no centered fluff */}
{!output && stage === 'idle' && (
  <div className="grid gap-2 rounded-lg border border-hairline bg-panel p-4 sm:grid-cols-3">
    {[
      ['01', 'Narrow Intent', 'Extract format, strictness, and checks.'],
      ['02', 'Execute Draft', 'Stream from the selected executor model.'],
      ['03', 'Verify & Repair', 'Run Python/Monty + cross-family audit.'],
    ].map(([num, title, desc]) => (
      <div key={num} className="rounded-md border border-hairline bg-canvas p-3">
        <div className="font-mono text-[10px] tabular-nums text-accent">{num}</div>
        <div className="mt-1 text-[13px] font-semibold text-ink">{title}</div>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">{desc}</p>
      </div>
    ))}
  </div>
)}
```

### 4.6 Telemetry Strip (`tabular-nums` + Preserves Playwright Test IDs & Text)

```tsx
<section
  data-testid="telemetry-strip"
  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-panel px-4 py-2 font-mono text-[11px] tabular-nums"
>
  <div className="flex flex-wrap items-center gap-2">
    <span
      className={`rounded border px-1.5 py-0.5 ${
        failoverDetected
          ? 'border-warn/60 bg-warn/15 text-warn'
          : 'border-hairline bg-canvas text-ink'
      }`}
    >
      {result.executor_model} → {result.verifier_model}
      {failoverDetected ? ' (failover)' : ''}
    </span>
    <span className="rounded border border-hairline bg-canvas px-1.5 py-0.5 text-accent">
      {result.total_latency_ms} ms
    </span>
    <span className="rounded border border-hairline bg-canvas px-1.5 py-0.5 text-ink-secondary">
      repairs: {result.repair_passes_used}
    </span>
    <span className="rounded border border-hairline bg-canvas px-1.5 py-0.5 text-ink-secondary">
      caught: {result.issues_caught_count}
    </span>
    {result.rollback_triggered && (
      <span className="rounded border border-warn/60 bg-warn/15 px-1.5 py-0.5 font-medium text-warn">
        ROLLBACK
      </span>
    )}
    {result.served_from_replay && (
      <span className="rounded border border-warn/60 bg-warn/15 px-1.5 py-0.5 font-medium text-warn">
        REPLAY
      </span>
    )}
  </div>

  <button
    type="button"
    onClick={() => void handleRecordReplay()}
    disabled={recordingState === 'saving' || recordingState === 'saved'}
    className="rounded-md border border-hairline bg-elevated px-2.5 py-1 text-[10px] text-ink transition-colors duration-150 hover:border-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60 disabled:opacity-60"
  >
    {recordingState === 'saving'
      ? 'Recording...'
      : recordingState === 'saved'
        ? 'Saved to Replay'
        : recordingState === 'error'
          ? 'Retry Record'
          : 'Record to Replay'}
  </button>
</section>
```

---

## 5. Quick Chat #2 Checklist

### Exact Frontend Files to Edit / Add
1. `frontend/src/index.css` — add `@theme` tokens while keeping line 1 `@layer base, xyflow, utilities;` untouched.
2. `frontend/index.html` — decide font strategy (below) so `Inter` + `JetBrains Mono` actually render in 4K capture.
3. `frontend/src/components/JudgeDemoPopover.tsx` *(new)* — 3 Offline Replay presets with `Load Prompt` + `Run Demo`.
4. `frontend/src/components/GuideDrawer.tsx` *(new)* — 3-tab right slide-over drawer (`How It Works`, `Do's & Don'ts`, `Glossary`), Escape & outside click.
5. `frontend/src/components/TopBar.tsx` — solid matte header (drop `backdrop-blur-sm`), geometric SVG mark, custom-styled `<select>`, `Judge Demo` + `Guide` triggers, `focus-visible:` rings.
6. `frontend/src/App.tsx` — centralize the 3 `DEMO_PRESETS` constants and wire `onRunPreset` / `onLoadPresetPrompt` props (handling Mode 1 prompt injection nonce + Mode 2 goal/preset triggers cleanly).
7. `frontend/src/components/Mode1Workspace.tsx` — **empty initial prompt**, remove inline `"Demo Presets"` bar, align container to `max-w-6xl`, add `<kbd>` hint, `tabular-nums`, idle 3-step pipeline strip, remove redundant `served_from_replay` / `REPLAY MODE` duplicates, unify error banner + `#0EA572` hover.
8. `frontend/src/components/Mode2Workspace.tsx` — **empty initial goal**, remove `"Load MVP Stack Preset"` button, replace dashed centered empty state with solid hairline schematic panel, fix `#0EA571` → `#0EA572` hover typo, bump `text-[9px]` → `text-[10px]`, add `tabular-nums`, align `<kbd>` hint and error banner.
9. `frontend/src/components/DAGNodeCard.tsx` — add `tabular-nums` to latency readout, switch `#667085` readable metadata (`node_id`, format) to `#9AA4B2` or semantic token, tighten radius to `rounded-md`.
10. `frontend/src/components/DiffInspector.tsx` — add `tabular-nums` to score/passes/issues summary, normalize `/12` tints to `/15`, switch readable metadata from `#667085` to `#9AA4B2`.
11. `frontend/src/components/HandoffDrawer.tsx` — remove off-palette `#FCD34D` (use `#F3F5F8` body + `#F59E0B` label/border), unify `#0EA572` hover, add `focus-visible:` rings, switch readable uppercase labels from `#667085` to `#9AA4B2`.
12. `tests/e2e/test_app_playwright.spec.ts` — update ONLY the 2 preset-click lines (see selector table below). **Do NOT weaken any assertions.**

### Dependencies Needed
- **Zero new npm packages required.** All icons (~5 minimal SVGs), drawers, popovers, tabs, `<select>` chevron, and keyboard handlers are pure React `19.3.1` + Tailwind `4.3.5`.
- **Optional font choice (strictly justify):**
  - *Option A (Zero network risk, best for offline 4K recording):* Commit local variable `.woff2` files for `Inter` + `JetBrains Mono` in `frontend/public/fonts/` and declare `@font-face` in `index.css` — works even when Playwright blocks external domains!
  - *Option B (Fastest, zero repo binary weight):* Add Google Fonts `<link>` in `frontend/index.html` with `display=swap` (note: keep system fallbacks clean because offline Replay E2E won't fetch Google Fonts if disconnected).

### Playwright Selector Impacts (`tests/e2e/test_app_playwright.spec.ts`)

| Line | Existing Selector / Assertion | Impact After Polish | Action in Chat #2 |
| :---: | :--- | :--- | :--- |
| `40` | `page.getByRole('switch', { name: /replay/i })` | Safe (preserved in `TopBar.tsx`) | None |
| `47` | `page.getByRole('button', { name: /Preset 1:\s*Monty Self-Fix/i }).click()` | **BREAKING** — inline preset bar moved into `Judge Demo` popover | Click `page.getByRole('button', { name: /Judge Demo/i })`, then click `page.getByRole('button', { name: /Run Demo — Preset 1:\s*Monty Self-Fix/i })`. |
| `50-53` | `getByTestId('telemetry-strip')` containing `/REPLAY/i`, `/ms/i`, `/caught/i` | Safe (preserved verbatim) | None |
| `56-63` | `DiffInspector` region/button matching `/diff inspector/i`, `aria-expanded`, `'+ '`, `'- '` | Safe (preserved verbatim) | None |
| `76` | `getByRole('button', { name: /Record to Replay/i })` | Safe (preserved verbatim) | None |
| `106` | `page.getByRole('button', { name: /Preset 3:.*MVP Stack DAG/i }).click()` | **BREAKING** — moved into `Judge Demo` popover | Click `page.getByRole('button', { name: /Judge Demo/i })`, then click `page.getByRole('button', { name: /Run Demo — Preset 3:.*MVP Stack DAG/i })`. |
| `119` | `getByRole('button', { name: /Execute Workflow/i })` | Safe (preserved verbatim) | None |
| `120` | `getByRole('region', { name: /guided handoff drawer/i })` | Safe (preserved verbatim) | None |
| `124` | `drawer.getByRole('button', { name: /Copy Verified Prompt/i })` | Safe (preserved verbatim) | None |
| `136` | `page.locator('#handoff-paste-textarea')` | Safe (preserved verbatim) | None |
| `140` | `drawer.getByRole('button', { name: /Verify & Resume/i })` | Safe (preserved verbatim) | None |
| `144` | `getByRole('button', { name: /Accept As-Is/i })` | Safe (preserved verbatim) | None |
| `150` | `getByTestId('mode2-telemetry-strip')` containing `/status:\s*COMPLETED/` | Safe (preserved verbatim) | None |

### Chat #2 Verification Commands
```powershell
npm --prefix frontend run lint
npx --prefix frontend tsc --noEmit
npm --prefix frontend run build
frontend/node_modules/.bin/playwright test tests/e2e/test_app_playwright.spec.ts
```
*(Plus manually inspect Normal Use empty landing, `Judge Demo` Escape/outside click, `Guide` 3 tabs Escape/outside click, and `Inter` + `JetBrains Mono` rendering at 4K `3840×2160` or `1920×1080` HiDPI 2× before recording.)*
