import type { CaptureContext } from "./types";

export const REDACTED = "[redacted]";

interface Rule {
  pattern: RegExp;
  /** Builds the replacement; by default the whole match becomes REDACTED. */
  replace?: (match: string, ...groups: string[]) => string;
  /** Rejects a match that only looks like a secret. */
  accept?: (match: string) => boolean;
}

const LONG_NAME =
  "api[_-]?key|token|secret|passw(?:or)?d|pwd|sess(?:ion)?[_-]?id|access[_-]?key|private[_-]?key|signature";
// Common inside ordinary words, so they count only as a whole name segment.
const SHORT_NAME = "sid|sig|code|auth";
const ASSIGNED_NAME = `[A-Za-z0-9_.-]*(?:${LONG_NAME})[A-Za-z0-9_.-]*|(?:[A-Za-z0-9_.-]*[_.-])?(?:${SHORT_NAME})(?:[_.-][A-Za-z0-9_.-]*)?`;
// No dots, so "token.js:12:5" in a stack trace is not read as a name and value.
const COLON_NAME = `[A-Za-z0-9_-]*(?:${LONG_NAME})[A-Za-z0-9_-]*`;
const QUOTED_VALUE = String.raw`"(?:\\.|[^"\\\n])+"?|'(?:\\.|[^'\\\n])+'?`;

function redactValue(
  _match: string,
  name: string,
  separator: string,
  value: string
): string {
  const quote = value[0] === '"' || value[0] === "'" ? value[0] : "";
  const closing = quote && value.endsWith(quote) ? quote : "";
  return `${name}${separator}${quote}${REDACTED}${closing}`;
}

function passesLuhn(match: string): boolean {
  const digits = match.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

function looksRandom(match: string): boolean {
  // 40 hex characters is a commit SHA.
  if (/^[0-9a-f]+$/i.test(match)) return match.length !== 40;
  return /[a-z]/.test(match) && /[A-Z]/.test(match) && /\d/.test(match);
}

// "Basic" and "Bearer" are ordinary words too.
function followedByCredential(match: string): boolean {
  const value = match.split(/\s+/)[1].replace(/\.+$/, "");
  if (/[\d._~+/=]/.test(value)) return true;
  return /[a-z]/.test(value) && /[A-Z]/.test(value.slice(1));
}

// Specific shapes first, so a broad rule never splits a known token.
const RULES: Rule[] = [
  {
    pattern: new RegExp(
      String.raw`\b((?:proxy-)?authorization)(["']?\s*[:=](?![=>])\s*)(${QUOTED_VALUE}|[^\r\n"'=& \t](?:[^\r\n"'=&]|=(?:"[^"\n]*")?)*)`,
      "gi"
    ),
    replace: redactValue,
  },
  {
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^\s/?#:@"']*:)[^\s/?#"']+(?=@)/gi,
    replace: (_match, beforePassword) => `${beforePassword}${REDACTED}`,
  },
  {
    pattern: /\b(bearer|basic)(\s+)[A-Za-z0-9\-._~+/]{8,}=*/gi,
    replace: (_match, scheme, space) => `${scheme}${space}${REDACTED}`,
    accept: followedByCredential,
  },
  {
    pattern:
      /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|xox[abposr]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})/g,
  },
  { pattern: /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+/g },
  {
    pattern: new RegExp(
      String.raw`\b(${ASSIGNED_NAME})(["']?[ \t]*=(?![=>])[ \t]*)(${QUOTED_VALUE}|[^\s"'&#,;=>][^\s"'&#,;]*)`,
      "gi"
    ),
    replace: redactValue,
  },
  {
    pattern: new RegExp(
      String.raw`\b(${COLON_NAME})(["']?[ \t]*:[ \t]*)(${QUOTED_VALUE}|[^\s"',;]{6,})`,
      "gi"
    ),
    replace: redactValue,
  },
  { pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { pattern: /\b\d(?:[ -]?\d){12,18}\b/g, accept: passesLuhn },
  { pattern: /\b[A-Za-z0-9_-]{32,}\b/g, accept: looksRandom },
];

/**
 * Replace tokens, keys, authorization values, email addresses and card-like
 * numbers in `text`, and count what was replaced.
 */
export function redactText(text: string): { text: string; count: number } {
  let count = 0;
  let result = text;
  for (const rule of RULES) {
    result = result.replace(rule.pattern, (match: string, ...rest) => {
      if (match.indexOf(REDACTED) !== -1) return match;
      if (rule.accept && !rule.accept(match)) return match;
      count++;
      const groups = rest.slice(0, -2) as string[];
      return rule.replace ? rule.replace(match, ...groups) : REDACTED;
    });
  }
  return { text: result, count };
}

/**
 * The context with every text field redacted, and `redactions` raised by the
 * number of values replaced. Runs on everything before it is written.
 */
export function redactContext(context: CaptureContext): CaptureContext {
  let count = 0;
  const clean = (value: string): string => {
    const redacted = redactText(value);
    count += redacted.count;
    return redacted.text;
  };
  const cleanOptional = (value: string | undefined) =>
    value === undefined ? undefined : clean(value);

  const result: CaptureContext = {
    ...context,
    window: context.window && {
      ...context.window,
      app: clean(context.window.app),
      title: clean(context.window.title),
      url: cleanOptional(context.window.url),
    },
    annotations: context.annotations.map((annotation) => ({
      ...annotation,
      text: cleanOptional(annotation.text),
    })),
    steps: context.steps.map((step) => ({
      ...step,
      target: step.target && {
        role: cleanOptional(step.target.role),
        label: cleanOptional(step.target.label),
      },
    })),
    console: context.console.map((entry) => ({
      ...entry,
      message: clean(entry.message),
      stack: cleanOptional(entry.stack),
    })),
    network: context.network.map((entry) => ({
      ...entry,
      url: clean(entry.url),
    })),
    logs: context.logs.map((log) => ({
      ...log,
      lines: log.lines.map(clean),
    })),
    note: cleanOptional(context.note),
  };
  return withoutUndefined({
    ...result,
    redactions: context.redactions + count,
  });
}

function withoutUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
