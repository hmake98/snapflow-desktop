import fs from "fs/promises";
import os from "os";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isZohoAccountsServer, ZohoService } from "../../../main/services/zoho";

const http = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("axios", () => ({ default: http }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const userApp = () => ({ clientId: "client", clientSecret: "secret" });

describe("isZohoAccountsServer", () => {
  it.each([
    "https://accounts.zoho.com",
    "https://accounts.zoho.eu",
    "https://accounts.zoho.in/",
    "https://accounts.zoho.com.au",
    "https://accounts.zohocloud.ca",
  ])("accepts %s", (url) => {
    expect(isZohoAccountsServer(url)).toBe(true);
  });

  it.each([
    "https://example.com",
    "http://accounts.zoho.com",
    "https://accounts.zoho.com.example.com",
    "https://accounts.zoho.com:8443",
    "https://user@accounts.zoho.com",
    "https://accounts.zoho.com/path",
    "https://accounts.zohoapis.com",
    "not a url",
  ])("rejects %s", (url) => {
    expect(isZohoAccountsServer(url)).toBe(false);
  });
});

describe("ZohoService", () => {
  beforeEach(() => vi.resetAllMocks());

  it("is unavailable until the user enters their own app details", () => {
    expect(new ZohoService(() => null).isConfigured).toBe(false);
    expect(new ZohoService(userApp).isConfigured).toBe(true);
    expect(() => new ZohoService(() => null).getAuthUrl("s")).toThrow(
      /client ID and secret/
    );
  });

  it("refuses to switch to an accounts server that is not Zoho's", () => {
    const service = new ZohoService();
    expect(() => service.setAccountsServer("https://example.com")).toThrow(
      /unrecognised accounts server/
    );
  });

  it("puts the user's client ID and the sign-in state into the authorization URL", () => {
    const url = new URL(new ZohoService(userApp).getAuthUrl("state-123"));
    expect(url.searchParams.get("state")).toBe("state-123");
    expect(url.searchParams.get("client_id")).toBe("client");
  });

  it("signs in with the user's own client secret", async () => {
    http.post.mockResolvedValue({ data: { access_token: "a" } });
    await new ZohoService(userApp).exchangeCodeForTokens("code");
    const body = new URLSearchParams(http.post.mock.calls[0][1]);
    expect(body.get("client_id")).toBe("client");
    expect(body.get("client_secret")).toBe("secret");
  });

  it("attaches a screenshot to a bug as an uploaddoc file", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zoho-"));
    const file = path.join(dir, "shot.png");
    await fs.writeFile(file, Buffer.from([1, 2, 3]));
    http.post.mockResolvedValue({ data: {} });

    await new ZohoService(userApp).attachFile("tok", "p", "j", "b1", file);

    const [url, form, options] = http.post.mock.calls[0];
    expect(url).toBe(
      "https://projectsapi.zoho.com/restapi/portal/p/projects/j/bugs/b1/"
    );
    const upload = (form as FormData).get("uploaddoc") as File;
    expect(upload.name).toBe("shot.png");
    expect(upload.type).toBe("image/png");
    expect(options.headers.Authorization).toBe("Zoho-oauthtoken tok");
    await fs.rm(dir, { recursive: true });
  });

  it("reports an attachment Zoho refused", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zoho-"));
    const file = path.join(dir, "shot.png");
    await fs.writeFile(file, "x");
    http.post.mockRejectedValue(new Error("Request failed with status 400"));

    await expect(
      new ZohoService(userApp).attachFile("tok", "p", "j", "b1", file)
    ).rejects.toThrow(/Failed to attach shot.png/);
    await fs.rm(dir, { recursive: true });
  });
});
