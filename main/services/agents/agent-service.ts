import { agentSettings, agentsFeatureEnabled } from "./agent-settings";
import {
  claudeRuntime,
  type ClaudeRuntime,
  type ClaudeStatus,
} from "./claude-runtime";

export const AGENTS_OFF_MESSAGE = "Agents are turned off in this build.";

/** What the `agent:*` IPC handlers call. Refuses everything while the feature flag is off. */
export class AgentService {
  constructor(
    private readonly runtime: ClaudeRuntime = claudeRuntime,
    private readonly enabled: () => boolean = () => agentsFeatureEnabled()
  ) {}

  get isEnabled(): boolean {
    return this.enabled();
  }

  async status(refresh = false): Promise<ClaudeStatus> {
    this.ensureEnabled();
    return this.runtime.status({ refresh });
  }

  /** A binary the user picked in the main process's file dialog, or null to find it automatically. */
  async useClaudePath(claudePath: string | null): Promise<ClaudeStatus> {
    this.ensureEnabled();
    agentSettings.setClaudePath(claudePath);
    return this.runtime.status({ refresh: true });
  }

  stopAll(): void {
    this.runtime.cancelAll();
  }

  ensureEnabled(): void {
    if (!this.enabled()) throw new Error(AGENTS_OFF_MESSAGE);
  }
}

export const agentService = new AgentService();
