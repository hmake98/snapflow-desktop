import { describe, expect, it, vi } from "vitest";
import { isZohoAccountsServer, ZohoService } from "../../../main/services/zoho";

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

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
  it("refuses to switch to an accounts server that is not Zoho's", () => {
    const service = new ZohoService();
    expect(() => service.setAccountsServer("https://example.com")).toThrow(
      /unrecognised accounts server/
    );
  });

  it("puts the sign-in state into the authorization URL", () => {
    process.env.ZOHO_CLIENT_ID = "client";
    const url = new URL(new ZohoService().getAuthUrl("state-123"));
    expect(url.searchParams.get("state")).toBe("state-123");
  });
});
