import { beforeAll, describe, expect, it, vi } from "vitest";

const exposed = vi.hoisted(() => ({}) as Record<string, any>);
const ipc = vi.hoisted(() => ({
  send: vi.fn(),
  on: vi.fn(),
  invoke: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown) => {
      exposed[key] = value;
    },
  },
  ipcRenderer: ipc,
}));

beforeAll(async () => {
  await import("../../main/preload");
});

describe("the IPC bridge the app window gets", () => {
  it("passes on the channels the window uses", () => {
    exposed.ipc.send("route:change", "/home");
    const stop = exposed.ipc.on("session:status", vi.fn());
    stop();

    expect(ipc.send).toHaveBeenCalledWith("route:change", "/home");
    expect(ipc.on).toHaveBeenCalledWith("session:status", expect.any(Function));
    expect(ipc.removeListener).toHaveBeenCalled();
  });

  it("refuses any other channel", () => {
    expect(() => exposed.ipc.send("issue:delete", {})).toThrow(
      "IPC channel not allowed"
    );
    expect(() => exposed.ipc.on("github-oauth-success", vi.fn())).toThrow(
      "IPC channel not allowed"
    );
    expect(exposed.ipc.invoke).toBeUndefined();
    expect(ipc.send).not.toHaveBeenCalledWith("issue:delete", {});
  });
});

describe("the Claude Code methods the app window gets", () => {
  it("only names an agent channel, never a program to run", () => {
    exposed.api.getClaudeStatus(true);
    exposed.api.chooseClaudePath();
    exposed.api.findClaudeAutomatically();

    expect(ipc.invoke).toHaveBeenCalledWith("agent:status", { refresh: true });
    expect(ipc.invoke).toHaveBeenCalledWith("agent:choose-claude-path");
    expect(ipc.invoke).toHaveBeenCalledWith("agent:find-claude-automatically");
  });
});

describe("the analysis methods the app window gets", () => {
  it("names only a Snap and its Workspace", () => {
    exposed.api.analyzeSnap("SF-1", "ws-1");
    exposed.api.listAnalyses("SF-1", "ws-1");
    exposed.api.cancelAnalysis("SF-1", "ws-1");

    expect(ipc.invoke).toHaveBeenCalledWith("agent:analyze", {
      snapId: "SF-1",
      workspaceId: "ws-1",
    });
    expect(ipc.invoke).toHaveBeenCalledWith("agent:list-analyses", {
      snapId: "SF-1",
      workspaceId: "ws-1",
    });
    expect(ipc.invoke).toHaveBeenCalledWith("agent:cancel-analysis", {
      snapId: "SF-1",
      workspaceId: "ws-1",
    });
  });
});
