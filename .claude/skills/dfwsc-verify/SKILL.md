---
name: dfwsc-verify
description: Use when verifying a DFWSC code change with project-owned checks and reporting exact pass, failure, skip, and limitation evidence.
---

# DFWSC Verification

Verification must use the target project's real tooling.

## Steps

1. Read `.dfwsc/config.json` and relevant CI, package, Makefile, or project guide commands.
2. Select checks that cover the affected behavior. Start with focused tests for fast feedback.
3. Run configured broader checks before declaring implementation work complete.
4. If a command fails, distinguish a new regression from a pre-existing or environmental failure. Do not rerun unchanged failures without a reason.
5. Record the exact command, exit status, and useful failure summary.

## Output

Report:

- `Passed`: commands that completed successfully.
- `Failed`: commands and concise diagnostics.
- `Skipped`: applicable checks not run and why.
- `Unverified`: behavior requiring unavailable services, credentials, environments, or human review.

## Rules

- Never change tests or configuration only to obtain a pass.
- Focused tests do not replace broader configured checks.
- A build, typecheck, or lint pass does not prove runtime behavior.
- Do not claim a command ran when it was inferred from CI or documentation.
