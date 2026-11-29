import React from "react";
import { Button } from "./Button";
import type { QueuedSync } from "../../store/useStore";

interface FailedTrackerSyncsProps {
  items: QueuedSync[];
  /** Snap title by snap ID, for naming each failed sync. */
  titles: Record<string, string>;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
}

/** GitHub and Zoho syncs that failed, each with Retry and Dismiss. */
export function FailedTrackerSyncs({
  items,
  titles,
  onRetry,
  onDismiss,
}: Readonly<FailedTrackerSyncsProps>) {
  if (items.length === 0) return null;

  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3"
    >
      <p className="mb-2 text-sm font-medium text-red-200">
        {items.length === 1
          ? "A tracker sync failed"
          : `${items.length} tracker syncs failed`}
      </p>
      <ul className="space-y-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-4 text-sm"
          >
            <span className="min-w-0 truncate text-red-100">
              {item.type === "syncIssue" ? "GitHub" : "Zoho"}:{" "}
              {titles[item.params.issueId] ?? item.params.issueId}
              {item.error && (
                <span className="text-red-300/80"> — {item.error}</span>
              )}
            </span>
            <span className="flex flex-shrink-0 gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onDismiss(item.id)}
              >
                Dismiss
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onRetry(item.id)}
              >
                Retry
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
