import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENTS_OFF_MESSAGE,
  AgentService,
} from "../../../../main/services/agents/agent-service";
import {
  agentSettings,
  agentsFeatureEnabled,
} from "../../../../main/services/agents/agent-settings";
import type { ClaudeRuntime } from "../../../../main/services/agents/claude-runtime";

const saved = vi.hoisted(() => new Map<string, unknown>());

vi.mock("electron-store", () => ({
  default: class {
    get(key: string) {
      return saved.get(key);
    }
    set(key: string, value: unknown) {
      saved.set(key, value);
    }
  },
}));

function fakeRuntime(): ClaudeRuntime {
  return {
    status: vi.fn(async () => ({ state: "ready" }) as never),
    start: vi.fn(),
    cancelAll: vi.fn(),
  };
}

describe("the agents feature flag", () => {
  it("is off unless SNAPFLOW_AGENTS=1", () => {
    expect(agentsFeatureEnabled({})).toBe(false);
    expect(agentsFeatureEnabled({ SNAPFLOW_AGENTS: "true" })).toBe(false);
    expect(agentsFeatureEnabled({ SNAPFLOW_AGENTS: "1" })).toBe(true);
  });
});

describe("AgentService", () => {
  beforeEach(() => saved.clear());

  it("refuses to check Claude Code while agents are off", async () => {
    const runtime = fakeRuntime();
    const service = new AgentService(runtime, () => false);

    expect(service.isEnabled).toBe(false);
    await expect(service.status()).rejects.toThrow(AGENTS_OFF_MESSAGE);
    await expect(service.useClaudePath("/bin/claude")).rejects.toThrow(
      AGENTS_OFF_MESSAGE
    );
    expect(runtime.status).not.toHaveBeenCalled();
    expect(agentSettings.getClaudePath()).toBeNull();
  });

  it("checks Claude Code again on request", async () => {
    const runtime = fakeRuntime();
    const service = new AgentService(runtime, () => true);

    await service.status(true);

    expect(runtime.status).toHaveBeenCalledWith({ refresh: true });
  });

  it("remembers a chosen program, then finds it automatically again", async () => {
    const runtime = fakeRuntime();
    const service = new AgentService(runtime, () => true);

    await service.useClaudePath("/opt/claude");
    expect(agentSettings.getClaudePath()).toBe("/opt/claude");
    expect(runtime.status).toHaveBeenLastCalledWith({ refresh: true });

    await service.useClaudePath(null);
    expect(agentSettings.getClaudePath()).toBeNull();
  });

  it("stops every Claude Code process, even with agents off", () => {
    const runtime = fakeRuntime();

    new AgentService(runtime, () => false).stopAll();

    expect(runtime.cancelAll).toHaveBeenCalled();
  });
});
