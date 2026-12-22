// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SignInPage from "../../../renderer/pages/sign-in";
import { useStore } from "../../../renderer/store/useStore";
import type { AccountState } from "../../../renderer/types";

vi.mock("next/head", () => ({ default: () => null }));

const state = (changes: Partial<AccountState> = {}): AccountState => ({
  status: "signed-out",
  name: "",
  email: "",
  resetReady: false,
  ...changes,
});

const api = {
  signIn: vi.fn(),
  signUp: vi.fn(),
  signInWithGitHub: vi.fn(),
  resendVerification: vi.fn(),
  refreshAccount: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  signOut: vi.fn(),
  onAccountError: (callback: (message: string) => void) => {
    reportError = callback;
    return () => {};
  },
};
let reportError: (message: string) => void = () => {};
let root: Root;

const text = () => document.body.textContent ?? "";
const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[name="${name}"]`);

async function type(name: string, value: string) {
  const input = field(name)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent === label
  );
  await act(async () => button!.click());
}

async function open(account: AccountState) {
  useStore.setState({ account });
  await act(async () => root.render(<SignInPage />));
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("the sign-in screen", () => {
  it("shows why a sign-in was refused", async () => {
    api.signIn.mockResolvedValue({
      success: false,
      error: "Wrong email or password.",
    });
    await open(state());

    await type("email", "sam@x.test");
    await type("password", "nope nope");
    await press("Sign in");

    expect(api.signIn).toHaveBeenCalledWith("sam@x.test", "nope nope");
    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "Wrong email or password."
    );
  });

  it("moves from sign-up to the check-your-email step", async () => {
    api.signUp.mockResolvedValue({
      success: true,
      data: state({ status: "unverified", email: "ada@x.test" }),
    });
    await open(state());

    await press("Create an account");
    await type("name", "Ada");
    await type("email", "ada@x.test");
    await type("password", "long enough");
    await press("Create account");

    expect(text()).toContain("Check your email");
    expect(text()).toContain("ada@x.test");
    expect(field("password")).toBeNull();
  });

  it("sends the verification email again", async () => {
    const unverified = state({ status: "unverified", email: "ada@x.test" });
    api.resendVerification.mockResolvedValue({
      success: true,
      data: unverified,
    });
    await open(unverified);

    await press("Send the email again");

    expect(api.resendVerification).toHaveBeenCalledOnce();
    expect(text()).toContain("A new link is on its way.");
  });

  it("says so when the link has not been used yet", async () => {
    const unverified = state({ status: "unverified", email: "ada@x.test" });
    api.refreshAccount.mockResolvedValue({ success: true, data: unverified });
    await open(unverified);

    await press("I have opened the link");

    expect(text()).toContain("not confirmed yet");
    expect(text()).toContain("Check your email");
  });

  it("asks for a reset link, then for the new password once it is opened", async () => {
    api.requestPasswordReset.mockResolvedValue({ success: true });
    api.resetPassword.mockResolvedValue({ success: true, data: state() });
    await open(state());

    await press("Forgot password?");
    await type("email", "sam@x.test");
    await press("Send reset link");
    expect(text()).toContain("If sam@x.test has an account");

    await act(async () =>
      useStore.setState({ account: state({ resetReady: true }) })
    );
    expect(text()).not.toContain("has an account");
    await type("password", "brand new one");
    await press("Change password");

    expect(api.resetPassword).toHaveBeenCalledWith("brand new one");
    expect(text()).toContain("Your password is changed.");
    expect(text()).toContain("Sign in to SnapFlow");
    expect(field("password")?.value).toBe("");
  });

  it("starts GitHub sign-in and shows a problem reported later", async () => {
    api.signInWithGitHub.mockResolvedValue({ success: true });
    await open(state());

    await press("Continue with GitHub");
    expect(text()).toContain("in your browser");

    await act(async () => reportError("GitHub sign-in was cancelled."));
    expect(text()).toContain("GitHub sign-in was cancelled.");
    expect(text()).not.toContain("in your browser");
  });
});
