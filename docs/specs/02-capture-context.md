# 02: Capture context

## What exists today

| Recorded                               | Source                             | Limit                                 |
| -------------------------------------- | ---------------------------------- | ------------------------------------- |
| Clicks, scrolls, action keys (Session) | `debug-collector/event-tracker.ts` | Screen coordinates only               |
| App name, window title                 | `session-manager.ts`               | Best guess: first non-SnapFlow window |
| URL                                    | parsed from the window title       | Rarely present                        |
| OS, screen size, app version           | Session start                      |                                       |

Console logs, network requests and the DOM are **not** recorded. Annotations are flattened into the image, so their positions and text are lost.

## Goal

Give analysis enough to locate a root cause: what the user did, what they saw, what the software reported, and which version of the code was running.

## Context file

Each Snap gets `context.json` beside its images, with a `schemaVersion`. Old Snaps without one stay valid.

```ts
interface CaptureContext {
  schemaVersion: 1;
  capturedAt: string;
  environment: {
    os: string;
    displays: { width: number; height: number; scale: number }[];
    locale: string;
    appVersion: string;
  };
  window?: { app: string; title: string; url?: string; bounds?: Rect };
  annotations: {
    kind: "arrow" | "box" | "text" | "other";
    bounds: Rect;
    text?: string;
  }[];
  steps: {
    at: number;
    action: "click" | "key" | "scroll" | "navigate";
    target?: { role?: string; label?: string };
    screenshot?: string;
  }[];
  console: {
    at: number;
    level: "error" | "warn" | "log";
    message: string;
    stack?: string;
  }[];
  network: {
    at: number;
    method: string;
    url: string;
    status?: number;
    durationMs?: number;
  }[];
  logs: { file: string; lines: string[] }[];
  code: { sourceId: string; branch: string; commit: string; dirty: boolean }[];
  note?: string; // what the user expected
  redactions: number;
}
```

Empty lists mean "not captured", and analysis must say so instead of assuming "no errors".

## Tiers

| Tier  | Adds                                                                                                                                                                                               | Needs                                                                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **1** | Context for single screenshots too; annotations kept as data; real front window and its bounds; display scale; git branch and commit of each Code Source; optional one-line "what did you expect?" | Nothing new                                                                              |
| **2** | Browser URL; role and label of the clicked element; tail of configured log files for the capture window                                                                                            | Accessibility permission (macOS); per-platform helper                                    |
| **3** | Console errors, failed requests, navigation                                                                                                                                                        | A browser extension that sends to SnapFlow over a local, paired, token-protected channel |

Tier 3 gives the largest gain for web bugs. It is a separate deliverable with its own review.

## Rules

- **Typed text is never recorded** (existing rule, `recorded-activity.ts`).
- Network capture stores method, URL without query values, status and timing. No headers, cookies or bodies.
- **Redaction runs before anything is written**: tokens, keys, authorization values, emails and card-like numbers in text fields and log lines. Count them in `redactions`.
- Redaction of pixels is **manual**: a blur tool that permanently replaces pixels. Show a preview of everything that will be sent, the first time and on demand.
- Log files must be inside the Code Source; follow symlinks and reject escapes. At most 200 lines per file.
- Each tier has its own on/off setting. Capture must work if every collector fails; a collector gets 500 ms and is then skipped.

## Frame selection

Today a new frame is dropped when the first 2048 bytes of the PNG match the last one. That can miss changes lower on the screen. Replace it with a perceptual hash of a downscaled image, and keep every frame the user took by hand.
