/**
 * The answer an analysis must give (docs/specs/03-analysis.md), as the JSON
 * Schema passed to `claude --json-schema`, and the checks SnapFlow runs on it
 * again: the model's answer is untrusted, like everything it read.
 */

export type EvidenceKind =
  "frame" | "console" | "network" | "log" | "code" | "step";
export type Confidence = "high" | "medium" | "low";
export type Severity = "critical" | "high" | "medium" | "low";

export interface Evidence {
  kind: EvidenceKind;
  ref: string;
}

export interface Analysis {
  title: string;
  summary: string;
  observed: string;
  expected: string;
  stepsToReproduce: string[];
  causes: {
    description: string;
    confidence: Confidence;
    evidence: Evidence[];
  }[];
  affectedSources: { sourceId: string; files: string[]; reason: string }[];
  severity: Severity;
  missing: string[];
  questions: string[];
  suspiciousContent: boolean;
}

const EVIDENCE_KINDS: EvidenceKind[] = [
  "frame",
  "console",
  "network",
  "log",
  "code",
  "step",
];
const CONFIDENCES: Confidence[] = ["high", "medium", "low"];
const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

export const MAX_TEXT = 2000;
const MAX_SHORT = 300;
const MAX_BRIEF = 250;
const MAX_STEPS = 8;
const MAX_ITEMS = 20;
const MAX_CAUSES = 3;
const MAX_QUESTIONS = 2;

const text = (maxLength = MAX_TEXT) => ({ type: "string", maxLength });
const list = (items: object, maxItems = MAX_ITEMS) => ({
  type: "array",
  items,
  maxItems,
});

export const ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "summary",
    "observed",
    "expected",
    "stepsToReproduce",
    "causes",
    "affectedSources",
    "severity",
    "missing",
    "questions",
    "suspiciousContent",
  ],
  properties: {
    title: text(100),
    summary: text(MAX_BRIEF),
    observed: text(MAX_BRIEF),
    expected: text(MAX_BRIEF),
    stepsToReproduce: list(text(MAX_BRIEF), MAX_STEPS),
    causes: list(
      {
        type: "object",
        additionalProperties: false,
        required: ["description", "confidence", "evidence"],
        properties: {
          description: text(MAX_BRIEF),
          confidence: { type: "string", enum: CONFIDENCES },
          evidence: list({
            type: "object",
            additionalProperties: false,
            required: ["kind", "ref"],
            properties: {
              kind: { type: "string", enum: EVIDENCE_KINDS },
              ref: text(MAX_SHORT),
            },
          }),
        },
      },
      MAX_CAUSES
    ),
    affectedSources: list({
      type: "object",
      additionalProperties: false,
      required: ["sourceId", "files", "reason"],
      properties: {
        sourceId: text(MAX_SHORT),
        files: list(text(MAX_SHORT)),
        reason: text(),
      },
    }),
    severity: { type: "string", enum: SEVERITIES },
    missing: list(text(MAX_SHORT)),
    questions: list(text(MAX_SHORT), MAX_QUESTIONS),
    suspiciousContent: { type: "boolean" },
  },
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown, maxLength = MAX_TEXT): string | null {
  return typeof value === "string" ? value.slice(0, maxLength) : null;
}

function strings(value: unknown, maxItems = MAX_ITEMS): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value.slice(0, maxItems)) {
    const s = str(item, MAX_SHORT);
    if (s === null) return null;
    if (s.trim()) out.push(s.trim());
  }
  return out;
}

function oneOf<T extends string>(value: unknown, allowed: T[]): T | null {
  return typeof value === "string" && allowed.indexOf(value as T) !== -1
    ? (value as T)
    : null;
}

/**
 * The answer rebuilt from known fields only, or null when it does not have
 * the required shape. Extra fields are dropped and long text is cut.
 */
export function parseAnalysis(value: unknown): Analysis | null {
  if (!isRecord(value)) return null;
  const title = str(value.title, 100);
  const summary = str(value.summary, MAX_BRIEF);
  const observed = str(value.observed, MAX_BRIEF);
  const expected = str(value.expected, MAX_BRIEF);
  const steps = strings(value.stepsToReproduce, MAX_STEPS);
  const severity = oneOf(value.severity, SEVERITIES);
  const missing = strings(value.missing);
  const questions = strings(value.questions, MAX_QUESTIONS);
  if (
    title === null ||
    summary === null ||
    observed === null ||
    expected === null ||
    steps === null ||
    severity === null ||
    missing === null ||
    questions === null ||
    typeof value.suspiciousContent !== "boolean" ||
    !Array.isArray(value.causes) ||
    !Array.isArray(value.affectedSources)
  ) {
    return null;
  }

  const causes: Analysis["causes"] = [];
  for (const raw of value.causes.slice(0, MAX_CAUSES)) {
    if (!isRecord(raw)) return null;
    const description = str(raw.description, MAX_BRIEF);
    const confidence = oneOf(raw.confidence, CONFIDENCES);
    if (description === null || confidence === null) return null;
    if (!Array.isArray(raw.evidence)) return null;
    const evidence: Evidence[] = [];
    for (const item of raw.evidence.slice(0, MAX_ITEMS)) {
      if (!isRecord(item)) return null;
      const kind = oneOf(item.kind, EVIDENCE_KINDS);
      const ref = str(item.ref, MAX_SHORT);
      if (kind === null || ref === null) return null;
      evidence.push({ kind, ref: ref.trim() });
    }
    causes.push({ description, confidence, evidence });
  }

  const affectedSources: Analysis["affectedSources"] = [];
  for (const raw of value.affectedSources.slice(0, MAX_ITEMS)) {
    if (!isRecord(raw)) return null;
    const sourceId = str(raw.sourceId, MAX_SHORT);
    const files = strings(raw.files);
    const reason = str(raw.reason);
    if (sourceId === null || files === null || reason === null) return null;
    affectedSources.push({ sourceId, files, reason });
  }

  return {
    title: title.trim(),
    summary: summary.trim(),
    observed: observed.trim(),
    expected: expected.trim() || "unknown",
    stepsToReproduce: steps,
    causes,
    affectedSources,
    severity,
    missing,
    questions,
    suspiciousContent: value.suspiciousContent,
  };
}
