import { beforeEach, describe, expect, it } from "vitest";
import { useStore } from "../../../renderer/store/useStore";
import type { Issue, User, Workspace } from "../../../renderer/types";

const initialState = useStore.getState();

const issue = (id: string, title = id) => ({ id, title }) as Issue;
const state = () => useStore.getState();

describe("useStore", () => {
  beforeEach(() => useStore.setState(initialState, true));

  it("puts a new snap first", () => {
    state().setIssues([issue("older")]);

    state().addIssue(issue("newer"));

    expect(state().issues.map((i) => i.id)).toEqual(["newer", "older"]);
  });

  it("updates only the matching snap", () => {
    state().setIssues([issue("a"), issue("b")]);

    state().updateIssue("b", { title: "Renamed" });

    expect(state().issues.map((i) => i.title)).toEqual(["a", "Renamed"]);
  });

  it("removes only the matching snap", () => {
    state().setIssues([issue("a"), issue("b")]);

    state().deleteIssue("a");

    expect(state().issues.map((i) => i.id)).toEqual(["b"]);
  });

  it("queues operations and removes them one at a time", () => {
    state().addToSyncQueue({ type: "syncIssue", params: { issueId: "a" } });
    state().addToSyncQueue({
      type: "syncIssueToZoho",
      params: { issueId: "b" },
    });
    const [first, second] = state().syncQueue;

    expect(first.id).not.toBe(second.id);
    state().removeFromSyncQueue(first.id);
    expect(state().syncQueue).toEqual([second]);
  });

  it("clears the user's data on reset and keeps the network status", () => {
    state().setUser({ id: "user-a" } as User);
    state().setActiveWorkspace({ id: "ws-1" } as Workspace);
    state().setIssues([issue("a")]);
    state().addToSyncQueue({ type: "syncIssue", params: { issueId: "a" } });
    state().setIsOnline(false);

    state().resetStore();

    expect(state()).toMatchObject({
      user: null,
      activeWorkspace: null,
      issues: [],
      syncQueue: [],
      isOnline: false,
    });
  });
});
