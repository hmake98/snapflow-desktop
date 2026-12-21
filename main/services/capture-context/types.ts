export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AnnotationKind = "arrow" | "box" | "text" | "other";

export interface ContextAnnotation {
  kind: AnnotationKind;
  /** In pixels of the saved image. */
  bounds: Rect;
  text?: string;
}

export interface ContextWindow {
  app: string;
  title: string;
  url?: string;
  /** In screen points, as the operating system reports the window. */
  bounds?: Rect;
}

export interface ContextEnvironment {
  os: string;
  displays: { width: number; height: number; scale: number }[];
  locale: string;
  appVersion: string;
}

export interface ContextStep {
  /** Milliseconds since the capture started. */
  at: number;
  action: "click" | "key" | "scroll" | "navigate";
  target?: { role?: string; label?: string };
  /** Absolute path of the frame taken with this step. */
  screenshot?: string;
}

/**
 * What a Snap recorded about the moment it was taken, saved as `context.json`
 * beside the Snap's `meta.json` (docs/specs/02-capture-context.md). Empty lists
 * mean "not captured", never "nothing happened".
 */
export interface CaptureContext {
  schemaVersion: 1;
  capturedAt: string;
  environment: ContextEnvironment;
  window?: ContextWindow;
  annotations: ContextAnnotation[];
  steps: ContextStep[];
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
  /** What the user expected to happen instead. */
  note?: string;
  redactions: number;
}

export const CONTEXT_SCHEMA_VERSION = 1;
export const CONTEXT_FILE_NAME = "context.json";
