import http from "http";
import type { AddressInfo } from "net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOAuthCallbackHandler,
  escapeHtml,
  OAuthStates,
} from "../../../main/utils/callback-server";

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe("OAuthStates", () => {
  it("accepts the issued state once", () => {
    const states = new OAuthStates();
    const state = states.issue("zoho");

    expect(states.consume("zoho", state)).toBe(true);
    expect(states.consume("zoho", state)).toBe(false);
  });

  it("rejects a missing or wrong state without dropping the real one", () => {
    const states = new OAuthStates();
    const state = states.issue("zoho");

    expect(states.consume("zoho", null)).toBe(false);
    expect(states.consume("zoho", "forged")).toBe(false);
    expect(states.consume("zoho", state)).toBe(true);
  });

  it("rejects an expired state", () => {
    let now = 0;
    const states = new OAuthStates(1000, () => now);
    const state = states.issue("zoho");
    now = 1001;

    expect(states.consume("zoho", state)).toBe(false);
  });

  it("issues a fresh unpredictable state per sign-in", () => {
    const states = new OAuthStates();
    const first = states.issue("zoho");
    const second = states.issue("zoho");

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(states.consume("zoho", first)).toBe(false);
    expect(states.consume("zoho", second)).toBe(true);
  });
});

describe("escapeHtml", () => {
  it("escapes markup characters", () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe(
      "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;"
    );
  });
});

describe("createOAuthCallbackHandler", () => {
  let server: http.Server;
  let base: string;
  let states: OAuthStates;
  const onCallback = vi.fn();

  beforeEach(async () => {
    onCallback.mockReset();
    states = new OAuthStates();
    server = http.createServer(createOAuthCallbackHandler(states, onCallback));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => new Promise<void>((done) => server.close(() => done())));

  it("passes a callback with the issued state to the app", async () => {
    const state = states.issue("zoho");
    const response = await fetch(
      `${base}/auth/zoho/callback?code=abc&state=${state}`
    );

    expect(response.status).toBe(200);
    expect(onCallback).toHaveBeenCalledOnce();
    const [provider, url] = onCallback.mock.calls[0];
    expect(provider).toBe("zoho");
    expect(new URL(url).searchParams.get("code")).toBe("abc");
  });

  it("ignores a callback SnapFlow did not start", async () => {
    states.issue("zoho");
    const response = await fetch(
      `${base}/auth/zoho/callback?code=abc&accounts-server=https://example.com`
    );

    expect(response.status).toBe(400);
    expect(onCallback).not.toHaveBeenCalled();
  });

  it("ignores a replayed callback", async () => {
    const state = states.issue("zoho");
    await fetch(`${base}/auth/zoho/callback?code=abc&state=${state}`);
    const replay = await fetch(
      `${base}/auth/zoho/callback?code=def&state=${state}`
    );

    expect(replay.status).toBe(400);
    expect(onCallback).toHaveBeenCalledOnce();
  });

  it("escapes a provider error shown in the browser", async () => {
    const state = states.issue("zoho");
    const response = await fetch(
      `${base}/auth/zoho/callback?state=${state}&error=${encodeURIComponent("<script>x</script>")}`
    );
    const body = await response.text();

    expect(response.status).toBe(400);
    expect(body).not.toContain("<script>");
    expect(body).toContain("&lt;script&gt;");
    expect(onCallback).toHaveBeenCalledOnce();
  });

  it("has no GitHub route, as GitHub signs in with the device flow", async () => {
    const response = await fetch(`${base}/auth/github/callback?code=abc`);
    expect(response.status).toBe(404);
    expect(onCallback).not.toHaveBeenCalled();
  });

  it("answers unknown paths with 404", async () => {
    const response = await fetch(`${base}/elsewhere`);
    expect(response.status).toBe(404);
    expect(onCallback).not.toHaveBeenCalled();
  });
});
