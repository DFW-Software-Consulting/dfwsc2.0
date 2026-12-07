---
name: dfwsc-context
description: Use when starting work in a DFWSC repository and needing to locate the applicable instructions, architecture, domain rules, affected consumers, and existing verification commands.
---

# DFWSC Context

Build a focused project map before changing code.

## Steps

1. Find the repository root and read every applicable `AGENTS.md` from the workspace root to the active package.
2. Read project-specific guides such as `CLAUDE.md`, `README.md`, `CONTRIBUTING.md`, `docs/context/INDEX.md`, and relevant architecture or runbook files.
3. Identify the authoritative state, entry points, affected consumers, tests, generated files, migrations, and deployment configuration for the requested behavior.
4. Inspect the working tree and treat unfamiliar changes as user work.
5. Prefer existing task runners and CI commands. Read `.dfwsc/config.json` when present.
6. Summarize only context that changes the implementation or verification decision.

## Output

Provide a short map:

- requested outcome and behavior to preserve;
- authoritative files and affected boundaries;
- relevant project rules;
- verification commands;
- uncertainties that materially affect the work.

## Rules

- Revalidate documentation claims against current code when they affect behavior.
- Do not read secrets unless essential and explicitly permitted.
- Do not turn broad workspace knowledge into permission to modify unrelated projects.
