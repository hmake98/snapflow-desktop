<div align="center">

<img src="resources/icon.png" alt="SnapFlow logo" width="96" height="96">

# SnapFlow Desktop

**Capture a problem, annotate it, and send it to your tracker.**

A desktop app for screenshots and capture sessions, with team workspaces and sync to GitHub Issues and Zoho Projects.

[![CI](https://github.com/hmake98/snapflow-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/hmake98/snapflow-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Features](#features) · [Quick start](#quick-start) · [Usage](#capture-and-edit) · [Privacy](#privacy-and-data) · [Development](#development)

</div>

> [!NOTE]
> SnapFlow is under active development. Older builds listed on the Releases page are out of date and not recommended, so [run the app from source](#quick-start) against your own Supabase project.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Capture and edit](#capture-and-edit)
- [Sharing and trackers](#sharing-and-trackers)
- [Privacy and data](#privacy-and-data)
- [Development](#development)
- [Architecture](#architecture)
- [Troubleshooting](#troubleshooting)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## Features

| Area      | What it does                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| Capture   | Full screen, current screen, selected area, or a window. Captures are copied to the clipboard.              |
| Sessions  | A series of screenshots with a timeline of clicks, scrolls and action keys, controlled from a floating HUD. |
| Annotate  | Pen, arrows, boxes, circles and text, with colour, stroke width, fill and undo.                             |
| AI drafts | Optional bug report drafts from Groq, OpenAI, Google Gemini or Anthropic Claude, using your own API key.    |
| Organise  | Tags, search, type and tracker filters, sorting, and grid or list views.                                    |
| Trackers  | Create and update GitHub issues and Zoho Projects bugs from a snap.                                         |
| Teams     | Organisations (tenants), workspaces, owner, admin and member roles, and email invites.                      |
| Sync      | Snaps are saved locally and synced with your Supabase project.                                              |

A **snap** is one saved capture, either a screenshot or a session. See [CONTEXT.md](CONTEXT.md) for the project vocabulary.

## Requirements

| Requirement                                              | Notes                                                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Node.js                                                  | `^22.22.1`, `^24.0.0`, or `>=26.0.0`. [`.nvmrc`](.nvmrc) selects 24, as in CI.               |
| npm                                                      | Dependencies are locked in `package-lock.json`.                                              |
| [Supabase](https://supabase.com) project                 | Provides sign-in, database and file storage.                                                 |
| [Supabase CLI](https://supabase.com/docs/guides/cli)     | Applies migrations and creates the storage bucket.                                           |
| GitHub OAuth app                                         | For GitHub issue sync. Required for packaged builds.                                         |
| [gitleaks](https://github.com/gitleaks/gitleaks)         | For contributing: commits and pushes are refused without it. See [secrets](docs/secrets.md). |
| [Zoho API console](https://api-console.zoho.com/) client | Optional, for Zoho Projects.                                                                 |

On Linux, install the X11 development headers before `npm install`. On Debian or Ubuntu:

```bash
sudo apt-get update
sudo apt-get install -y libx11-dev libxtst-dev libxt-dev libxinerama-dev \
  libx11-xcb-dev libxrandr-dev libxrender-dev libxkbcommon-dev libxkbcommon-x11-dev
```

CI builds the app on macOS, Windows and Linux.

## Quick start

### 1. Install

```bash
git clone https://github.com/hmake98/snapflow-desktop.git
cd snapflow-desktop
npm ci
```

### 2. Set up Supabase

Create a project in the [Supabase dashboard](https://supabase.com/dashboard), then from the repository root:

```bash
supabase login
supabase link --project-ref <project-ref>
supabase db push --linked
supabase seed buckets --linked
```

`db push` applies the files in [`supabase/migrations`](supabase/migrations). `seed buckets` creates the storage bucket declared in [`supabase/config.toml`](supabase/config.toml). Newer Supabase CLI releases prefer `--remote` in place of `--linked`; check `supabase db push --help` for your version.

In the dashboard, add `snapflow://auth/callback` to the allowed redirect URLs under **Authentication → URL Configuration**. Email templates for the project are in [`supabase/templates`](supabase/templates/README.md).

### 3. Configure and run

```bash
cp .env.example .env
```

Put your values in `.env`, and delete or blank every line you are not using so that no placeholder remains. Then start the app:

```bash
npm run dev
```

### 4. First launch

1. On macOS, allow [the permissions](#permissions) when asked.
2. Create an account with email and password (confirming your email if the project requires it), or sign in with GitHub.
3. Create an organisation and a workspace, or accept an invite.
4. Optionally connect GitHub or Zoho Projects.

## Configuration

In development, the app reads `.env` from the project root at startup. Restart the app after editing the file. `.env` is ignored by Git; never commit it. Keep real values only there. [docs/secrets.md](docs/secrets.md) explains how, and how the secret check works.

| Variable                    | Needed for                   | Where to find it                           |
| --------------------------- | ---------------------------- | ------------------------------------------ |
| `SUPABASE_URL`              | Running the app              | Supabase project API settings              |
| `SUPABASE_ANON_KEY`         | Running the app              | Supabase project API settings              |
| `SUPABASE_SERVICE_ROLE_KEY` | Team invites (development)   | Supabase project API settings. Keep secret |
| `GITHUB_CLIENT_ID`          | GitHub sync; packaged builds | GitHub OAuth app                           |
| `GITHUB_CLIENT_SECRET`      | GitHub sync; packaged builds | GitHub OAuth app                           |
| `ZOHO_CLIENT_ID`            | Zoho Projects (optional)     | Zoho API console                           |
| `ZOHO_CLIENT_SECRET`        | Zoho Projects (optional)     | Zoho API console                           |

Without both Zoho values, Zoho features are shown as unavailable. `SUPABASE_SERVICE_ROLE_KEY` is for development only: it is never packaged, and installed builds ignore it. Without it, team invites are sent as an email sign-in link.

### OAuth apps

There are two separate GitHub setups:

| Purpose             | Where to configure                                 | Callback URL                                         |
| ------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| Sign in with GitHub | Supabase dashboard, **Authentication → Providers** | `https://<project-ref>.supabase.co/auth/v1/callback` |
| GitHub issue sync   | GitHub OAuth app, values in `.env`                 | `http://localhost:3000/auth/github/callback`         |
| Zoho Projects sync  | Zoho API console client, values in `.env`          | `http://localhost:3000/auth/zoho/callback`           |

Tracker connections receive their callback on port **3000**, so it must be free while you connect.

### AI providers

Add an API key under **Settings → AI** and choose the active provider. These keys are entered in the app, not in `.env`.

## Capture and edit

### Shortcuts

Capture from the tray icon menu or with these keys. They are the same on every platform; on macOS, `Ctrl` is the **Control** key.

| Action                         | Shortcut       | Active               |
| ------------------------------ | -------------- | -------------------- |
| Capture full screen            | `Ctrl+Shift+1` | When signed in       |
| Capture current screen         | `Ctrl+Shift+2` | When signed in       |
| Capture area                   | `Ctrl+Shift+3` | When signed in       |
| Capture window                 | Tray menu      | When signed in       |
| Start or stop a session        | `F9`           | When signed in       |
| Take a screenshot in a session | `Ctrl+Shift+S` | While a session runs |

Closing the main window leaves SnapFlow running in the tray. Use **Quit** in the tray menu to exit. A default screen for _Capture current screen_ can be chosen in **Settings → General**; otherwise the screen under the pointer is used.

### Annotate a screenshot

A capture opens in the editor. Choose a tool, mark up the image, enter a title and an optional description, then **Save**.

| Editor action    | Key                     |
| ---------------- | ----------------------- |
| Undo             | `Cmd+Z` / `Ctrl+Z`      |
| Delete selection | `Delete` or `Backspace` |
| Return to Select | `Esc`                   |

With an AI key configured, write at least 20 characters of notes and choose **Improve with AI** to turn them into a structured report.

### Record a session

1. Press `F9`.
2. Reproduce the problem. Take screenshots with `Ctrl+Shift+S` or the HUD's **Snap** button.
3. Press `F9` again or choose **Stop**.
4. Review the screenshots and timeline, edit the title and description, and save. **Generate with AI** drafts the report for you.

A session that ends with no screenshots skips the review step.

### Permissions

| Platform | Permission                      | Why                                                                               |
| -------- | ------------------------------- | --------------------------------------------------------------------------------- |
| macOS    | Screen & System Audio Recording | Required for captures. Quit and reopen SnapFlow after granting it.                |
| macOS    | Accessibility                   | Records clicks, scrolls and action keys in sessions. Screenshots work without it. |

In development, macOS may list the permission under Electron or your terminal instead of SnapFlow.

## Sharing and trackers

Connect a tracker under **Settings → Connectors**, then add a repository or project to the workspace. Open a snap to send it.

| Behaviour               | GitHub Issues                        | Zoho Projects                              |
| ----------------------- | ------------------------------------ | ------------------------------------------ |
| Send a snap             | Creates an issue; tags become labels | Creates a bug                              |
| Send it again           | Updates the existing issue           | Updates the existing bug                   |
| Screenshots             | Linked or added to the repository    | Shown in the description from cloud copies |
| Remove from the tracker | Closes the issue                     | Permanently deletes the bug                |

- Deleting a snap removes it from SnapFlow. Removing its tracker record is a separate confirmation.
- Screenshots that a tracker record loads from SnapFlow cloud storage stop displaying once the snap is deleted.
- Title and description edits are sent to connected trackers; a field that may have been edited on the tracker is left unchanged.
- You can copy a snap's report to the clipboard and paste it elsewhere.

Invite teammates under **Settings → Account**. Packaged builds send the invite as an email sign-in link; in development, a set `SUPABASE_SERVICE_ROLE_KEY` sends a Supabase invite email instead. Teammates accept after signing in with the invited email address.

## Privacy and data

| Data                     | Where it goes                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Screenshots and metadata | The `SnapFlow` folder in your home directory                                                                   |
| Cloud copies             | Snaps are copied to the database and storage of the configured Supabase project                                |
| Session activity         | Click positions and buttons, scrolls, `Enter`, `Escape`, `Tab`, arrow and `F1`–`F12` keys                      |
| Window details           | Application name and window title noted with session screenshots                                               |
| Typed text               | Not recorded                                                                                                   |
| AI requests              | Sent to your chosen provider only when you choose an AI action, with screenshots and related notes or activity |
| AI keys                  | Stored encrypted in the app's settings on your computer                                                        |
| Tracker content          | GitHub or Zoho, when you send or update a snap                                                                 |

Screenshots capture whatever is visible, so check what is on screen before capturing and sharing. Cloud screenshot links open without signing in, so avoid syncing anything sensitive.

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

[CI](.github/workflows/ci.yml) runs lint, format, type and test checks, then builds on all three platforms, for pushes and pull requests to `main` and `develop`. The [Secret Scan](.github/workflows/secret-scan.yml) workflow runs on every push and pull request. These automated checks do not exercise screen capture, tracker connections or cloud sync end to end against live services.

### Packaging

```bash
npm run build:pack
```

Packaging needs `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. The service role key is never packaged, and packaged apps ignore it. The script writes them from `.env` to `resources/app-bootstrap.json`, which is bundled with the app. An existing `app-bootstrap.json` is used as it is, so delete it after changing `.env`. Do not share packaged builds with others.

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
    UI[Renderer: Next.js and React] <-->|IPC via preload| Main[Main process: capture, tray, sync]
  end
  Main --> Disk[(Local files)]
  Main --> SB[(Supabase: auth, database, storage)]
  Main --> GH[GitHub Issues]
  Main --> ZO[Zoho Projects]
  Main -.optional.-> AI[AI provider]
```

Built with Electron, Nextron, Next.js, React, TypeScript, Tailwind CSS, Zustand, Konva, Radix UI and Supabase. Versions are listed in [`package.json`](package.json).

```text
main/        Main process: entry, IPC handlers, services, utilities
renderer/    Next.js pages, components, hooks, store
supabase/    Migrations, email templates, local config
resources/   Icons and entitlements
tests/       Unit tests
docs/        Decision records and contributor notes
```

## Troubleshooting

| Problem                                   | Try                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Supabase is reported as not configured    | Check that `.env` is in the project root with both required values, then restart               |
| Blank or failing captures on macOS        | Allow screen recording, then quit and reopen the app                                           |
| No clicks or keys in a session            | Allow Accessibility on macOS                                                                   |
| A shortcut does nothing                   | Sign in, close any app using the same keys, or use the tray menu                               |
| GitHub sign-in does not return to the app | Check the provider setup and the `snapflow://auth/callback` redirect URL                       |
| Tracker connection does not complete      | Check the callback URL and free port 3000                                                      |
| Cloud sync fails                          | Run `supabase db push --linked` and `supabase seed buckets --linked`                           |
| Native module errors after installing     | On Linux, install the headers listed in [Requirements](#requirements), then run `npm ci` again |

Log files when running from source:

| Platform | Path                                                     |
| -------- | -------------------------------------------------------- |
| macOS    | `~/Library/Logs/snapflow-desktop/main.log`               |
| Windows  | `%APPDATA%\snapflow-desktop (development)\logs\main.log` |
| Linux    | `~/.config/snapflow-desktop (development)/logs/main.log` |

Remove personal data before sharing a log.

## Documentation

| Document                                        | Contents                           |
| ----------------------------------------------- | ---------------------------------- |
| [CONTEXT.md](CONTEXT.md)                        | Domain vocabulary                  |
| [Secrets](docs/secrets.md)                      | Local secrets and the secret check |
| [Decision records](docs/adr)                    | Why things are built as they are   |
| [Services](main/docs/services.md)               | Main process services              |
| [IPC map](main/docs/ipc-map.md)                 | Channels between the processes     |
| [Pages](renderer/docs/pages.md)                 | Renderer pages                     |
| [Database notes](supabase/CLAUDE.md)            | Tables and migrations              |
| [Email templates](supabase/templates/README.md) | Supabase email setup               |
| [Changelog](CHANGELOG.md)                       | Early version history              |

## Contributing

1. Open an [issue](https://github.com/hmake98/snapflow-desktop/issues) describing the change.
2. Branch from `main`.
3. Run the [checks](#scripts).
4. Open a pull request with a [Conventional Commits](https://www.conventionalcommits.org) title.

## License

[MIT](LICENSE)
