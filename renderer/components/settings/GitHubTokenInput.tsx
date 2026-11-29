import React, { useState } from "react";
import { Button } from "../ui/Button";

interface GitHubTokenInputProps {
  /** Called once GitHub accepts the token; repositories can then be listed. */
  onConnected: () => void;
  onCancel: () => void;
}

/**
 * Connects GitHub with a token the user creates themselves, for builds
 * without device-flow sign-in or users who prefer a fine-grained token.
 * The token goes to the main process only, which keeps it encrypted.
 */
export function GitHubTokenInput({
  onConnected,
  onCancel,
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
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-5 space-y-3">
      <div>
        <p className="text-sm font-medium text-gray-200">Use a GitHub token</p>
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
        className="w-full h-9 px-3 rounded-md bg-gray-950 border border-gray-800 text-sm text-gray-100 placeholder-gray-600 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
      />
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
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
  );
}
