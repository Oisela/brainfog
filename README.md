# Brainfog

**A local-first study app that makes you think first.** A guided AI tutor that enforces your own attempt in code, an interactive whiteboard that builds explanations step by step, an integrated LaTeX & Markdown workspace, and all your data as plain files on your own machine.

Built by a physics student for daily university coursework — open source so others can inspect the architecture, learn from it, and use it from 1.0 onward.

**[Live Landing Page & Interactive Demo](https://oisela.github.io/brainfog/)** · [Releases (v0.8.49)](https://github.com/Oisela/brainfog/releases) · [Deutsch](README.de.md)

![Brainfog whiteboard in dark mode: step-by-step Brewster angle derivation, interactive check question, live physics simulation with sliders, 3D electric field, and the guided tutor sidebar](docs/bilder/readme/whiteboard.gif)

> [!NOTE]
> **Current release: `v0.8.49` (Linux AppImage & Windows Installer).** Brainfog runs daily in real university study, with a German/English interface and signed in-app updates with one-click rollback. **1.0** will be the first release built for broad adoption with a streamlined first-run setup. Until then, explore the [live demo](https://oisela.github.io/brainfog/), inspect the codebase, or try a release on a backup copy.

## Why

An AI that hands you the answer feels like learning. Research shows it usually is not.

- Students with plain GPT-4 scored 48 % higher on practice problems, but **17 % worse on the exam without it** than students who never used AI. A guided tutor that withheld answers and gave hints avoided the harm. ([Bastani et al., PNAS 2025](https://doi.org/10.1073/pnas.2422633122), ~1,000 high school students)
- In a university physics course, a pedagogically guided AI tutor **more than doubled the median learning gain** of an active-learning class, in less time. ([Kestin et al., Sci. Rep. 2025](https://doi.org/10.1038/s41598-025-97652-6), 194 students)
- Students in passive lectures felt they learned more while actually learning less — productive effort feels worse than it is. ([Deslauriers et al., PNAS 2019](https://doi.org/10.1073/pnas.1821936116))

Brainfog encodes one rule directly in its Rust core rather than leaving it to model goodwill: **your attempt comes first.** Help climbs a structured ladder, and solutions stay locked until you have tried.

## Brainfog in Action (`v0.8.49`)

All recordings below were captured directly from the running desktop app in dark mode on an isolated synthetic physics vault.

### Knowledge Constellation & Cortex Workshop
Real FSRS-derived knowledge constellation (*Gehirn*) paired with the Cortex Workshop (*Tutor-Werkstatt*): 6 memory layers (`G1`–`G6`), live token-budgeted Context Assembler, interactive 90° architecture flowchart, and a catalog of 21 interactive tile templates with an $O(1)$ Top-3 code router.

![Brainfog knowledge constellation and Cortex Workshop in dark mode: 6 memories G1 to G6, Live-Assembler, 90-degree flowchart, and 21 interactive tile templates](docs/bilder/readme/brain-cortex.gif)

### Overleaf-Style LaTeX Editor & Markdown Notes
Side-by-side LaTeX editing with live local compilation (`Tectonic`, `latexmk`, or `pdflatex`), SyncTeX forward/backward jumping, structured error console, and prose-only writing coach — alongside Markdown notes with KaTeX math, A4 page mode, margin comments, and `[[wiki backlinks]]`.

![Brainfog LaTeX split-PDF editor and Markdown workspace in dark mode: live pdflatex build, outline navigation, KaTeX equations, backlinks, and writing coach](docs/bilder/readme/latex-notes.gif)

### Weekly Planning & FSRS-6 Review (incl. Image Occlusion)
Weekly study chains per subject with deadlines, exam countdowns, morning check-in and evening check-out — connected directly to FSRS-6 spaced repetition supporting formula cards, multiple choice, and interactive **Image Occlusion** (*Bild verdecken*).

![Brainfog weekly study planner and FSRS spaced repetition in dark mode: weekly step chain, deadlines, exam countdowns, formula flashcard, and interactive image occlusion](docs/bilder/readme/review-plan.gif)

## What Runs Today (`v0.8.49`)

- **Guided Tutor & Interactive Whiteboard.** Step-by-step lessons and exercises with KaTeX formulas, derivations, 2D/3D simulations, check questions, sandboxed applets, web tiles in reader mode, and arXiv/Crossref research. Each line on an exercise sheet tracks its provenance (you, hint, or tutor).
- **6-Layer Cortex & 21 Tile Templates.** Real Cortex Workshop with memories `G1`–`G6`, Rust Live-Assembler (`< 3,000` tokens), 21 interactive tile templates with Top-3 code routing, A/B style calibration, and ACE background reflection with 1-click undo.
- **Overleaf-Style LaTeX & Rich Files.** Local LaTeX workspace with Split-PDF, SyncTeX, isolated builds (`.lern/tex-build/`), and writing coach; Markdown notes with KaTeX, margin comments, and backlinks; previews for PDF, DOCX, PPTX, images, and code.
- **FSRS-6 Review & Image Occlusion.** Flashcards, multiple choice, and interactive mask-based image occlusion cards — every interval and mastery metric is recomputed from append-only logs.
- **Planning, Exams & Podcasts.** Weekly study plans, deadlines, exam countdowns, past-exam practice and oral exam mode, morning/evening check-ins, plus an on-demand study podcast generator, library, and persistent mini-player.
- **Lecture Recorder & Local Speech.** Record via microphone or system-audio loopback, drop live markers while listening, and transcribe locally on-device with Whisper (`candle`) or optional Gemini Transcribe with automatic local fallback.
- **Local-First & Multi-Sync.** Plain Markdown & JSONL files on disk, private Git sync and Sync-v2 (S3/Cloudflare R2 & WebDAV with optional E2E encryption and conflict dialog), automated backups, signed updates, and one-click version rollback.

Bring your own AI access (Anthropic Claude, OpenAI, Google Gemini via API key/subscription, or any MCP client). Review, planning, LaTeX/Markdown editing, file management, and saved whiteboards work completely offline without AI.

## Architecture & Systems

```mermaid
flowchart TB
    UI["Desktop App (Tauri v2 · React · TypeScript)"]
    CLI["lern-cli (Terminal)"]
    MCP["lern-mcp (MCP Server for Claude & External Clients)"]

    subgraph Workspace["Rust Workspace"]
        AGENT["lern-agent\nAgent Loop · Tool Registry · Sessions"]
        KI["lern-ki-http\nMulti-Provider HTTP · Fallback · Cost Guard"]
        CORE["lern-core\nVault Format · Append-Only Logs · FSRS-6\nNo-Spoiler Rules · Cortex Assembler · LaTeX · Sync"]
        SPRACHE["lern-sprache\nLocal Whisper (candle) · Audio · VAD"]
    end

    VAULT[("Local-First Vault\nMarkdown · JSONL Logs · Attachments")]
    REMOTE[("Git / Sync-v2\nS3 · R2 · WebDAV (E2E)")]

    UI --> CORE
    UI --> AGENT
    UI --> SPRACHE
    CLI --> CORE
    MCP --> CORE
    AGENT --> CORE
    AGENT --> KI
    CORE --> VAULT
    VAULT <--> REMOTE
```

### Core Engineering Principles

- **Local-First & Event-Sourced Append-Only Vault + FSRS-6:** Every object (subject, topic, note, card, whiteboard, plan) has a stable ULID and lives in human-readable Markdown/JSONL files written atomically (`write_atomic`). Reviews, progress, and whiteboard edits are recorded in per-device append-only JSONL logs; FSRS-6 schedules and mastery states are always derived deterministically, minimizing cross-device merge conflicts.
- **Deterministic No-Spoiler Core (*Code before AI*):** Everything computable runs in Rust (`lern-core`) — FSRS scheduling, hint-ladder locks, mathematical step verification (incl. symbolic SymPy bridge), file indexing, and context filtering. The model receives verified structured state and focuses strictly on explanation and questioning.
- **6-Layer Cortex (`G1`–`G6`) & Live-Assembler:** Separates immutable pedagogical invariants (`G1`, locked against silent mutation), 21 tile templates (`G2`), personal style (`G3`), subject rules (`G4`), log-derived topic mastery (`G5`), and background curation logs (`G6`). Before each tutor turn, the Rust assembler builds a compact briefing (`< 3,000` tokens) with an $O(1)$ Top-3 template router so prompt quality scales without prompt bloat.
- **Multi-Provider AI with Fallback & Dynamic Effort:** `lern-ki-http` abstracts Anthropic, OpenAI, and Google Gemini behind a thin interface with reused HTTP/2 pools, configurable fallback chains (subscriptions before paid APIs by default), fail-closed cost/budget guards, and task-adaptive reasoning effort.
- **Equal-Rights MCP Server (`lern-mcp`):** External MCP clients use the exact same `lern-core` functions, validation rules, and atomic writers as the desktop app — fixes and invariants apply everywhere simultaneously.
- **Local Speech, Audio & Isolated LaTeX:** `lern-sprache` keeps tensor/Whisper (`candle`) code decoupled from `lern-core` so the core stays lightweight and portable. LaTeX compilation runs external `tectonic`/`latexmk`/`pdflatex` processes strictly with `-no-shell-escape`, timeouts, and isolated build directories under `.lern/tex-build/`.
- **Automated Quality Assurance:** Every PR passes Rust formatting & `clippy -D warnings`, 3,400+ Rust core tests, generated TypeScript bindings (`ts-rs`), 4,000+ Vitest frontend tests, KaTeX validation, a design-token CSS guard, an applet sandbox self-test, and headless WebDriver UI-geometry verification under Xvfb.

### Repository Layout

| Folder | Responsibility |
|---|---|
| `crates/lern-core` | Core domain logic (UI-free): vault format, append-only logs, index, FSRS-6, Cortex assembler, no-spoiler rules, LaTeX runner, Sync-v2 |
| `crates/lern-agent` | Tutor agent loop, session event log, tool registry, ACE background checks & model slots |
| `crates/lern-ki-http` | Multi-provider LLM & TTS HTTP adapters, fallback chain, budget/cost guards |
| `crates/lern-mcp` | Model Context Protocol server exposing `lern-core` to external AI clients |
| `crates/lern-cli` | `lern` command-line interface (vault inspection, sync, test vault generation) |
| `crates/lern-sprache` | On-device Whisper transcription (`candle`), audio capture, VAD & Smart-Turn detection |
| `app/` | Tauri v2 desktop shell + React/TypeScript frontend |
| `typen/` | TypeScript types generated from Rust (`scripts/typen.sh`) |
| `docs/` | Binding vault specification (`FORMAT.md`, `format/`), architecture (`ARCHITEKTUR.md`), release notes (`RELEASES.md`), and synthetic example vault (`beispiel/`) |

Code and comments are in English; user-facing docs are primarily in German.

## Roadmap Toward 1.0

What is honestly still ahead before calling it 1.0:

| Area | Current State |
|---|---|
| **Mobile & Web clients** | Planned — `lern-core` is intentionally UI- and desktop-free to target Android/mobile and web later |
| **First-run onboarding** | Works for a power user today; 1.0 aims for a guided setup in minutes rather than an evening |
| **Surface simplification** | Ongoing consolidation of settings, views, and defaults so the daily workflow stays calm and uncluttered |

No fixed release date — 1.0 ships when it is ready to hand to a fellow student without a manual.

## Build & Test from Source

Prebuilt binaries (Linux AppImage, Windows installer) are published under [Releases](https://github.com/Oisela/brainfog/releases/latest).

```bash
cargo fmt --all
cargo clippy --all-targets -- -D warnings
cargo test --all
cd app && npm ci && npm run build && npm test
```

On Linux, install system build dependencies via `scripts/setup-linux.sh`.

## Contributing

Pull requests are welcome. Every PR runs through `.github/workflows/ci.yml` and is reviewed before merging. New logic comes with tests on temporary vaults, and data-format changes start in `docs/FORMAT.md`.

Personal data, private study vaults, and API keys never belong in this repository.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): use, inspect, modify, and share freely for noncommercial purposes.
