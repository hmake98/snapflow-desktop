# SnapFlow Agents: specification

Status: **Draft for review.** A spec that is partly built says so at its top.

SnapFlow captures a bug. These specs let it also explain the bug and fix it, using the Claude Code already installed on the user's computer, from a Snap to a draft pull request.

| Spec                                                         | Covers                                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| [01-code-sources.md](01-code-sources.md)                     | GitHub repositories and local folders in a Workspace, setup, code index |
| [02-capture-context.md](02-capture-context.md)               | What Snaps and Sessions record                                          |
| [03-analysis.md](03-analysis.md)                             | Analysing a Snap or a Session                                           |
| [04-agent-runtime.md](04-agent-runtime.md)                   | Claude runtime, pipeline, models, safety, limits                        |
| [05-assistant-and-settings.md](05-assistant-and-settings.md) | The Assistant chat, notifications, settings                             |
| [06-delivery-plan.md](06-delivery-plan.md)                   | Order of work, tickets, tests                                           |
| [07-usability.md](07-usability.md)                           | Setup, one-step actions, decisions, recovery. Wins where specs differ   |
| [08-run-supervision.md](08-run-supervision.md)               | Queue, stuck runs, review decisions, cleanup, outcomes, Source Notes    |

Decision record: [ADR-0008](../adr/0008-local-claude-code-agents.md). These specs replace the CI-runner design in [background-agents.md](../plans/background-agents.md).

## Requirements and recommended changes

| You asked for                                       | Specified as                                                                  | Change and reason                                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Workspace is a project with many repos              | A Workspace holds many **Code Sources**                                       | "Project" is avoided: `CONTEXT.md` rules it out, and Zoho Projects already uses it           |
| Local folders instead of GitHub                     | A Code Source is `github` or `folder`; one Workspace can mix them             | Writing code needs git. A folder without git gets analysis only until `git init`             |
| Set up SnapFlow files and codebase-memory MCP first | A setup step per Code Source                                                  | Files go in SnapFlow's data folder, not your repository                                      |
| Capture background details                          | A structured context file per Snap                                            | Console and network data need a browser extension (phase 4)                                  |
| Subagent in the background, not the main agent      | SnapFlow's own code runs each stage as a separate `claude` process            | A model that spawns its own subagents cannot reliably enforce permissions, budgets or resume |
| Analyse first, then pick the best model             | A cheap triage stage, then a routing table you can edit                       |                                                                                              |
| Split long tasks                                    | The planner returns tasks with dependencies                                   | Capped in number                                                                             |
| Planning to PR without manual work                  | Autonomy levels. Default: small, confident fixes run through; others ask once | PRs are drafts and are never merged by SnapFlow                                              |
| Main agent replies in 2 or 3 lines                  | The **Assistant**, with a fixed reply shape                                   | Enforced by output schema, not only by prompt                                                |
| Borrow an existing agent supervisor's workflows     | Queue, stuck-run recovery, review decisions, cleanup, notes (spec 08)         | Ideas only, no code: SnapFlow's own orchestrator stays in control, and fits non-experts      |

## Principles

1. **The user's checkout is never touched.** Agents work in separate git worktrees.
2. **Agents never hold tracker or GitHub tokens.** SnapFlow's main process pushes and opens PRs.
3. **Captured content is untrusted.** A screenshot or page title can contain instructions.
4. **Nothing is sent to Claude until the user turns agents on** for that Workspace.
5. **No server** ([ADR-0007](../adr/0007-no-server-now-pocketbase-later.md)).
6. **Every run is visible, stoppable and resumable.**
7. **Unfinished work is never discarded without the user's confirmation.**

## New terms (add to `CONTEXT.md` with the first ticket)

- **Code Source**: a GitHub repository or local folder attached to a Workspace. Not a Connector (a Connector is where Snaps sync to). _Avoid_: project, linked repo.
- **Agent Run**: the work on one Snap or one request, from triage to result.
- **Stage**: one step of an Agent Run, run as one `claude` process.
- **Task**: a part of a large Agent Run, limited to one Code Source.
- **Assistant**: the chat the user talks to. It starts and reports runs; it does not edit code.
- **Source Notes**: short facts SnapFlow learned about one Code Source from earlier runs, kept in SnapFlow's data folder. _Avoid_: memory, repository notes.

## Release gate

Using a user's Claude subscription from a distributed app is **not clearly permitted**. Anthropic's [legal page](https://code.claude.com/docs/en/legal-and-compliance) says third parties may not route requests through Free, Pro or Max credentials on users' behalf, and also allows users to sign in to the unmodified Claude Code binary themselves. It does not say which of these applies to an app that runs that binary.

SnapFlow is intended for public release, so this gate applies. Build behind a feature flag. Get Anthropic's written answer before enabling it in a release. If the answer is no, the fallback is API-key sign-in through the same runtime.

## Open questions

1. ~~Public release or personal tool?~~ **Answered: public release.** SnapFlow is meant for other people to use, so the release gate above stays in force.
2. Should a run start automatically when a Snap is saved? Specified as off by default.
3. Is a browser extension acceptable for console and network capture?
4. Should PR status sync back to the Zoho bug or GitHub issue? Specified as yes, in phase 3.
