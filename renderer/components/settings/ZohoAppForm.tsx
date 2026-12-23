import React, { useEffect, useState } from "react";
import { Button } from "../ui/Button";
import { refreshFeatureFlags } from "../../hooks/useFeatureFlags";

const REDIRECT_URI = "http://localhost:3000/auth/zoho/callback";

/**
 * The user's own Zoho app details. SnapFlow ships no Zoho client secret, so
 * each user registers a server-based app at https://api-console.zoho.com/
 * with SnapFlow's redirect URI. The details are stored encrypted on this
 * computer only.
 */
export function ZohoAppForm({
  onDone,
  flat = false,
}: {
  onDone?: () => void;
  /** Drop the surrounding box, for use inside a card that already has one. */
  flat?: boolean;
}) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    window.api
      .getZohoApp()
      .then((result) => {
        if (result.success && result.data?.clientId) {
          setClientId(result.data.clientId);
        }
        setSaved(!!(result.success && result.data?.configured));
      })
      .catch(() => undefined);
  }, []);

  const run = async (
    change: () => Promise<{ success: boolean; error?: string }>
  ) => {
    setSaving(true);
    setError("");
    try {
      const result = await change();
      if (result.success) {
        setClientSecret("");
        await refreshFeatureFlags();
        onDone?.();
      } else {
        setError(result.error || "Could not change the Zoho app details");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={
        flat ? "" : "bg-gray-900 border border-gray-800 rounded-md p-5"
      }
    >
      <div className="form-column">
        <div>
          <p className="text-sm font-medium text-gray-200">
            Your Zoho app details
          </p>
          <p className="text-xs text-gray-500 mt-0.5">
            Create a server-based client at api-console.zoho.com with the
            redirect URI{" "}
            <span className="font-mono text-gray-300 wrap-anywhere">
              {REDIRECT_URI}
            </span>
            , then enter its client ID and secret. They are stored encrypted on
            this computer only.
          </p>
        </div>
        <input
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          placeholder="Client ID"
          aria-label="Zoho client ID"
          className="input"
        />
        <input
          type="password"
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          placeholder="Client secret"
          aria-label="Zoho client secret"
          className="input"
        />
        {error && <p className="text-xs text-red-300">{error}</p>}
        <div className="form-actions">
          {onDone && (
            <Button
              onClick={onDone}
              variant="ghost"
              size="sm"
              disabled={saving}
            >
              Cancel
            </Button>
          )}
          {saved && (
            <Button
              onClick={() => run(() => window.api.clearZohoApp())}
              variant="ghost"
              size="sm"
              disabled={saving}
            >
              Remove
            </Button>
          )}
          <Button
            onClick={() =>
              run(() => window.api.setZohoApp(clientId, clientSecret))
            }
            variant="primary"
            size="sm"
            disabled={!clientId.trim() || !clientSecret.trim() || saving}
            isLoading={saving}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
