/**
 * Reads the `--output-format stream-json` lines a `claude -p` process prints
 * and turns how it ended into a plain outcome. Shapes checked against Claude
 * Code 2.1.353 (see docs/specs/04-agent-runtime.md).
 */

export type ClaudeStreamEvent =
  | {
      type: "started";
      sessionId: string | null;
      model: string | null;
      version: string | null;
    }
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  | { type: "rate-limit"; status: string; resetsAt: number | null };

export type ClaudeFailureReason =
  | "signed-out"
  | "usage-limit"
  | "cancelled"
  | "max-turns"
  | "invalid-output"
  | "unavailable"
  | "crashed"
  | "not-ready"
  | "error";

/** The one step that moves the user forward from a failure. */
export type ClaudeFailureAction = "sign-in" | "wait" | "retry" | "check-again";

export interface ClaudeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

export interface ClaudeRunSuccess {
  status: "done";
  sessionId: string | null;
  result: string;
  structuredOutput?: unknown;
  numTurns: number | null;
  usage: ClaudeUsage | null;
  /** An estimate on a subscription; billed only with an API key. */
  costUsd: number | null;
}

export interface ClaudeRunFailure {
  status: "failed";
  reason: ClaudeFailureReason;
  /** What happened, in plain words, safe to show as is. */
  message: string;
  action: ClaudeFailureAction;
  sessionId: string | null;
  /** Unix seconds when a usage limit resets, when Claude Code says. */
  resetsAt?: number;
  /** The raw CLI text, for a Details view only. */
  detail?: string;
}

export type ClaudeRunOutcome = ClaudeRunSuccess | ClaudeRunFailure;

const SIGNED_OUT_ERRORS = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
]);
const LIMIT_ERRORS = new Set(["rate_limit", "billing_error"]);
const UNAVAILABLE_ERRORS = new Set(["overloaded", "server_error"]);

const SIGNED_OUT_TEXT =
  /not logged in|please run \/login|invalid api key|oauth token (has )?expired|authentication/i;
const LIMIT_TEXT = /usage limit|hit your limit|limit reached|rate limit/i;

/** Longest line kept while waiting for its newline; longer is discarded. */
const MAX_LINE = 16 * 1024 * 1024;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function usageFrom(value: unknown): ClaudeUsage | null {
  const u = asRecord(value);
  if (!u) return null;
  return {
    inputTokens: num(u.input_tokens) ?? 0,
    outputTokens: num(u.output_tokens) ?? 0,
    cacheReadTokens: num(u.cache_read_input_tokens) ?? 0,
    cacheCreationTokens: num(u.cache_creation_input_tokens) ?? 0,
  };
}

function resetTime(resetsAt: number | undefined): string {
  if (!resetsAt) return "later";
  const at = new Date(resetsAt * 1000);
  return `at ${at.toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

export function failure(
  reason: ClaudeFailureReason,
  extra: {
    sessionId?: string | null;
    resetsAt?: number;
    detail?: string;
  } = {}
): ClaudeRunFailure {
  const sessionId = extra.sessionId ?? null;
  const detail = extra.detail?.trim() || undefined;
  const base = { status: "failed" as const, reason, sessionId, detail };
  switch (reason) {
    case "signed-out":
      return {
        ...base,
        message:
          "Claude Code is signed out. Sign in to Claude Code, then try again.",
        action: "sign-in",
      };
    case "usage-limit":
      return {
        ...base,
        resetsAt: extra.resetsAt,
        message: `You have reached your Claude usage limit. It resets ${resetTime(
          extra.resetsAt
        )}, and the work can continue then.`,
        action: "wait",
      };
    case "cancelled":
      return {
        ...base,
        message: "Stopped before it finished.",
        action: "retry",
      };
    case "max-turns":
      return {
        ...base,
        message:
          "Claude Code needed more steps than this task allows, so it stopped.",
        action: "retry",
      };
    case "invalid-output":
      return {
        ...base,
        message:
          "Claude Code finished, but its answer was not in the form SnapFlow needs.",
        action: "retry",
      };
    case "unavailable":
      return {
        ...base,
        message:
          "Claude is busy or unavailable right now. Try again in a few minutes.",
        action: "retry",
      };
    case "crashed":
      return {
        ...base,
        message: "Claude Code stopped unexpectedly before giving an answer.",
        action: "retry",
      };
    case "not-ready":
      return {
        ...base,
        message:
          "Claude Code is not ready. Open Settings to see what it needs, then check again.",
        action: "check-again",
      };
    case "error":
      return {
        ...base,
        message: "Claude Code could not finish this task.",
        action: "retry",
      };
  }
}

/** Collects one process's stream-json lines and decides how the run ended. */
export class ClaudeStreamParser {
  private buffer = "";
  private sessionId: string | null = null;
  private assistantError: string | null = null;
  private limitRejectedAt: number | null | undefined = undefined;
  private result: Record<string, unknown> | null = null;

  constructor(private readonly onEvent?: (event: ClaudeStreamEvent) => void) {}

  push(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline !== -1) {
      this.line(this.buffer.slice(0, newline));
      this.buffer = this.buffer.slice(newline + 1);
      newline = this.buffer.indexOf("\n");
    }
    if (this.buffer.length > MAX_LINE) {
      this.buffer = "";
    }
  }

  /** The outcome once the process has exited. */
  finish(
    exitCode: number | null,
    stderr = "",
    expectStructured = false
  ): ClaudeRunOutcome {
    if (this.buffer.trim()) this.line(this.buffer);
    this.buffer = "";
    const sessionId = this.sessionId;
    const result = this.result;

    if (!result) {
      if (this.assistantError && SIGNED_OUT_ERRORS.has(this.assistantError)) {
        return failure("signed-out", { sessionId, detail: stderr });
      }
      if (this.limitRejectedAt !== undefined) {
        return failure("usage-limit", {
          sessionId,
          resetsAt: this.limitRejectedAt ?? undefined,
          detail: stderr,
        });
      }
      return failure("crashed", {
        sessionId,
        detail: [`exit code ${exitCode ?? "none"}`, stderr.trim()]
          .filter(Boolean)
          .join("\n"),
      });
    }

    const subtype = str(result.subtype);
    const text = str(result.result) ?? "";
    switch (subtype) {
      case "error_max_turns":
        return failure("max-turns", { sessionId });
      case "error_max_structured_output_retries":
        return failure("invalid-output", { sessionId });
      case "error_during_execution":
        return failure("error", {
          sessionId,
          detail: this.errorsText(result) || stderr,
        });
    }

    if (result.is_error === true) return this.classifyError(text, sessionId);

    if (expectStructured && result.structured_output === undefined) {
      return failure("invalid-output", { sessionId, detail: text });
    }
    return {
      status: "done",
      sessionId,
      result: text,
      structuredOutput: result.structured_output,
      numTurns: num(result.num_turns),
      usage: usageFrom(result.usage),
      costUsd: num(result.total_cost_usd),
    };
  }

  private classifyError(text: string, sessionId: string | null) {
    const code = this.assistantError;
    if ((code && SIGNED_OUT_ERRORS.has(code)) || SIGNED_OUT_TEXT.test(text)) {
      return failure("signed-out", { sessionId, detail: text });
    }
    if (
      this.limitRejectedAt !== undefined ||
      (code && LIMIT_ERRORS.has(code)) ||
      LIMIT_TEXT.test(text)
    ) {
      return failure("usage-limit", {
        sessionId,
        resetsAt: this.limitRejectedAt ?? undefined,
        detail: text,
      });
    }
    if (code && UNAVAILABLE_ERRORS.has(code)) {
      return failure("unavailable", { sessionId, detail: text });
    }
    return failure("error", { sessionId, detail: text });
  }

  private errorsText(result: Record<string, unknown>): string {
    return Array.isArray(result.errors)
      ? result.errors.filter((e) => typeof e === "string").join("\n")
      : "";
  }

  private line(raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let message: Record<string, unknown> | null;
    try {
      message = asRecord(JSON.parse(trimmed));
    } catch {
      message = null;
    }
    if (!message) return;
    this.sessionId = str(message.session_id) ?? this.sessionId;

    switch (message.type) {
      case "system":
        if (message.subtype === "init") {
          this.onEvent?.({
            type: "started",
            sessionId: this.sessionId,
            model: str(message.model),
            version: str(message.claude_code_version),
          });
        }
        break;
      case "assistant":
        this.assistant(message);
        break;
      case "rate_limit_event":
        this.rateLimit(asRecord(message.rate_limit_info));
        break;
      case "result":
        this.result = message;
        break;
    }
  }

  private assistant(message: Record<string, unknown>): void {
    const error = str(message.error);
    if (error) this.assistantError = error;
    const content = asRecord(message.message)?.content;
    if (!Array.isArray(content)) return;
    for (const part of content) {
      const block = asRecord(part);
      if (!block) continue;
      if (block.type === "text" && typeof block.text === "string" && !error) {
        this.onEvent?.({ type: "text", text: block.text });
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        this.onEvent?.({ type: "tool", name: block.name });
      }
    }
  }

  private rateLimit(info: Record<string, unknown> | null): void {
    if (!info) return;
    const status = str(info.status) ?? "unknown";
    const resetsAt = num(info.resetsAt);
    if (status === "rejected") this.limitRejectedAt = resetsAt;
    this.onEvent?.({ type: "rate-limit", status, resetsAt });
  }
}
