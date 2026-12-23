// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubConnectorManager } from "../../../renderer/components/settings/GitHubConnectorManager";
import { ZohoConnectorManager } from "../../../renderer/components/settings/ZohoConnectorManager";

vi.mock("../../../renderer/hooks/useFeatureFlags", () => ({
  useFeatureFlags: () => ({ githubSignIn: true }),
}));

const ok = <T,>(data?: T) => vi.fn(async () => ({ success: true, data }));
let signedIn: () => void;
const onSuccess = vi.fn((callback: () => void) => {
  signedIn = callback;
  return () => {};
});

const connector = (
  type: "github" | "zoho",
  id: string,
  enabled: boolean,
  needsSignIn: boolean
) => ({
  id,
  type,
  name: id,
  enabled,
  needsSignIn,
  config:
    type === "github"
      ? { owner: "acme", repo: id }
      : { portalId: "p", projectId: id },
});

const trackers = [
  {
    type: "github" as const,
    Manager: GitHubConnectorManager,
    start: "githubSignIn" as const,
    notice: "One GitHub connector per workspace",
    choices: [["1"]],
    config: { owner: "acme", repo: "old" },
  },
  {
    type: "zoho" as const,
    Manager: ZohoConnectorManager,
    start: "zohoSignIn" as const,
    notice: "One Zoho connector per workspace",
    choices: [["p"], ["old"]],
    config: {
      portalId: "p",
      portalName: "Portal",
      projectId: "old",
      projectName: "Old",
    },
  },
];

const api = {
  getActiveWorkspaceId: ok("ws"),
  listConnectors: vi.fn(),
  addConnector: ok(),
  onGitHubOAuthSuccess: onSuccess,
  onGitHubOAuthError: () => () => {},
  onZohoOAuthSuccess: onSuccess,
  onZohoOAuthError: () => () => {},
  githubSignIn: ok({ userCode: "ABCD-1234" }),
  getGitHubUser: ok({ login: "sam" }),
  getGitHubRepositories: ok([
    { id: 1, name: "old", full_name: "acme/old", owner: { login: "acme" } },
  ]),
  zohoSignIn: ok(),
  getZohoPortals: ok([{ id: "p", name: "Portal" }]),
  getZohoProjects: ok([{ id_string: "old", name: "Old" }]),
};

let container: HTMLDivElement;
let root: Root;

const buttons = (label: string) =>
  Array.from(container.querySelectorAll("button")).filter(
    (b) => b.textContent === label
  );

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe.each(trackers)(
  "the $type connector settings",
  ({ type, Manager, start, notice, choices, config }) => {
    async function render(...connectors: ReturnType<typeof connector>[]) {
      api.listConnectors.mockResolvedValue({
        success: true,
        data: connectors,
      });
      await act(async () => root.render(<Manager />));
    }

    it("reconnects a disabled connector from its row beside a signed-in one", async () => {
      await render(
        connector(type, "old", false, true),
        connector(type, "new", true, false)
      );

      expect(container.textContent).not.toContain("Sign in again");
      expect(container.textContent).toContain(notice);
      expect(buttons("Reconnect")).toHaveLength(1);

      await act(async () => buttons("Reconnect")[0].click());
      expect(api[start]).toHaveBeenCalledOnce();
      await act(async () => signedIn());
      for (let i = 0; i < choices.length; i++) {
        await choose(container.querySelectorAll("select")[i], choices[i][0]);
      }
      await act(async () => buttons("Save Connector")[0].click());

      expect(api.addConnector).toHaveBeenCalledWith(
        "ws",
        expect.objectContaining({ type, config })
      );
    });

    it.each([
      ["an enabled connector is signed out", [true, true], [true, false]],
      ["no connector is signed in", [false, true], [false, true]],
    ])("asks to sign in again when %s", async (_, first, second) => {
      await render(
        connector(type, "old", first[0], first[1]),
        connector(type, "new", second[0], second[1])
      );

      expect(container.textContent).toContain("Sign in again");
      expect(container.textContent).not.toContain(notice);
    });
  }
);
