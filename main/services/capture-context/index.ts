import fs from "fs/promises";
import { storageManager } from "../../utils/storage";
import { RECORDABLE_KEYS } from "../debug-collector/recorded-activity";
import type { PendingSession } from "../pending-session";
import {
  collectChosenWindow,
  collectEnvironment,
  collectFrontWindow,
  runCollector,
  unknownEnvironment,
} from "./collectors";
import { redactContext } from "./redaction";
import {
  CONTEXT_FILE_NAME,
  CONTEXT_SCHEMA_VERSION,
  type AnnotationKind,
  type CaptureContext,
  type ContextAnnotation,
  type ContextEnvironment,
  type ContextStep,
  type ContextWindow,
  type Rect,
} from "./types";

export type { CaptureContext } from "./types";

interface CaptureMoment {
  capturedAt: string;
  environment?: ContextEnvironment;
  window?: ContextWindow;
}

const KEPT_MOMENTS = 10;
const MAX_ANNOTATIONS = 200;
const MAX_TEXT = 500;
const ANNOTATION_KINDS: AnnotationKind[] = ["arrow", "box", "text", "other"];

function emptyContext(moment: CaptureMoment): CaptureContext {
  return {
    schemaVersion: CONTEXT_SCHEMA_VERSION,
    capturedAt: moment.capturedAt,
    environment: moment.environment ?? unknownEnvironment(),
    ...(moment.window ? { window: moment.window } : {}),
    annotations: [],
    steps: [],
    console: [],
    network: [],
    logs: [],
    code: [],
    redactions: 0,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function rectFrom(value: unknown): Rect | null {
  const rect = value as Partial<Rect> | null;
  if (
    !rect ||
    !isFiniteNumber(rect.x) ||
    !isFiniteNumber(rect.y) ||
    !isFiniteNumber(rect.width) ||
    !isFiniteNumber(rect.height)
  ) {
    return null;
  }
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height)),
  };
}

/** The annotations the editor sent, kept only where they are well formed. */
export function annotationsFromWindow(raw: unknown): ContextAnnotation[] {
  if (!Array.isArray(raw)) return [];
  const annotations: ContextAnnotation[] = [];
  for (const item of raw.slice(0, MAX_ANNOTATIONS)) {
    const bounds = rectFrom(item?.bounds);
    if (!bounds) continue;
    const kind =
      ANNOTATION_KINDS.indexOf(item.kind) !== -1 ? item.kind : "other";
    const text =
      typeof item.text === "string" && item.text.trim()
        ? item.text.trim().slice(0, MAX_TEXT)
        : undefined;
    annotations.push({ kind, bounds, ...(text ? { text } : {}) });
  }
  return annotations;
}

/** The one-line "What should happen instead?" answer, or undefined. */
export function noteFromWindow(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const line = raw.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
  return line || undefined;
}

interface SessionEvent {
  type?: string;
  timestamp?: number;
  data?: { key?: string };
  linked_screenshot_id?: string;
}

const STEP_ACTIONS: Record<string, ContextStep["action"]> = {
  click: "click",
  keypress: "key",
  scroll: "scroll",
};

/** Clicks, action keys and scrolls of a session, in order. No typed text. */
export function stepsFromSession(session: PendingSession): ContextStep[] {
  const frames = new Map(
    session.screenshots.map((shot) => [shot.id, shot.file_path])
  );
  const steps: ContextStep[] = [];
  for (const raw of session.events as SessionEvent[]) {
    const action = raw && STEP_ACTIONS[raw.type ?? ""];
    if (!action || !isFiniteNumber(raw.timestamp)) continue;
    if (
      action === "key" &&
      RECORDABLE_KEYS.indexOf(raw.data?.key ?? "") === -1
    ) {
      continue;
    }
    const screenshot = raw.linked_screenshot_id
      ? frames.get(raw.linked_screenshot_id)
      : undefined;
    steps.push({
      at: Math.max(0, raw.timestamp - session.start_time),
      action,
      ...(screenshot ? { screenshot } : {}),
    });
  }
  return steps.sort((a, b) => a.at - b.at);
}

function lastSessionWindow(session: PendingSession): ContextWindow | undefined {
  for (let i = session.screenshots.length - 1; i >= 0; i--) {
    const meta = session.screenshots[i].windowMeta;
    if (!meta) continue;
    return {
      app: meta.appName,
      title: meta.windowTitle,
      ...(meta.url ? { url: meta.url } : {}),
      ...(meta.bounds ? { bounds: meta.bounds } : {}),
    };
  }
  return undefined;
}

function parseContext(text: string): CaptureContext | null {
  const parsed = JSON.parse(text);
  return parsed?.schemaVersion === CONTEXT_SCHEMA_VERSION ? parsed : null;
}

export class CaptureContextService {
  private moments = new Map<number, Promise<CaptureMoment>>();

  /** Records what was on screen when the capture with this ID was taken. */
  noteCapture(captureId: number, mode: string, windowId?: string): void {
    const findWindow =
      mode !== "window"
        ? collectFrontWindow
        : windowId
          ? () => collectChosenWindow(windowId)
          : undefined;
    this.moments.set(captureId, this.collectMoment(findWindow));
    const oldest = Array.from(this.moments.keys());
    while (this.moments.size > KEPT_MOMENTS) {
      this.moments.delete(oldest.shift() as number);
    }
  }

  async forScreenshot(options: {
    captureId?: unknown;
    annotations?: unknown;
    note?: unknown;
  }): Promise<CaptureContext> {
    const noted =
      typeof options.captureId === "number"
        ? this.moments.get(options.captureId)
        : undefined;
    const moment = (await noted) ?? (await this.collectMoment());
    const note = noteFromWindow(options.note);
    return {
      ...emptyContext(moment),
      annotations: annotationsFromWindow(options.annotations),
      ...(note ? { note } : {}),
    };
  }

  async forSession(
    session: PendingSession,
    note?: unknown
  ): Promise<CaptureContext> {
    const environment =
      session.contextEnvironment ??
      (await runCollector("environment", collectEnvironment));
    const kept = noteFromWindow(note);
    return {
      ...emptyContext({
        capturedAt: new Date(session.start_time).toISOString(),
        environment,
        window: lastSessionWindow(session),
      }),
      steps: stepsFromSession(session),
      ...(kept ? { note: kept } : {}),
    };
  }

  /** Redacts the context, then saves it in the snap's folder. */
  async write(snapId: string, context: CaptureContext): Promise<string> {
    const redacted = redactContext(context);
    return storageManager.saveCapture(
      snapId,
      CONTEXT_FILE_NAME,
      Buffer.from(JSON.stringify(redacted, null, 2))
    );
  }

  /** The snap's context, or null for snaps saved before there was one. */
  async read(snap: { contextPath?: unknown }): Promise<CaptureContext | null> {
    const filePath = snap.contextPath;
    if (!storageManager.isLibraryFile(filePath)) return null;
    try {
      return parseContext(await fs.readFile(filePath as string, "utf-8"));
    } catch {
      return null;
    }
  }

  private async collectMoment(
    findWindow?: () => Promise<ContextWindow | undefined>
  ): Promise<CaptureMoment> {
    const capturedAt = new Date().toISOString();
    const [environment, window] = await Promise.all([
      runCollector("environment", collectEnvironment),
      findWindow && runCollector("window", findWindow),
    ]);
    return { capturedAt, environment, window };
  }
}

export const captureContextService = new CaptureContextService();
