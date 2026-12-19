# 05: Assistant, notifications and settings

## Assistant

One chat per Workspace. It is how the user asks for work and hears about it; runs continue while they talk about other things.

- It is a resumable `claude` session with **no file-writing or shell tools**. Its only actions come from a local MCP server that SnapFlow provides: `list_snaps`, `get_snap`, `start_run`, `list_runs`, `get_run`, `answer_run`, `cancel_run`, `ask_codebase`.
- `ask_codebase` starts a read-only process and returns a short answer, so large file reads never fill the chat.
- It cannot approve a plan or a delivery. Approval is a button the user presses, so captured content cannot talk the Assistant into approving.
- It receives run summaries, not logs.

### Reply shape

```ts
interface AssistantReply {
  headline: string; // one line
  points: string[]; // 0 to 3, one line each
  next?: {
    label: string;
    action: "approve" | "answer" | "open-run" | "open-pr" | "retry";
  };
  detail?: string; // collapsed until opened
}
```

Example:

> **Checkout button fix is ready for review.**
>
> - Cause: total not recalculated after a coupon
> - 2 files changed, tests pass
>
> **Next:** Open draft PR

Failures say what failed, what was kept, and the next action. Never report success without gate results.

The user can message while runs work. "Stop", "why?" and new tasks are handled at once.

## Screens

- **Assistant** panel on Home.
- **Runs** list: state, stage, source, model, elapsed time, cancel.
- **Run detail:** plan, tasks, diff, gate output, review findings.
- **Tray:** number of runs working and waiting.
- **Notifications:** plan ready, question, PR ready, failed, paused. Off per type.

Closing the window leaves runs working in the tray. Quitting asks first, then stops processes and keeps state for resume.

## First run

The user can analyse a Snap before adding any code or changing any setting. See [07-usability.md](07-usability.md). Sign-in happens in Anthropic's own flow.

## Settings: Claude section

Only **enabled**, **preset** and **autonomy** show by default; the rest sit under **Advanced**.

| Setting                                           | Default                 |
| ------------------------------------------------- | ----------------------- |
| Agents enabled (per Workspace)                    | off                     |
| Claude binary path, with status and version check | auto                    |
| Autonomy                                          | Balanced                |
| Preset (spec 07)                                  | Balanced                |
| Start SnapFlow at login                           | off                     |
| Model routing table                               | spec 04                 |
| Parallel processes                                | 2                       |
| Per-run time and turn limits                      | 30 min; per stage turns |
| Start a run automatically when a Snap is saved    | off                     |
| Capture tiers 1, 2, 3                             | on, off, off            |
| Code index (codebase-memory)                      | off until installed     |
| Run log retention                                 | 30 days                 |
| Notifications                                     | on                      |

Store these with `electron-store` through a service, like `services/settings.ts`. Validate in the main process.
