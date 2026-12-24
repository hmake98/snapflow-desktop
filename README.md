<div align="center">

<img src="resources/icon.png" alt="SnapFlow logo" width="96" height="96">

# SnapFlow Desktop

**Screenshot a bug, mark it up, file the issue.**

A free, open-source screenshot and bug-reporting app for developers and testers. Send a capture to GitHub Issues or Zoho Projects from your desktop. Local-first: your captures stay on your computer until you send them or ask for an analysis. Built for macOS, Windows and Linux.

[![CI](https://github.com/hmake98/snapflow-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/hmake98/snapflow-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)

[Screenshots](#screenshots) · [Install and run](#install-and-run) · [Status](#status) · [Usage](#capture-and-edit) · [Privacy](#privacy-and-data) · [Development](#development)

<img src="docs/images/home.png" alt="SnapFlow home: a grid of saved snaps with search, tags and tracker filters" width="860">

</div>

> [!IMPORTANT]
> There is no current installer yet. [Run SnapFlow from source](#install-and-run); it takes a clone and two commands once Node.js is set up.

## What it does

1. **Capture.** Take a screenshot with a shortcut, or record a session: a series of screenshots with a timeline of clicks and scrolls.
2. **Explain.** Mark up the image and add a title. If you use Claude Code, it can write a short bug summary for you.
3. **Send.** Create or update a GitHub issue or Zoho Projects bug from the snap.

## Features

| Area       | What it does                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| Capture    | Full screen, current screen, selected area, or a window. Captures are copied to the clipboard.              |
| Sessions   | A series of screenshots with a timeline of clicks, scrolls and action keys, controlled from a floating HUD. |
| Annotate   | Pen, arrows, boxes, circles and text, with colour, stroke width, fill and undo.                             |
| Organise   | Tags, search, type and tracker filters, sorting, and grid or list views.                                    |
| Trackers   | Create and update GitHub issues and Zoho Projects bugs from a snap.                                         |
| Analysis   | A short, plain-language bug summary of a snap, written by your own Claude Code. Optional.                   |
| Workspaces | An organisation (tenant) with one or more workspaces, kept on your computer.                                |
| Storage    | Everything stays on your computer. There is no cloud copy and no second-computer sync.                      |

A **snap** is one saved capture, either a screenshot or a session. See [CONTEXT.md](CONTEXT.md) for the project vocabulary.

## Screenshots

**Connect a tracker.** Add a GitHub repository or Zoho Projects project to a workspace.

<img src="docs/images/connectors.png" alt="Settings, Connectors: a connected GitHub repository and a Zoho Projects connection that is not set up yet" width="860">

**Explain a bug.** A snap beside the report written by your own Claude Code ([details](#explain-a-bug-with-claude-code)).

<img src="docs/images/snap-analysis.png" alt="A snap open beside its analysis: summary, observed and expected behaviour, steps to reproduce and a likely cause" width="860">

The screenshots use made-up snaps and a made-up shop, not real captures or accounts.

## Install and run

### Requirements

| Requirement                                              | Notes                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Node.js                                                  | `^22.22.2`, `^24.15.0`, or `>=26.0.0`. [`.nvmrc`](.nvmrc) selects 24, as in CI. |
| npm                                                      | Dependencies are locked in `package-lock.json`.                                 |
| GitHub OAuth app with device flow                        | Optional, for "Sign in with GitHub". Without it, paste a GitHub token instead.  |
| [gitleaks](https://github.com/gitleaks/gitleaks)         | For contributing and packaging. See [secrets](docs/secrets.md).                 |
| [Zoho API console](https://api-console.zoho.com/) client | Optional, for Zoho Projects. Each user registers their own.                     |

On Linux, install the X11 development headers before `npm ci`. On Debian or Ubuntu:

```bash
sudo apt-get update
sudo apt-get install -y libx11-dev libxtst-dev libxt-dev libxinerama-dev \
  libx11-xcb-dev libxrandr-dev libxrender-dev libxkbcommon-dev libxkbcommon-x11-dev
```

CI builds the app on macOS, Windows and Linux.

### 1. Clone and install

```bash
git clone https://github.com/hmake98/snapflow-desktop.git
cd snapflow-desktop
npm ci
```

### 2. Run

```bash
npm run dev
```

No configuration is needed to start. To offer accounts or "Sign in with GitHub", see [Configuration](#configuration).

### 3. First launch

1. On macOS, allow [the permissions](#permissions) when asked.
2. Create an organisation and a workspace. In a build with accounts set up, sign in first. A local profile is made for you, named after your computer's user account, and you can change it in **Settings → Account**.
3. Optionally connect GitHub or Zoho Projects.

Snaps left on the computer by an earlier version that used sign-in are adopted into local workspaces on first launch, and the app opens at Home. Connectors from that version are not carried over; connect them again. AI provider keys saved by earlier versions are deleted on first start.

## Status

SnapFlow is under active development.

- **Downloads:** none that are current. The builds on the Releases page (up to v1.1.0) are out of date and not recommended.
- **Signing:** the build workflow does not sign or notarise installers, so expect a system warning from one you package.
- **Platforms:** CI builds on macOS, Windows and Linux. Automated checks do not exercise screen capture or tracker connections against live services.
- **Zoho Projects:** screenshot attachments have not been tested against a live portal.
- **Teams:** no teammates, invites, shared workspaces or cloud sync yet.

## Configuration

In development, the app reads a few optional values from `.env` in the project root at startup (copy [`.env.example`](.env.example)). Restart the app after editing the file. `.env` is ignored by Git; never commit it. [docs/secrets.md](docs/secrets.md) explains how the secret check works.

| Variable              | Needed for                                                 | Where to find it                                                                   |
| --------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GITHUB_CLIENT_ID`    | "Sign in with GitHub" for the connector (optional, public) | A GitHub OAuth app with **Enable Device Flow** ticked                              |
| `APPWRITE_ENDPOINT`   | User accounts (optional, public)                           | Appwrite Console, project settings, for example `https://fra.cloud.appwrite.io/v1` |
| `APPWRITE_PROJECT_ID` | User accounts (optional, public)                           | Appwrite Console, project settings                                                 |
| `SNAPFLOW_AGENTS`     | Set to `0` to switch off Claude Code analysis              | Not needed otherwise; analysis is on by default                                    |

Set both `APPWRITE_*` values to show a sign-in screen (email and password with a verification email, or GitHub) before onboarding. Without them there is no sign-in and the app uses the local profile. [docs/appwrite-setup.md](docs/appwrite-setup.md) explains how to create the Appwrite project.

No OAuth client secret or API key is used or shipped. `npm run build:pack` embeds `GITHUB_CLIENT_ID`, `APPWRITE_ENDPOINT` and `APPWRITE_PROJECT_ID` from its environment; a build made without `GITHUB_CLIENT_ID` connects GitHub with a pasted token only. A packaged app reads nothing from `.env`.

The [Build and Release](.github/workflows/release.yml) workflow, started by hand, takes them from the `SNAPFLOW_GITHUB_CLIENT_ID`, `SNAPFLOW_APPWRITE_ENDPOINT` and `SNAPFLOW_APPWRITE_PROJECT_ID` repository variables.

### Trackers

| Tracker       | How to connect                                                                                                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub        | **Sign in with GitHub** (enter the code shown on GitHub's page), or **Use a token** with a personal access token that can write the repository's issues and contents                         |
| Zoho Projects | Create a server-based client in the Zoho API console with redirect URI `http://localhost:3000/auth/zoho/callback`, enter its client ID and secret in **Settings → Connectors**, then sign in |

Tokens and the Zoho app details are stored encrypted on your computer with the system's secure storage (Keychain, Windows DPAPI or a Linux keyring). Without it, SnapFlow does not save sign-ins. When you sign out of your account, or your session is ended by the server or has expired, they are kept but locked until the same account signs in again. Signing in with a different account deletes them. Zoho sign-in receives its callback on port **3000**, so it must be free while you connect.

## Capture and edit

### Shortcuts

Capture from the tray icon menu or with these keys. They are the same on every platform; on macOS, `Ctrl` is the **Control** key.

| Action                         | Shortcut       | Active               |
| ------------------------------ | -------------- | -------------------- |
| Capture full screen            | `Ctrl+Shift+1` | After onboarding     |
| Capture current screen         | `Ctrl+Shift+2` | After onboarding     |
| Capture area                   | `Ctrl+Shift+3` | After onboarding     |
| Capture window                 | Tray menu      | After onboarding     |
| Start or stop a session        | `F9`           | After onboarding     |
| Take a screenshot in a session | `Ctrl+Shift+S` | While a session runs |

Closing the main window leaves SnapFlow running in the tray. Use **Quit** in the tray menu to exit. A default screen for _Capture current screen_ can be chosen in **Settings → General**; otherwise the screen under the pointer is used.

### Annotate a screenshot

A capture opens in the editor. Choose a tool, mark up the image, enter a title and an optional description, then **Save**.

| Editor action    | Key                     |
| ---------------- | ----------------------- |
| Undo             | `Cmd+Z` / `Ctrl+Z`      |
| Delete selection | `Delete` or `Backspace` |
| Return to Select | `Esc`                   |

### Record a session

1. Press `F9`.
2. Reproduce the problem. Take screenshots with `Ctrl+Shift+S` or the HUD's **Snap** button.
3. Press `F9` again or choose **Stop**.
4. Review the screenshots and timeline, edit the title, severity and description, and save.

A session that ends with no screenshots skips the review step. A stopped session that was not saved is kept, even after the app restarts, and Home offers to **Review** or **Discard** it.

### Permissions

| Platform | Permission                      | Why                                                                               |
| -------- | ------------------------------- | --------------------------------------------------------------------------------- |
| macOS    | Screen & System Audio Recording | Required for captures. Quit and reopen SnapFlow after granting it.                |
| macOS    | Accessibility                   | Records clicks, scrolls and action keys in sessions. Screenshots work without it. |

In development, macOS may list the permission under Electron or your terminal instead of SnapFlow.

## Sharing and trackers

Connect a tracker under **Settings → Connectors**, then add a repository or project to the workspace. Open a snap to send it.

| Behaviour               | GitHub Issues                        | Zoho Projects                    |
| ----------------------- | ------------------------------------ | -------------------------------- |
| Send a snap             | Creates an issue; tags become labels | Creates a bug                    |
| Send it again           | Updates the existing issue           | Updates the existing bug         |
| Screenshots             | Committed to the repository, linked  | Attached to the new bug as files |
| Remove from the tracker | Closes the issue                     | Permanently deletes the bug      |

- Deleting a snap removes it from SnapFlow. Removing its tracker record is a separate confirmation.
- Zoho attachments have not been tested against a live Zoho portal yet. If an attachment fails, the bug is still created and the sync message says the screenshot was not attached.
- Title and description edits are sent to connected trackers; a field that may have been edited on the tracker is left unchanged.
- A send made while offline waits in a queue and runs when you reconnect. The queue is kept when the app restarts, and a send that fails is listed on Home with **Retry** and **Dismiss**.
- You can copy a snap's report to the clipboard and paste it elsewhere.

There are no teammates, invites or shared workspaces yet: they return with a team backend ([ADR-0007](docs/adr/0007-no-server-now-pocketbase-later.md)).

## Explain a bug with Claude Code

Open a snap and press **Analyse**. SnapFlow asks the `claude` command-line tool already installed on your computer to read the snap's images and details, then shows a short report written for developers and testers: a one-line summary, what happened, what should have happened, steps to reproduce and the most likely cause. **Copy text** puts it on the clipboard, ready for a ticket.

- **Needs** [Claude Code](https://code.claude.com) installed and signed in on this computer. SnapFlow stores no Claude credentials, and usage counts against your own plan.
- **Nothing is sent** until you press **Analyse**. Your snap's title and description are never changed by it.
- **Read-only.** The analysis only reads a temporary copy of the snap's images and details. It does not run code or change files.
- **Switch it off** by starting SnapFlow with `SNAPFLOW_AGENTS=0`.

> [!NOTE]
> Anthropic's terms do not yet clearly allow a distributed app to use a person's Claude subscription this way ([ADR-0008](docs/adr/0008-local-claude-code-agents.md)). Until that is settled in writing, do not publish a release with analysis switched on.

## Privacy and data

| Data                     | Where it goes                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Screenshots and metadata | The `SnapFlow` folder in your home directory                                                                            |
| Profile and workspaces   | The app's data folder on your computer                                                                                  |
| Account, when signed in  | Your name, email and password go to the Appwrite project of the build; the session is stored encrypted on your computer |
| Tracker tokens           | Stored encrypted in the app's data folder on your computer                                                              |
| Session activity         | Click positions and buttons, scrolls, `Enter`, `Escape`, `Tab`, arrow and `F1`–`F12` keys                               |
| Window details           | Application name and window title noted with session screenshots                                                        |
| Typed text               | Not recorded                                                                                                            |
| Tracker content          | GitHub or Zoho, when you send or update a snap                                                                          |
| Analysis                 | A Snap's images, text and capture details go to Claude through your own Claude Code, only when you press **Analyse**    |

Screenshots capture whatever is visible, so check what is on screen before capturing and sharing. Nothing is backed up for you: keep a backup of the `SnapFlow` folder and the app's data folder (for example Time Machine). Screenshots sent to GitHub stay in the repository's history.

## Development

### Scripts

| Command                                         | Description                                  |
| ----------------------------------------------- | -------------------------------------------- |
| `npm run dev`                                   | Run the app with reload                      |
| `npm test`                                      | Unit tests (Vitest)                          |
| `npm run type-check`                            | TypeScript check                             |
| `npm run lint` / `npm run lint:fix`             | ESLint                                       |
| `npm run format` / `npm run format:check`       | Prettier                                     |
| `npm run build`                                 | Production build without installers          |
| `npm run build:pack`                            | Production build with installers, in `dist/` |
| `npm run version:patch` (also `minor`, `major`) | Change the version in the package files      |

Before opening a pull request:

```bash
npm run format
npm run lint
npm run type-check
npm test
npm run build
```

[CI](.github/workflows/ci.yml) runs lint, format, type and test checks, then builds and packages the app, without installers, on all three platforms, for pushes and pull requests to `main` and `develop`. The [Secret Scan](.github/workflows/secret-scan.yml) workflow runs on every push and pull request. These automated checks do not exercise screen capture or tracker connections end to end against live services.

### Packaging

```bash
npm run build:pack
```

Packaging needs no secrets, but it needs [gitleaks](docs/secrets.md#set-up-the-check): the build stops if the packaged app holds a possible secret. Releases are switched off for now.

[`electron-builder.yml`](electron-builder.yml) defines these targets:

| Platform      | Targets                  |
| ------------- | ------------------------ |
| macOS (arm64) | `dmg`, `zip`             |
| Windows (x64) | NSIS installer, portable |
| Linux (x64)   | AppImage, `deb`, `rpm`   |

## Architecture

```mermaid
flowchart LR
  subgraph App[Electron app]
    UI[Renderer: Next.js and React] <-->|IPC via preload| Main[Main process: capture, tray, trackers]
  end
  Main --> Disk[(Local files)]
  Main --> Keys[(Tokens encrypted with the OS keychain)]
  Main -. optional sign-in .-> AW[Appwrite accounts]
  Main --> GH[GitHub Issues]
  Main --> ZO[Zoho Projects]
```

Built with Electron, Nextron, Next.js, React, TypeScript, Tailwind CSS, Zustand, Konva and Radix UI. Versions are listed in [`package.json`](package.json).

```text
main/        Main process: entry, IPC handlers, services, utilities
renderer/    Next.js pages, components, hooks, store
resources/   Icons and entitlements
tests/       Unit tests
docs/        Decision records and contributor notes
```

## Troubleshooting

| Problem                                | Try                                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Blank or failing captures on macOS     | Allow screen recording, then quit and reopen the app                                           |
| No clicks or keys in a session         | Allow Accessibility on macOS                                                                   |
| A shortcut does nothing                | Finish onboarding, close any app using the same keys, or use the tray menu                     |
| "Sign in with GitHub" is missing       | Set `GITHUB_CLIENT_ID` in `.env`, or use **Use a token**                                       |
| An account link does not open SnapFlow | Open it on the same computer with SnapFlow running, and free port 3000                         |
| Zoho connection does not complete      | Check the Zoho client's redirect URI and free port 3000                                        |
| Native module errors after installing  | On Linux, install the headers listed in [Requirements](#requirements), then run `npm ci` again |

Log files when running from source:

| Platform | Path                                                     |
| -------- | -------------------------------------------------------- |
| macOS    | `~/Library/Logs/snapflow-desktop/main.log`               |
| Windows  | `%APPDATA%\snapflow-desktop (development)\logs\main.log` |
| Linux    | `~/.config/snapflow-desktop (development)/logs/main.log` |

Remove personal data before sharing a log.

## Documentation

| Document                                 | Contents                               |
| ---------------------------------------- | -------------------------------------- |
| [CONTEXT.md](CONTEXT.md)                 | Domain vocabulary                      |
| [Secrets](docs/secrets.md)               | Local secrets and the secret check     |
| [Appwrite setup](docs/appwrite-setup.md) | Creating the project for user accounts |
| [Decision records](docs/adr)             | Why things are built as they are       |
| [Services](main/docs/services.md)        | Main process services                  |
| [IPC map](main/docs/ipc-map.md)          | Channels between the processes         |
| [Pages](renderer/docs/pages.md)          | Renderer pages                         |
| [Changelog](CHANGELOG.md)                | Early version history                  |

## Contributing

1. Open an [issue](https://github.com/hmake98/snapflow-desktop/issues) describing the change.
2. Branch from `main`.
3. Run the [checks](#scripts).
4. Open a pull request with a [Conventional Commits](https://www.conventionalcommits.org) title.

## License

[MIT](LICENSE)
