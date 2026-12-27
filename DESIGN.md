# DESIGN.md — AI Verification Mediator & On-Demand Orchestrator

## Aesthetic Direction
- Editorial, high-trust technical workbench (think Linear / Raycast / developer diff inspector).
- NO purple/pink neon gradients, NO glassmorphism clutter, NO floating decorative blobs, NO chatbot bubble metaphors.
- Typography: Clean sans (`Inter`, system-ui) for UI chrome; monospace (`JetBrains Mono`, ui-monospace) for diffs, Monty traces, node IDs, latency, and model tags.

## Color Tokens (Single Accent Discipline)
- Surface (Dark default): `#0B0D10` (canvas), `#12161C` (panels/cards), `#1B212B` (elevated/hover), `#262F3D` (1px crisp borders).
- Text: `#F3F5F8` (primary), `#9AA4B2` (secondary), `#667085` (muted metadata).
- Single Primary Accent: `#10B981` (Emerald — verified pass, primary action, active stage ticker).
- Semantic Status Only: `#F59E0B` (Amber — `guided_handoff` / `served_from_replay` badge / rollback warning), `#EF4444` (Red — deterministic fail / diff deletion).

## Layout & Micro-Craft
- Mandatory `frontend/src/index.css` line 1: `@layer base, xyflow, utilities;` (never use React Flow `colorMode`).
- Optical alignment: nudge triangular play/send/arrow SVG icons `+1px` right (`translate-x-[1px]`) inside circular or square icon buttons so they look centered visually.
- Motion: native Tailwind 4.3.5 utilities only (`transition-colors duration-150`, subtle `animate-pulse` on active SSE stage indicator). Zero third-party animation libraries.
- Always surface verification provenance clearly: Executor family vs. Verifier family badge, deterministic check pass/fail pill, rollback indicator, and amber `REPLAY MODE` pill when `served_from_replay === true`.
