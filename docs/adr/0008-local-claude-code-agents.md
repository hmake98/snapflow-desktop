# 0008 — Agents run on the user's own Claude Code, orchestrated by SnapFlow

## Status

Proposed (2026-12-19). Not accepted until the release question below is answered.

## Context

SnapFlow should analyse Snaps and fix the bugs they show. The draft plan in `docs/plans/background-agents.md` ran fixers in each repository's CI with the customer's API key. The wanted experience is local: use the Claude Code the user already has, work on local folders as well as GitHub repositories, and need little setup. The bring-your-own-key AI feature was removed in #54.

## Decision

- The main process runs the user's installed, unmodified `claude`. SnapFlow stores no Claude credentials.
- Sequencing, permissions, budgets and all git and GitHub writes are SnapFlow code. Models work inside one stage at a time.
- Work happens in git worktrees on the user's computer. PRs are drafts.
- No server, keeping ADR-0007.
- Supervision workflows (queue, stuck-run recovery, review decisions, cleanup) are written as SnapFlow's own code, borrowing ideas but no code from existing agent supervisors (spec 08).

## Consequences

- Runs only while the computer is on and SnapFlow is running.
- Code runs on the user's computer. Isolation is weaker than a CI runner, and weakest on native Windows.
- Usage counts against the user's own plan limits.
- **Release question:** Anthropic's terms do not clearly allow a distributed app to use a user's subscription through the CLI. SnapFlow is intended for public release, so this blocks enabling the feature there. Keep it behind a flag until answered in writing.

## Alternatives

- **CI runner with an API key:** works with the computer off and isolates better; needs per-repository setup and separate billing, and cannot use local folders.
- **MCP server only** (the user's Claude Code reads Snaps): smallest and lowest risk; no in-app experience.
- **API key with the Agent SDK:** clearly permitted; does not use the subscription.
- **Embed an existing coding-agent supervisor:** reuses tested workflows; built for an expert driving terminal sessions with shell tooling, so it would put another project's code and assumptions in charge of runs, permissions and delivery in an app for non-experts. Its ideas are adopted instead (spec 08).
