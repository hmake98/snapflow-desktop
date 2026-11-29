import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubService, type DeviceCode } from "../../../main/services/github";
import { githubClientId } from "../../../main/utils/dev-env";

const http = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock("axios", () => ({ default: http }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const code: DeviceCode = {
  deviceCode: "dev",
  userCode: "ABCD-1234",
  verificationUri: "https://github.com/login/device",
  expiresIn: 60,
  interval: 5,
};

function service(clientId: string | null = "public-client-id") {
  let now = 0;
  const slept: number[] = [];
  const github = new GitHubService(
    () => clientId ?? undefined,
    async (ms) => {
      slept.push(ms);
      now += ms;
    },
    () => now
  );
  return { github, slept };
}

describe("GitHub device sign-in", () => {
  beforeEach(() => vi.resetAllMocks());

  it("asks only for the public client ID, never a secret", async () => {
    http.post.mockResolvedValue({
      data: {
        device_code: "dev",
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
      },
    });

    const result = await service().github.startDeviceFlow();

    expect(result.userCode).toBe("ABCD-1234");
    const [url, body] = http.post.mock.calls[0];
    expect(url).toBe("https://github.com/login/device/code");
    expect(body).toEqual({
      client_id: "public-client-id",
      scope: "repo read:user",
    });
  });

  it("is offered only when the build has a client ID", async () => {
    expect(service(null).github.canSignIn).toBe(false);
    await expect(service(null).github.startDeviceFlow()).rejects.toThrow(
      /Paste a personal access token instead/
    );
  });

  it("waits while the code is pending, slows down when asked, then returns the token", async () => {
    http.post
      .mockResolvedValueOnce({ data: { error: "authorization_pending" } })
      .mockResolvedValueOnce({ data: { error: "slow_down" } })
      .mockResolvedValueOnce({ data: { access_token: "gho_token" } });
    const { github, slept } = service();

    await expect(github.waitForDeviceToken(code)).resolves.toBe("gho_token");
    expect(slept).toEqual([5000, 5000, 10000]);
    expect(http.post.mock.calls[0][1]).toEqual({
      client_id: "public-client-id",
      device_code: "dev",
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
  });

  it("reports a declined or expired sign-in", async () => {
    http.post.mockResolvedValueOnce({ data: { error: "access_denied" } });
    await expect(service().github.waitForDeviceToken(code)).rejects.toThrow(
      "GitHub sign-in was declined"
    );

    http.post.mockResolvedValue({ data: { error: "authorization_pending" } });
    await expect(service().github.waitForDeviceToken(code)).rejects.toThrow(
      "The GitHub sign-in code expired"
    );
  });

  it("stops waiting once the sign-in is abandoned", async () => {
    await expect(
      service().github.waitForDeviceToken(code, () => true)
    ).rejects.toThrow("GitHub sign-in was cancelled");
    expect(http.post).not.toHaveBeenCalled();
  });
});

describe("the GitHub client ID", () => {
  it("prefers the runtime environment over the one built in", () => {
    expect(githubClientId({ GITHUB_CLIENT_ID: "from-env" }, "built-in")).toBe(
      "from-env"
    );
  });

  it("falls back to the built-in ID when the environment has none", () => {
    expect(githubClientId({}, "built-in")).toBe("built-in");
  });

  it("offers no device sign-in when neither is set", () => {
    expect(githubClientId({ GITHUB_CLIENT_ID: "" }, "")).toBeUndefined();
    expect(new GitHubService(() => githubClientId({}, "")).canSignIn).toBe(
      false
    );
  });
});
