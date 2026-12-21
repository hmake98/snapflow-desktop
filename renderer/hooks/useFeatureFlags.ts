import { useEffect, useState } from "react";

export interface FeatureFlags {
  /** The user has entered their own Zoho app details. */
  zoho: boolean;
  /** This build can sign in to GitHub with the device flow. */
  githubSignIn: boolean;
  /** Agents on the user's Claude Code; off unless SNAPFLOW_AGENTS=1. */
  agents: boolean;
}

let cached: FeatureFlags | null = null;
const listeners = new Set<(flags: FeatureFlags) => void>();

async function load(): Promise<void> {
  try {
    const result: FeatureFlags = await window.api.getFeatureFlags();
    cached = result;
    listeners.forEach((listener) => listener(result));
  } catch {
    // Keep the current flags
  }
}

/** Ask the main process again, e.g. after Zoho app details are saved. */
export function refreshFeatureFlags(): Promise<void> {
  return load();
}

// Optimistic until the main process answers, so enabled installs don't flash a disabled state.
// Agents stay hidden until the main process says they are on.
export function useFeatureFlags(): FeatureFlags {
  const [flags, setFlags] = useState<FeatureFlags>(
    cached ?? { zoho: true, githubSignIn: true, agents: false }
  );

  useEffect(() => {
    listeners.add(setFlags);
    if (!cached) load();
    return () => {
      listeners.delete(setFlags);
    };
  }, []);

  return flags;
}
