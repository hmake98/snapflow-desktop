import { describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => ({
  eq: vi.fn(async () => ({
    data: null,
    error: { message: "network_error" },
  })),
}));

vi.mock("electron", () => ({ net: {} }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../main/utils/supabase", () => ({
  getSupabase: () => ({ from: () => ({ select: () => query }) }),
  getSupabaseAdmin: () => null,
}));

describe("workspaceService.getUserWorkspaces", () => {
  it("fails, rather than listing nothing, when the query fails", async () => {
    const { workspaceService } =
      await import("../../../main/services/workspace");

    await expect(workspaceService.getUserWorkspaces("user-1")).rejects.toThrow(
      "network_error"
    );
  });
});
