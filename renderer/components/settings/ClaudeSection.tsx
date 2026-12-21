import React, { useCallback, useEffect, useState } from "react";
import { Button } from "../ui/Button";
import type { ClaudeStatus } from "../../types";

const STATE_LABEL: Record<ClaudeStatus["state"], string> = {
  ready: "Ready",
  missing: "Not found",
  "too-old": "Update needed",
  "signed-out": "Signed out",
  unavailable: "Not responding",
};

const FOUND_BY: Record<NonNullable<ClaudeStatus["foundBy"]>, string> = {
  setting: "chosen in Settings",
  "known-location": "found automatically",
  "login-shell": "found through your shell",
};

/** Status of the Claude Code installed on this computer. Shown only while agents are on. */
export function ClaudeSection() {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = useCallback(
    async (
      call: () => Promise<{
        success: boolean;
        data?: ClaudeStatus;
        error?: string;
      }>
    ) => {
      setBusy(true);
      try {
        const result = await call();
        if (result.success && result.data) {
          setStatus(result.data);
          setError(null);
        } else {
          setError(result.error || "SnapFlow could not check Claude Code.");
        }
      } catch {
        setError("SnapFlow could not check Claude Code.");
      } finally {
        setBusy(false);
      }
    },
    []
  );

  useEffect(() => {
    apply(() => window.api.getClaudeStatus(false));
  }, [apply]);

  const ready = status?.state === "ready";

  return (
    <div className="space-y-4">
      <div
        role="status"
        aria-live="polite"
        className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${
          ready
            ? "border-green-500/30 bg-green-500/5"
            : "border-amber-500/30 bg-amber-500/5"
        }`}
      >
        <span aria-hidden="true" className="mt-0.5 text-sm">
          {ready ? "✓" : "!"}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-100">
            {status
              ? STATE_LABEL[status.state]
              : busy
                ? "Checking Claude Code…"
                : "Not checked"}
          </p>
          {status && (
            <p className="mt-0.5 text-xs text-gray-300">{status.message}</p>
          )}
          {error && <p className="mt-0.5 text-xs text-red-300">{error}</p>}
          {status?.detail && (
            <details className="mt-1 text-xs text-gray-400">
              <summary className="cursor-pointer">Details</summary>
              <pre className="mt-1 whitespace-pre-wrap break-words">
                {status.detail}
              </pre>
            </details>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => apply(() => window.api.getClaudeStatus(true))}
        >
          {busy ? "Checking…" : "Check again"}
        </Button>
        {status?.helpUrl && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => window.api.openExternalUrl(status.helpUrl!)}
          >
            How to install
          </Button>
        )}
      </div>

      {status && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
          <dt className="text-gray-500">Version</dt>
          <dd className="text-gray-300">
            {status.version ?? "Unknown"} (needs {status.minimumVersion} or
            newer)
          </dd>
          <dt className="text-gray-500">Program</dt>
          <dd className="break-all text-gray-300">
            {status.path
              ? `${status.path}${status.foundBy ? `, ${FOUND_BY[status.foundBy]}` : ""}`
              : "Not found"}
          </dd>
        </dl>
      )}

      <details className="text-xs text-gray-400">
        <summary className="cursor-pointer text-gray-300">Advanced</summary>
        <div className="mt-2 space-y-2">
          <p>
            SnapFlow looks for Claude Code in the usual install places and in
            your shell. If it is somewhere else, choose the program yourself. On
            Windows, only the native install (claude.exe) is supported; an npm
            install (claude.cmd) is not.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => apply(() => window.api.chooseClaudePath())}
            >
              Choose program…
            </Button>
            {status?.chosenPath && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  apply(() => window.api.findClaudeAutomatically())
                }
              >
                Find automatically
              </Button>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
