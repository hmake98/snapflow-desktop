# 07: Usability

Goal: capture a bug, press one button, and be asked only what SnapFlow cannot find out itself. Where this spec and an earlier one differ, this one wins.

## Start without setup

- **Analyse is on every Snap from the start.** No Code Source, index or settings needed.
- The first press shows one dialog: what will be sent to Claude, a preview, and **Turn on and analyse**. Claude Code checks happen here, each failure with its own fix button (**Install**, **Sign in**, **Check again**).
- Code Sources are asked for when they would help: after an analysis, "Add the code to find the cause."
- The code index is offered later, after the first run that would have benefited.

## Find the code automatically

- For a Snap of `localhost:<port>`, find the process listening on that port and its folder, and suggest it: "Add `~/work/shop-web`?" One click adds it.
- Drag a folder onto the window to add it.
- Match later Snaps to a source by port, URL pattern or repository name, and remember corrections.
- A suggestion is never added without the click. Port lookup is per platform; where unavailable, show the folder picker.

## One-step actions

- After a capture, a small bar offers **Analyse** and **Fix this**, beside the existing save and annotate actions.
- A global shortcut does capture, then analyse.
- **Fix this** runs analysis itself if needed. The user never has to run steps in order.
- One optional field, "What should happen instead?", answerable by typing or skipping.
- **Copy as prompt** puts the analysis, context and file paths on the clipboard for the user's own Claude Code. It works with agents turned off.

## Show progress in plain words

Five steps: **Understanding → Planning → Fixing → Checking → Ready**. Each shows one current line ("Running tests in shop-web"). Stage names, models and logs are under **Details**.

The plan approval screen shows, in order: the cause in two sentences, what will change, what will not, and **Approve**, **Change** (free text), **Cancel**. File lists are collapsed.

## One place for decisions

- A **Needs you** list holds approvals, questions, failures and finished work, newest first, with a count on the tray icon.
- Questions have answer buttons with a suggested choice, plus free text.
- A run that must wait releases its process; other runs continue.
- Notifications are grouped, and clicking one opens that exact decision.
- Approve, answer and cancel work from the keyboard.

## Presets instead of tables

| Preset                 | Models                              | Parallel | Use       |
| ---------------------- | ----------------------------------- | -------- | --------- |
| Saver                  | one tier lower than spec 04         | 1        | Pro plan  |
| **Balanced** (default) | spec 04                             | 2        |           |
| Thorough               | one tier higher for plan and review | 2        | hard bugs |

Main settings are: on or off, preset, autonomy. Binary path, routing table, limits and retention are under **Advanced**. The preset can be changed per run.

Before a run, show its size and a plain usage hint ("small: light on your limit"). Do not show invented prices or times. After enough runs, show typical duration from the user's own history.

## When the result is wrong

- **Still broken:** attach a new capture to the finished run. It continues with the earlier findings and compares before with after.
- **Change this:** free text on the result, applied to the same branch.
- **Address review comments:** a button on a PR with comments. Never automatic.
- **Take over:** open the worktree in the editor, or continue the session in a terminal (`claude --resume <id>`). SnapFlow stops writing to that run.
- **Discard:** removes worktree and branch after confirmation. An open PR is closed only if the user ticks it.
- **Stop all** is always in the tray.

## Errors

Every failure states what happened, what was kept, and one button that moves forward. Never show only a raw CLI message.

| Case                        | Button                                    |
| --------------------------- | ----------------------------------------- |
| Signed out                  | Sign in                                   |
| Usage limit                 | Resumes automatically; **Cancel**         |
| Setup or test command fails | Edit command and retry                    |
| No test framework           | Continue without tests (marked in the PR) |
| Cannot find the cause       | Answer questions, or capture again        |

## Small things that save time

- Warn when a new Snap looks like one that already has a run, and offer to add it there.
- Select several Snaps and fix them as one run or as separate runs.
- Optional **Start SnapFlow at login**, so queued work continues.
- Remember the last source, preset and autonomy per Workspace.

## Accessibility

All actions reachable by keyboard; status never shown by colour alone; progress announced to screen readers; reduced motion respected.

## Targets (to test, not yet measured)

| Target                                            | Value |
| ------------------------------------------------- | ----- |
| Clicks from a new Snap to an analysis, first time | 2     |
| Clicks from a Snap to a running fix, after setup  | 1     |
| Required typing on the default path               | none  |
| Decisions asked for a small, confident fix        | none  |
| Decisions asked for a larger fix                  | 1     |
