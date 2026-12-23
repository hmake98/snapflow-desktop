import Store from "electron-store";

/**
 * Agents are on unless `SNAPFLOW_AGENTS=0` is set when SnapFlow starts.
 * Release gate (docs/specs/README.md, ADR-0008): Anthropic has not confirmed
 * in writing that a distributed app may use a user's subscription.
 */
export function agentsFeatureEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.SNAPFLOW_AGENTS !== "0";
}

interface AgentSettingsSchema {
  /** A `claude` binary the user chose; null means find it automatically. */
  claudePath: string | null;
}

let store: Store<AgentSettingsSchema> | null = null;

function settingsStore(): Store<AgentSettingsSchema> {
  store ??= new Store<AgentSettingsSchema>({
    name: "snapflow-agent-settings",
    defaults: { claudePath: null },
  });
  return store;
}

export const agentSettings = {
  getClaudePath(): string | null {
    const value = settingsStore().get("claudePath");
    return typeof value === "string" && value ? value : null;
  },

  setClaudePath(claudePath: string | null): void {
    settingsStore().set("claudePath", claudePath);
  },
};
