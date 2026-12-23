import React, { useState } from "react";
import { Button } from "../ui/Button";

interface GitHubTokenInputProps {
  /** Called once GitHub accepts the token; repositories can then be listed. */
  onConnected: () => void;
  onCancel: () => void;
  /** Drop the surrounding box, for use inside a card that already has one. */
  flat?: boolean;
}

/**
 * Connects GitHub with a token the user creates themselves, for builds
 * without device-flow sign-in or users who prefer a fine-grained token.
 * The token goes to the main process only, which keeps it encrypted.
 */
export function GitHubTokenInput({
  onConnected,
  onCancel,
  flat = false,
}: GitHubTokenInputProps) {
  const [token, setToken] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setChecking(true);
    setError("");
    try {
      const result = await window.api.githubUseToken(token);
      if (result.success) {
        setToken("");
        onConnected();
      } else {
        setError(result.error || "GitHub did not accept that token");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check token");
    } finally {
      setChecking(false);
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
            Use a GitHub token
          </p>
          <p className="text-xs text-gray-500 mt-0.5">
            Create a personal access token with access to the repository&apos;s
            issues and contents, then paste it here. It is stored encrypted on
            this computer only.
          </p>
        </div>
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="ghp_… or github_pat_…"
          aria-label="GitHub token"
          className="input"
        />
        {error && <p className="text-xs text-red-300">{error}</p>}
        <div className="form-actions">
          <Button onClick={onCancel} variant="ghost" size="sm">
            Cancel
          </Button>
          <Button
            onClick={submit}
            variant="primary"
            size="sm"
            disabled={!token.trim() || checking}
            isLoading={checking}
          >
            Connect
          </Button>
        </div>
      </div>
    </div>
  );
}
