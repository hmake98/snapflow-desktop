import React, { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { format } from "date-fns";
import { Button } from "./Button";

/** Offers to review or discard a recorded session that was never saved. */
export function UnsavedSessionBanner() {
  const router = useRouter();
  const [startTime, setStartTime] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    window.api
      .getPendingSession()
      .then((result) => {
        if (!cancelled && result?.success && result.data) {
          setStartTime(result.data.start_time);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (startTime === null) return null;

  const discard = async () => {
    await window.api.discardSession().catch(() => undefined);
    setStartTime(null);
  };

  return (
    <div
      role="status"
      className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3"
    >
      <p className="text-sm text-amber-200">
        A session recorded {format(new Date(startTime), "MMM d, yyyy · h:mm a")}{" "}
        was not saved.
      </p>
      <div className="flex flex-shrink-0 gap-2">
        <Button variant="ghost" size="sm" onClick={discard}>
          Discard
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={() => router.push("/annotate-session")}
        >
          Review
        </Button>
      </div>
    </div>
  );
}
