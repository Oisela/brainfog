# Brain Fog (In Progress)

**A study app that makes you think first.** A tutor that asks before it tells, a whiteboard that builds the explanation step by step, and all your data as plain files on your own machine.

I am a physics student and I build this for my own degree. It is open so others can look, learn from it and, from 1.0 on, use it.

[Landing page and live demo](https://oisela.github.io/brainfog/) · [Releases](https://github.com/Oisela/brainfog/releases) · [Deutsch](README.de.md)

![A lesson in Brain Fog: the tutor walks through the Brewster angle on a whiteboard, with a graph you can change, a derivation and a check question](docs/bilder/readme/lesson.gif)

> [!IMPORTANT]
> **Brain Fog is at 0.8 and not ready for you yet.** It runs every day, but for one person on one setup. The interface is German, things change every week, and some of what you see below is still a design. **1.0 is the first version meant for other people**, with a much simpler start. Until then: look around, try the demo, come back later.

## Why

An AI that hands you the answer feels like learning. Mostly it is not.

- Students with plain GPT-4 did 48 % better on practice problems. On the exam without it they scored 17 % worse than students who never had it. A tutor version that only gave hints avoided the damage. ([Bastani et al., PNAS 2025](https://doi.org/10.1073/pnas.2422633122), about 1,000 high school students)
- In a university physics course, a guided AI tutor more than doubled the median learning gain of an active-learning class, in less time. ([Kestin et al., Sci. Rep. 2025](https://doi.org/10.1038/s41598-025-97652-6), 194 students)
- Students in a passive lecture felt they learned more and learned less. Effort feels worse than it is. ([Deslauriers et al., PNAS 2019](https://doi.org/10.1073/pnas.1821936116))

Brain Fog is built around one rule, and it is fixed in code, not left to the model: **your attempt comes first.** Help arrives in steps, and the solution stays locked until you have tried.

## What it looks like

These pictures show the real app, built from the current code, on the invented example data that ships with the repo.

| | |
|---|---|
| ![The week on the home page as a chain of small steps, with deadlines and exams](docs/bilder/readme/home.png) | ![A flashcard with a formula and the three answers: did not know, with effort, knew at once](docs/bilder/readme/review.png) |
| **Your week** as a chain of small steps, with deadlines and exam countdowns. | **Review** with spaced repetition (FSRS). You grade yourself, the app schedules. |

![The whole lesson board: a statement, a graph with a slider, a derivation and a check question](docs/bilder/readme/board.png)

**A lesson is a whiteboard.** The tutor lays tiles one at a time: a sentence to remember, a graph with a slider, a derivation line by line, a question for you. You can write on it, ask in between, and come back to it later.

## What works today

Used daily, with rough edges:

- **Guided tutor.** You try first. Help comes as a ladder: the place in your script, the theory, a leading question, the first step. The core refuses to show a solution before an attempt.
- **Lessons and exercises on a whiteboard.** Graphs with sliders, derivations, 3D, check questions. In an exercise the solution sheet grows line by line, and each line records where it came from: you, a hint, or the tutor.
- **Review** with FSRS flashcards and multiple choice. Progress is never stored as a number. It is always computed from append-only logs.
- **Planning.** A weekly plan per subject, deadlines, exams, a short check-in in the morning and a check-out at night.
- **Your own files.** PDFs and Markdown notes with LaTeX. A subject folder becomes a *Cortex*: the tutor knows which script counts, which notation you use and what the examiner wants.
- **It remembers where you got stuck.** What you could do alone, where you needed help and what helped is read from the logs, per topic, and the tutor can ask for it.
- **Lecture recorder.** Record, set markers while listening, work through the markers afterwards.
- **Open to other tools.** An MCP server gives Claude or any other MCP client the same tools the app has.
- **Yours.** Plain files in a folder, sync through your own private git repo, backups, signed updates, one click back to the previous version. Linux and Windows.

You bring your own AI access (an API key or an MCP client). Review, planning, files and the whiteboard work without one.

## What is still a design

The new **brain page** and the **Cortex workshop** in the [demo](https://oisela.github.io/brainfog/) show where this is going. They run on fixed sample data and are not connected to the tutor yet.

![Prototype: a 3D brain showing what the tutor has learned about you, with the six memories G1 to G6](docs/bilder/readme/brain.gif)

| Idea | State |
|---|---|
| A 3D brain that shows what the tutor has learned about you | picture only, sample data |
| Six memories (G1 to G6), from fixed teaching rules to your personal style | the subject rules (G4) and the topic state from logs (G5) exist in the core; the page shows sample data, the rest is design |
| An assembler that packs only what matters into a short briefing for the tutor | design |
| A catalog of 21 tile patterns, of which the tutor gets the best three | design; the real tutor has 6 templates today |
| A/B training: pick the explanation that works better for you | choices are saved, they do not change the tutor yet |
| A background reviewer that proposes small rule changes, each with undo | design |

![Prototype: how the Cortex is meant to work as a system](docs/bilder/readme/workshop.png)

## What 1.0 means

1.0 is the point where I would tell a fellow student to install it:

- a first start that takes minutes, not an evening
- far fewer switches and views
- the designs above are either real or gone

No date. It is done when it works.

## How it is built

```
          Desktop app (Tauri 2, React)
 lern-cli (terminal) ──────┐
 lern-mcp (Claude, MCP) ───┤
                           ▼
                  lern-core (Rust)
          format · logs · index · sync · FSRS
                           ▼
        Vault folder (Markdown, JSONL)  ⇄  git
```

One Rust core knows the rules. The app, the command line and the MCP server all use it, so every fix lands everywhere. What can be computed is computed in code; the AI gets finished data and only phrases it.

| Folder | What is in it |
|---|---|
| `crates/lern-core` | all logic: vault, data format, logs, index, sync, FSRS, import |
| `crates/lern-cli` | the command line `lern` |
| `crates/lern-mcp` | the MCP server |
| `app/` | the desktop app, interface only |
| `typen/` | TypeScript types generated from Rust (`scripts/typen.sh`) |
| `docs/FORMAT.md`, `docs/format/` | the data format of the vault, binding |
| `docs/beispiel/` | an example vault with invented content; the tests run on it |

Code and comments are in English, the interface and the docs in German.

## Try it anyway

The [latest release](https://github.com/Oisela/brainfog/releases/latest) has an AppImage for Linux and an installer for Windows. Expect German, expect rough edges, and keep a backup of anything you care about.

Build and test from source:

```bash
cargo fmt --all
cargo clippy --all-targets -- -D warnings
cargo test --all
cd app && npm ci && npm run build && npm test
```

Set up a Linux machine with `scripts/setup-linux.sh`.

## Contributing

Pull requests are welcome. Every PR runs through the checks in `.github/workflows/ci.yml` and is reviewed before it merges. New logic comes with tests. Changes to the data format start in `docs/FORMAT.md`.

Personal data, study data and keys never belong in this repo. The check “Namen” stops PRs that contain a word from a private list.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): use, change and share it, but not commercially.
