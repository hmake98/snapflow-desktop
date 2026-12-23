import React, { useCallback, useEffect, useState } from "react";
import { Button } from "../ui/Button";
import type {
  AnalysisEvidence,
  AnalysisHistory,
  AnalysisRecord,
} from "../../types";

/** How often a run started before the panel opened is checked on. */
const POLL_MS = 1000;

const CONFIDENCE: Record<string, string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence",
};

const SEVERITY: Record<string, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

function asText(record: AnalysisRecord): string {
  const r = record.result;
  return [
    r.title,
    "",
    r.summary,
    "",
    `Observed: ${r.observed}`,
    `Expected: ${r.expected}`,
    "",
    "Steps to reproduce:",
    ...r.stepsToReproduce.map((step, i) => `${i + 1}. ${step}`),
    ...(r.causes[0] ? ["", `Likely cause: ${r.causes[0].description}`] : []),
  ].join("\n");
}

function Evidence({
  item,
  onShowFrame,
}: {
  item: AnalysisEvidence;
  onShowFrame?: (index: number) => void;
}) {
  if (!item.found) {
    return (
      <li className="text-xs text-amber-300">{item.ref} (not in this Snap)</li>
    );
  }
  if (item.kind === "frame" && item.frameIndex !== undefined && onShowFrame) {
    return (
      <li>
        <button
          type="button"
          onClick={() => onShowFrame(item.frameIndex!)}
          className="text-xs text-blue-300 underline underline-offset-2 hover:text-blue-200"
        >
          Show {item.label.toLowerCase()}
        </button>
      </li>
    );
  }
  return <li className="text-xs text-gray-300">{item.label}</li>;
}

/**
 * Analyse a Snap with the user's Claude Code and show the result beside it.
 * Only the button starts an analysis. The Snap's own title and description
 * are never changed by it. Mount it with the Snap's ID as its key.
 */
export function AnalysisPanel({
  snapId,
  workspaceId,
  onShowFrame,
}: {
  snapId: string;
  workspaceId: string;
  onShowFrame?: (index: number) => void;
}) {
  const [records, setRecords] = useState<AnalysisRecord[]>([]);
  const [shown, setShown] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const result = await window.api.listAnalyses(snapId, workspaceId);
        if (closed) return;
        if (result.success) {
          const history: AnalysisHistory = result.data;
          setRecords(history.records);
          setRunning(history.running);
          if (history.running) timer = setTimeout(load, POLL_MS);
          else setShown(0);
        } else {
          setRunning(false);
          setError(result.error ?? "SnapFlow could not load earlier results.");
        }
      } catch {
        if (closed) return;
        setRunning(false);
        setError("SnapFlow could not load earlier results.");
      }
      setLoaded(true);
    };
    load();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [snapId, workspaceId]);

  const analyse = useCallback(async () => {
    setRunning(true);
    setError(null);
    setCopied(false);
    try {
      const result = await window.api.analyzeSnap(snapId, workspaceId);
      if (!result.success) {
        setError(result.error ?? "SnapFlow could not start the analysis.");
      } else if (result.data.status === "done") {
        setRecords((earlier) => [result.data.record, ...earlier]);
        setShown(0);
      } else {
        setError(result.data.message);
      }
    } catch {
      setError("SnapFlow could not start the analysis.");
    } finally {
      setRunning(false);
    }
  }, [snapId, workspaceId]);

  const record = records[shown];
  const r = record?.result;

  return (
    <section aria-labelledby="analysis-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3
          id="analysis-heading"
          className="text-sm font-semibold uppercase tracking-wide text-gray-400"
        >
          Analysis
        </h3>
        <div className="flex gap-2">
          {running ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => window.api.cancelAnalysis(snapId, workspaceId)}
            >
              Stop
            </Button>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              onClick={analyse}
              disabled={!loaded}
            >
              {records.length ? "Analyse again" : "Analyse"}
            </Button>
          )}
        </div>
      </div>

      <div role="status" aria-live="polite" className="text-xs text-gray-400">
        {running
          ? "Claude Code is reading this Snap. This usually takes under a minute."
          : !records.length && !error
            ? "Claude Code reads this Snap's images and details and explains the bug. Nothing is sent until you press Analyse."
            : null}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5"
        >
          <p className="text-xs text-gray-200">{error}</p>
        </div>
      )}

      {r && (
        <article className="space-y-3 rounded-lg border border-gray-800 bg-gray-900/40 px-4 py-3">
          {r.suspiciousContent && (
            <p
              role="note"
              className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-200"
            >
              Some captured text looked like instructions to an AI. It was
              treated as data only; check this result before you use it.
            </p>
          )}
          <div>
            <p className="text-sm font-medium text-gray-100">{r.title}</p>
            <p className="mt-1 text-xs text-gray-300">{r.summary}</p>
            <p className="mt-1 text-2xs text-gray-500">
              Severity: {SEVERITY[r.severity]} ·{" "}
              {new Date(record.createdAt).toLocaleString()}
            </p>
          </div>
          <dl className="space-y-1 text-xs">
            <dt className="text-gray-500">Observed</dt>
            <dd className="text-gray-300">{r.observed}</dd>
            <dt className="text-gray-500">Expected</dt>
            <dd className="text-gray-300">{r.expected}</dd>
          </dl>
          {r.stepsToReproduce.length > 0 && (
            <div>
              <p className="text-xs text-gray-500">Steps to reproduce</p>
              <ol className="ml-4 list-decimal text-xs text-gray-300">
                {r.stepsToReproduce.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>
          )}
          {r.causes.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-gray-500">Likely cause</p>
              {r.causes.map((cause, i) => (
                <div key={i} className="rounded border border-gray-800 p-2">
                  <p className="text-xs text-gray-200">{cause.description}</p>
                  <p className="mt-0.5 text-2xs text-gray-500">
                    {cause.guess
                      ? "Guess: no evidence in this Snap backs it"
                      : CONFIDENCE[cause.confidence]}
                  </p>
                  {cause.evidence.length > 0 && (
                    <ul className="mt-1 space-y-0.5" aria-label="Evidence">
                      {cause.evidence.map((item, j) => (
                        <Evidence
                          key={j}
                          item={item}
                          onShowFrame={onShowFrame}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
          {r.missing.length > 0 && (
            <div>
              <p className="text-xs text-gray-500">Not available</p>
              <ul className="ml-4 list-disc text-xs text-gray-400">
                {r.missing.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {r.questions.length > 0 && (
            <div>
              <p className="text-xs text-gray-500">Questions</p>
              <ul className="ml-4 list-disc text-xs text-gray-300">
                {r.questions.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(asText(record));
                  setCopied(true);
                } catch {
                  setError("SnapFlow could not copy the result.");
                }
              }}
            >
              {copied ? "Copied" : "Copy text"}
            </Button>
            {records.length > 1 && (
              <label className="flex items-center gap-1 text-2xs text-gray-500">
                Result
                <select
                  value={shown}
                  onChange={(e) => {
                    setShown(Number(e.target.value));
                    setCopied(false);
                  }}
                  className="rounded border border-gray-700 bg-gray-900 px-1 py-0.5 text-2xs text-gray-300"
                >
                  {records.map((item, i) => (
                    <option key={item.id} value={i}>
                      {new Date(item.createdAt).toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <p className="text-2xs text-gray-500">
            Your title and description are unchanged. Copy what you want to
            keep.
          </p>
        </article>
      )}
    </section>
  );
}
