import Store from "electron-store";

/**
 * Agents are off unless `SNAPFLOW_AGENTS=1` is set when SnapFlow starts.
 * Nothing in the app turns this on: a public release must not, until
 * Anthropic confirms in writing that it may use a user's subscription
 * (release gate, docs/specs/README.md).
 */
export function agentsFeatureEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.SNAPFLOW_AGENTS === "1";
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
