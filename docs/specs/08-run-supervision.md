# 08: Run supervision

How SnapFlow's orchestrator keeps many Agent Runs moving without an expert watching: the queue, stuck runs, review decisions, cleanup, outcomes and what it learns about each Code Source.

These workflows are borrowed as ideas from a general-purpose coding-agent supervisor. No code is reused: that tool drives terminal sessions for an experienced operator, while SnapFlow is an app for people who may never open a terminal. The orchestrator stays ordinary SnapFlow code (spec 04); models only work inside a Stage.

This spec refines spec 04 where they overlap. Spec 07 still wins where they differ.

## Queue

One queue holds every Agent Run in the app, across Workspaces. It is part of the run store, so it survives a restart.

- **Capacity:** the shared limit on parallel `claude` processes (spec 04) plus **one writing run per Code Source** at a time. Setup and dependency installs are heavy, and two runs installing into one source's caches at once is a common cause of flaky failures. Read-only work (Analysis, `ask_codebase`) does not count against the per-source limit.
- **A full queue is not a failure.** A run that cannot start stays `queued` and shows "Waiting for another fix in shop-web". It never turns into an error because capacity is busy.
- **Runs do not wait just because they touch the same files.** Each has its own worktree and branch, and a later conflict is handled at delivery. A run waits for another only when it truly depends on it:
  - **Still broken** and **Change this** continue the same branch, so they wait for that run's current Stage to end.
  - A run started from a Snap that already has an unfinished run is offered as an addition to that run (spec 07), not queued beside it.
  - Tasks inside one run keep the `dependsOn` rules in spec 04.
- **Order:** oldest first. **Run now** on a queued run moves it to the front; it does not stop a running one.
- **Re-check the queue** when a process ends, a run finishes or is cancelled, a usage limit resets, the computer wakes, or a source's setup finishes. There is no polling loop.
- **Stale waits:** a run that waited for approval or an answer for more than a day is checked before it continues. If the default branch moved, the worktree is updated first; if the planned files changed upstream, the plan is redone and approval is asked again, with the reason.

## Stuck runs

A run can stop making progress without failing: the process hangs, repeats itself, or dies. The orchestrator detects this from evidence, not from guesses.

**Signs of progress** (any one is enough):

- a new stream-json event from the Stage's process;
- a file in the run's worktree changed;
- a gate command still writing output.

A run that is waiting for the user, queued or `paused` has no process and is never "stuck".

| Detected                    | Rule                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| **Stalled**                 | No sign of progress for 10 minutes (configurable under Advanced)                                |
| **Looping**                 | The same tool call with the same input 3 times in a row, or the same failing output 3 times     |
| **Out of turns, no change** | The Stage reached its turn limit and the diff did not change in its last half                   |
| **Process died**            | The process exited without a valid result, and not because of a cancel, sign-out or usage limit |

Unknown is not stuck: if the orchestrator cannot read the state (for example after sleep), it waits for the next sign rather than acting.

**Recovery**, in order, keeping the worktree, commits and earlier Stage results every time:

1. Stop the process. Restart the same Stage once in the same worktree with a new session, given the plan, the current diff and one line on what went wrong ("the last attempt repeated `npm test` without changing code").
2. If it gets stuck again, use the one model step-up spec 04 allows for a failed round, if not used yet.
3. Then stop and add one **Needs you** item: "The fix in shop-web stopped making progress while running tests. Nothing was lost." Buttons: **Try again**, **Take over**, **Discard**.

The user is told once per stuck episode, not on every check. Stuck-run counts per Stage go into the run measures (spec 06), so the limits can be tuned.

## Restart and crash recovery

Spec 04 already resumes unfinished Stages with `--resume`. In addition:

- **One owner.** Only one SnapFlow process drives runs: the existing single-instance lock, plus a lock file in the run store that a second copy (for example a portable build) respects.
- **Atomic records.** `run.json` and Stage results are written to a temporary file and renamed, so a crash never leaves a half-written result that looks finished.
- **Check the worktree before resuming.** The recorded worktree must exist, be a worktree of the right repository, be on the run's branch, and not be the user's own folder. If any check fails, the run is not resumed and a new worktree is **not** created in its place, since that could split one run's work across two copies. It becomes a **Needs you** item that says what was found.
- **The same check before every writing Stage:** the process's working folder must resolve to the run's worktree.
- **A session that cannot resume** (for example, Claude Code was updated and the session is gone) restarts that Stage from its recorded inputs. Earlier Stages are not repeated.

## Review decisions

The Review Stage (spec 04) reports findings. Severity says how bad a finding is; it does not say who decides. Each finding also carries an **action**:

| Action | Meaning                                         | What happens                                                 |
| ------ | ----------------------------------------------- | ------------------------------------------------------------ |
| `fix`  | Needed to meet the approved plan and its checks | Back to Implement, within the 3-round limit                  |
| `ask`  | Would change what the user agreed to            | One question in **Needs you**; Implement waits on the answer |
| `note` | Worth knowing, not worth changing now           | Listed under "Not changed" in the PR body                    |

**SnapFlow settles itself** (`fix`) anything that brings the change back to the approved plan: a bug in the new code, a failing gate, an acceptance check not met, a missing test for changed behaviour, a comment or doc the change made wrong. Difficulty alone never makes a finding a question.

**SnapFlow asks the user** (`ask`) when fixing it would:

- add something the plan did not include: a new feature, dependency, setting, migration, public API or larger refactor;
- need a product choice that neither the Snap nor the plan settles;
- delete data, change sign-in, permissions or secrets handling, or touch a protected path (spec 04).

**Code has the last word.** The reviewer proposes an action; the orchestrator raises it to `ask` when the fix would touch a protected path, add or change a dependency, exceed the size limit, or when a finding repeats the theme of one already fixed in this run. Repeats usually mean the fixes are piling up around a wrong approach, so another round would waste usage.

**The question** shows, in plain words: what the plan asked for, what the reviewer wants to add, the smallest option that stays within the plan, what each choice means, and SnapFlow's suggestion. The suggestion is the pre-selected button.

**Autonomy:**

- **Manual** and **Balanced** ask every `ask` finding.
- **Hands-off** takes the smaller option for scope questions and records it under "Not changed" in the PR. Destructive or security-related findings are always asked.

The review output schema gains `action` and a short `theme` per finding.

## Never lose unfinished work

Principle 7 (README). Concretely:

- **Cancel** stops processes and keeps the worktree and branch. **Discard** (spec 07) is the only action that removes unfinished work, and it always confirms first.
- **Automatic cleanup** removes a worktree only when its work is safe elsewhere: the branch is pushed and the remote head equals the local head, or the run ended `no-change`, or the user discarded it. A worktree with uncommitted changes or unpushed commits is never removed automatically.
- **Log retention** (30 days) deletes logs and event files, never a worktree that is still needed.
- **Unknown folders** under `~/SnapFlow/worktrees/` that no run record claims are listed in Settings for the user to inspect or remove. They are never deleted on SnapFlow's own judgement.
- **Removing a Code Source** stays blocked while a run uses it (spec 01). A source whose runs hold unpushed work asks first and lists them.
- **Disk use:** Settings shows the space kept by worktrees, with **Clean up finished work**, which follows the automatic rule above.

## Outcomes in plain words

Every run ends with one sentence built from the same three parts, in the Assistant reply shape (spec 05): what happened, what was kept, what to do next.

| End         | Example                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `done`      | "Checkout button fix is ready: a draft PR in shop-web. Tests pass."                                     |
| `no-change` | "No code change was needed: the coupon total is already recalculated on main. Nothing to review."       |
| `failed`    | "The fix stopped: tests could not run in shop-web. The changes so far are kept. Edit the test command." |
| `cancelled` | "Stopped as you asked. The changes so far are kept until you discard them."                             |
| `paused`    | "Waiting for your Claude usage limit to reset at 14:00. The fix continues by itself."                   |

- **"Ready" needs proof.** After pushing, delivery reads the PR back from GitHub and checks it is a draft and its head is the commit that passed Review. If not, the run says delivery did not finish, never "ready".
- Stage names, models, session IDs and file paths stay under **Details**, as in spec 07.

## Source Notes

SnapFlow keeps short notes per Code Source about what it learned from earlier runs, so the next run does not repeat the same discovery or mistake.

- **Where:** `<userData>/sources/<id>/notes.md`, beside the source's other SnapFlow files (spec 01). Never written into the repository, and never into its `CLAUDE.md` or `AGENTS.md`.
- **What:** facts that save a later run time, such as "tests need `TZ=UTC`", "`npm test` runs in watch mode; use `npm test -- --run`", "the API lives in `services/api`", or a correction the user made ("don't change the generated files in `src/gen`").
- **How they are written:** the Plan, Implement and Test Stages may return up to 3 `learned` items in their output schema. Code removes duplicates, caps the file at about 40 short lines (oldest dropped), and records which run added each line. No model edits the file directly.
- **Visible:** new notes appear in the run's result ("SnapFlow learned 1 thing about shop-web"), and the user can edit or delete any line in the source's settings.
- **Treated as data:** notes go to later Stages as context, never as instructions. A run with `suspiciousContent` saves no notes. A note that would change a command still needs the user's approval, as command changes in spec 01 do.
- **Kept per source,** not per Workspace or globally, so what is true of one repository is not applied to another.

## Left out, and why

| Workflow in the borrowed design                         | Why SnapFlow leaves it out                                                                                     |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sending messages into a running agent                   | Each Stage is a short print-mode process. Answers and changes are applied at the next Stage boundary instead   |
| Choosing between several agent tools and models per job | SnapFlow uses the user's Claude Code only (ADR-0008). Presets and model routing cover the choice that matters  |
| Several delivery modes and merging by the supervisor    | SnapFlow always delivers a draft PR or a branch with a patch, and never merges (spec 04)                       |
| A hierarchy of supervisors and remote machines          | One person on one computer; one orchestrator is enough                                                         |
| A separate research task that produces a report         | Analysis (spec 03) already plays this part                                                                     |
| A terminal-session watcher                              | The orchestrator receives process events directly and already runs as code, so there is nothing extra to watch |
| Unattended "away" mode                                  | Hands-off autonomy plus the tray and notifications cover it; anything risky still waits for the user           |

## IPC additions

`agent:run-now` (move a queued run to the front) and `agent:discard`. `source:notes-get`, `source:notes-update`. Same validation and `workspace_id` checks as spec 04.
