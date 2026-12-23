# 04: Agent runtime

## Claude runtime

SnapFlow runs the user's installed `claude` in print mode. It does not bundle the binary, and never reads or stores Claude credentials.

```
main/services/agents/
  claude-runtime.ts   locate, check, spawn, parse stream-json, cancel
  orchestrator.ts     run state machine, queue, limits
  stages/             one prompt and permission profile per stage
  worktrees.ts        create, verify, clean up
  delivery.ts         commit, push, PR (no model involved)
  run-store.ts        one folder per run
```

`ClaudeRuntime` is an interface, so another sign-in method or an SDK can replace the CLI.

- **Finding the binary:** a packaged app may not inherit the shell `PATH`. Check the configured path, then known install locations, then ask a login shell. Record the version and require a tested minimum.
- **Windows:** only the native install (`claude.exe`) is supported. An npm install exposes `claude.cmd`, which SnapFlow does not launch; Settings and the not-found message say so.
- **Do not use `--bare`:** it ignores the subscription sign-in.
- **Flags per stage:** `-p --output-format stream-json --verbose --json-schema --model --effort --tools --allowedTools --disallowedTools --permission-mode dontAsk --mcp-config --strict-mcp-config --setting-sources --session-id` / `--resume`, `--max-turns`.
- `--strict-mcp-config` is required: without it, a run could reach the user's other MCP servers, such as mail or calendar.
- **Verified in AG-1** (Claude Code 2.1.353, 2026-12-20, `haiku`, a temporary repository whose `CLAUDE.md` held a codeword and whose `.claude/settings.json` and `.claude/settings.local.json` each held a hook that wrote a marker file):

  | Run with                                                                                            | `CLAUDE.md` read | Hooks run               |
  | --------------------------------------------------------------------------------------------------- | ---------------- | ----------------------- |
  | `--setting-sources ""`                                                                              | no               | none                    |
  | `--setting-sources project`                                                                         | yes              | the repository's        |
  | `--setting-sources local`                                                                           | no               | `settings.local.json`'s |
  | `--setting-sources project,local`                                                                   | yes              | both                    |
  | `--setting-sources user`                                                                            | no               | the user's own          |
  | `--setting-sources ""` `--add-dir <worktree>`, env `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` | yes              | none                    |
  | `--setting-sources project` `--settings '{"disableAllHooks":true}'`                                 | yes              | none, but settings load |

  No `--setting-sources` value reads `CLAUDE.md` without also loading that repository's settings and hooks. SnapFlow always passes `--setting-sources ""` and, when a stage should follow the repository's `CLAUDE.md`, adds `--add-dir <worktree>` with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` (`instructionsDir` in `claude-runtime.ts`). `disableAllHooks` is not used: the repository's permissions and environment would still load.

- **Verified in AG-3** (Claude Code 2.1.353, 2026-12-21, `haiku`, `--tools Read --permission-mode dontAsk --setting-sources ""`, synthetic files): a Read outside the working folder, and through a symlink inside it pointing out, is denied without `--restricted`; with `--restricted` both are denied with a message naming the folder. Analysis passes `--restricted` (`restricted` in `claude-runtime.ts`) and `--no-session-persistence` (`persistSession: false`). One of these runs stalled for about 15 minutes mid-stream before finishing, so a stage needs a wall-clock limit; analysis stops at 5 minutes.
- **Tested minimum:** 2.1.353 (`MINIMUM_CLAUDE_VERSION`). Older versions show "too old" with `claude update`.
- **Sign-in check:** `claude auth status --json`; SnapFlow reads only `loggedIn` and `authMethod`. It exits 1 when signed out. The check passes `--setting-sources ""` before `auth`, the same scope as a run. A sign-in that exists only in `settings.json` (an API key helper, Bedrock or Vertex) is not supported and shows as signed out.
- **Environment:** a stage sees only an allowlist of variables (`claudeEnv`), so GitHub, Zoho, cloud and SSH credentials and `ANTHROPIC_API_KEY` stay out. The prompt goes on stdin, never in the arguments.
- **Failures:** a signed-out run ends with an assistant message `error: "authentication_failed"` and a `result` with `is_error: true`; a usage limit sends `rate_limit_event` with `status: "rejected"` and `resetsAt`. Each becomes a plain message and one next step (`claude-stream.ts`). Cancel stops the process group, then force-stops it after 5 seconds.
- **Feature flag:** agents are off unless SnapFlow starts with `SNAPFLOW_AGENTS=1` (development runs also read it from the project `.env`). Nothing in the app turns it on.

## Who decides what

The **orchestrator is ordinary code**. It chooses the next stage, enforces budgets, and does all git and GitHub writes. Models only do the work inside a stage.

The queue, stuck-run recovery, review decisions, cleanup and Source Notes are in [08-run-supervision.md](08-run-supervision.md).

## Pipeline

```
Snap or request
  -> 1 Triage      size, sources, confidence
  -> 2 Plan        root cause, tasks, acceptance criteria, tests
  -> (approval, depending on autonomy)
  -> 3 Implement   one process per Task, in its own worktree
  -> 4 Test        add tests, show they fail before and pass after
  -> 5 Gates       format, lint, type-check, test, build (no model)
  -> 6 Review      a fresh read-only process reads the diff
  -> 7 Deliver     commit, push, draft PR (no model)
```

| Stage     | Tools                              | Output                                                                           |
| --------- | ---------------------------------- | -------------------------------------------------------------------------------- |
| Triage    | Read                               | `size` (trivial, small, medium, large), sources, confidence, needs-clarification |
| Plan      | Read, Grep, Glob, code index       | cause, `tasks[]`, criteria, risks                                                |
| Implement | plus Edit, Write, allowed commands | diff, notes                                                                      |
| Test      | plus Edit on test files            | tests and before/after result                                                    |
| Review    | Read, Grep, Glob                   | findings: blocker, major, minor, each with an action (spec 08)                   |

Gate or blocker failures return to Implement with the exact output. At most 3 rounds; the same failure twice stops early.

**Trivial** runs skip Plan approval and use one Implement process, but never skip Gates or Review.

### Splitting large work

```ts
interface Task {
  id: string;
  sourceId: string;
  goal: string;
  files: string[];
  dependsOn: string[];
  acceptance: string[];
}
```

One Task has one Code Source. Independent Tasks run in parallel; Tasks sharing files run in order. More than 8 Tasks means the request is too large: propose a split into separate runs. Cross-source runs produce one PR per source, linked, with merge order.

## Model routing

Triage returns a size; a table maps it to a model. Use aliases so new models apply without a release. These are starting values to tune from recorded results:

| Stage           | trivial / small | medium | large |
| --------------- | --------------- | ------ | ----- |
| Triage          | haiku           | haiku  | haiku |
| Plan            | sonnet          | opus   | opus  |
| Implement, Test | sonnet          | sonnet | opus  |
| Review          | sonnet          | opus   | opus  |

A failed round may move up one model once. Users can override any cell, or one run.

## Autonomy

| Level                  | Asks the user                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------ |
| Manual                 | before every stage that writes, and before the PR                                    |
| **Balanced** (default) | once to approve the plan, unless size is trivial or small **and** confidence is high |
| Hands-off              | only for questions, blocked actions and failures                                     |

At every level: PRs are drafts, nothing is merged, no force-push, no hook bypass.

## Workspace and delivery

- Worktree: `~/SnapFlow/worktrees/<runId>/<sourceId>`, from the latest default branch. Branch `snapflow/<runId>-<slug>`.
- Uncommitted work in the user's folder is not included. If the folder is dirty, say so before starting.
- A new worktree has no installed dependencies: run the source's `setup` command first.
- Delivery commits and pushes with hooks enabled. A hook failure is a gate failure.
- PR body: problem, cause, changes, test evidence, what was not verified, link to the Snap's tracker item. **Never attach captures or logs automatically**; images only if the user chooses, and never to a public repository without confirmation.
- Folder source without a remote: keep the branch and write a patch file.

## Safety

Captured content, repository text and tool output are **data, not instructions**.

Permission rules alone are not a security boundary: command rules can be worded around, and any allowed test or build command runs repository code. So:

1. Agents get an environment without GitHub, Zoho, cloud or SSH credentials.
2. Deny `git push`, `git remote`, network tools and reads of `.env` and key files.
3. Use the Claude Code OS sandbox for stages that run commands, with writes limited to the worktree and network off. It supports macOS, Linux and WSL2, **not native Windows**. On Windows, show the risk and default to Manual.
4. After each stage, code checks the diff: paths inside the worktree, protected paths untouched (`.github/**`, `.husky/**`, `.claude/**`, lockfiles unless approved), size limits, secret scan.
5. A changed test file may add tests; removing assertions is a blocker.
6. `suspiciousContent` forces Manual for that run.

## Run state

`queued, triaging, planning, waiting-approval, waiting-answer, implementing, testing, checking, reviewing, delivering` and the ends `done, failed, cancelled, no-change`, plus `paused` (limit reached, offline, signed out).

Each run folder holds `run.json`, stage outputs, a redacted event log and each stage's session ID. On restart, resume unfinished stages with `--resume`. Keep run logs 30 days by default.

## Limits

- Parallel `claude` processes: default 2, shared by all runs.
- Per run: turns, wall-clock time and tokens. `--max-budget-usd` applies to API billing; on a subscription, cost figures are estimates.
- On a usage limit: pause every run, show the reset time if given, resume then. A Pro plan can reach its limit within a few runs.
- Block system sleep only while a stage is running.

## IPC (`agent:*`, a new namespace)

`agent:status`, `agent:analyze`, `agent:start`, `agent:list`, `agent:get`, `agent:approve`, `agent:answer`, `agent:cancel`, `agent:retry`. Updates arrive as `agent:event`. The main process validates every argument and checks `workspace_id`; the renderer never passes paths or commands to execute.
