# DESIGN.md — AI Mediator (Dual-Layer Plain-English Workbench)

## Aesthetic Direction
- Full-bleed `100vw × 100vh` (`h-dvh w-screen overflow-hidden`) split-pane workbench inspired by Claude, Linear, and Cursor.
- Effortless plain-English surface labels for everyday users, paired with subtle secondary mono tags and expandable technical details (`IntentSpec`, `Monty ty`, `Cross-Family Verifier`, `Rollback Gate`, `DAG`, `SQLite WAL`, `?run_id=`, `auto_exec`, `guided_handoff`) for AI/ML engineers and hackathon judges.
- Edge-to-edge layout separated by crisp `1px` hairlines — NO centered `max-w-*` containers, NO floating 3-card grids, NO outer page scrollbar on desktop (`lg+`), NO neon gradients, NO `backdrop-blur`, NO drop shadows on flat panes.
- Typography: Self-hosted `Inter` for UI chrome and prose; self-hosted `JetBrains Mono` (`tabular-nums`) for diffs, Monty traces, step indices, node IDs, telemetry, and secondary engineering metadata.

## Color Tokens (Monochrome Zinc + Semantic Status)
- Surfaces: `#09090B` (base canvas / dot-grid stage), `#0F0F12` (left rail / top bar), `#16161A` (elevated drawers / popovers / tutorial card), `#1E1E24` (hover / active rows).
- Hairlines: `#27272A` default (`1px`), `#3F3F46` hover/active.
- Typography: `#FAFAFA` (primary ink), `#A1A1AA` (secondary ink, AA+ contrast), `#71717A` (decorative/inactive indices only).
- Primary Action CTA: `#F4F4F5` surface with `#09090B` ink (`hover:bg-white`).
- Semantic Status Only (dots, `1px` edges, tiny mono badges, `/12` tints):
  - `#10B981` (Emerald): Pass / Verified / Live dot / Runs Automatically (`auto_exec`) / Tutorial spotlight ring / added diff lines.
  - `#F59E0B` (Amber): Offline Demo (`REPLAY`) / Manual Step (`guided_handoff`) / Rollback Gate / restrained `Judge Demo` outline trigger.
  - `#EF4444` (Red): Fail / Errors / deleted diff lines.

## Layout & Micro-Craft
- Mandatory `frontend/src/index.css` line 1: `@layer base, xyflow, utilities;` (no `tailwind.config.js`, no React Flow `colorMode`, no `applyNodeChanges`, use `changes.applyTo(current)`, memoize `nodeTypes` at module scope).
- Shell: slim edge-to-edge TopBar (`h-12`, solid matte `#0F0F12`) + `grid lg:grid-cols-[minmax(360px,40%)_1fr]` full-height split pane.
- Geometry: crisp `5px–6px` radii (`rounded-[5px]` / `rounded-[6px]`), subtle dot-grid (`20px`, `rgba(255,255,255,0.05)`) strictly on the right-pane stage/canvas.
- Optical alignment: nudge triangular play SVG icons `+1px` right (`translate-x-[1px]`).
- Motion: native Tailwind 4.3.5 utilities only (`transition-colors duration-150`, subtle `animate-pulse` on active SSE status dots). Zero third-party animation or tour libraries.
- Interactive onboarding: `TutorialOverlay` highlights real controls via `data-tour` spotlight cutouts (`#10B981` / `#FAFAFA` ring) and opens the 3-tab `GuideDrawer` (`How It Works`, `Do's & Don'ts`, `Plain-English Glossary`).
- Always surface verification provenance clearly: model → verifier pair, latency, fixes/caught count, rollback indicator, and a single amber `REPLAY` badge when `served_from_replay === true`.
