import fs from "fs";
import os from "os";
import path from "path";
import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanLogFiles,
  withoutCredentials,
} from "../../../main/utils/log-redaction";

vi.mock("electron-log", () => ({ default: { warn: vi.fn() } }));

const TOKEN = "fakeAccess1234567890";
const APP_SECRET = "fakeAppSecret1234567890";

function requestError() {
  const config = {
    url: "https://api.example.test/repos",
    headers: new AxiosHeaders({ Authorization: `Bearer ${TOKEN}` }),
    data: `client_secret=${APP_SECRET}&refresh_token=${TOKEN}`,
  };
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", config, {}, {
    status: 401,
    data: { message: "Bad credentials", access_token: TOKEN },
    headers: {},
    config,
    statusText: "",
  } as any);
}

const written = (value: unknown) => JSON.stringify(withoutCredentials(value));

describe("what is logged", () => {
  it("keeps a request error's cause but not its credentials", () => {
    const text = written(new Error("Sync failed", { cause: requestError() }));

    expect(text).toContain("Sync failed");
    expect(text).toContain("Request failed");
    expect(text).toContain("401");
    expect(text).toContain("Bad credentials");
    expect(text).not.toMatch(/fakeAccess|fakeAppSecret/);
  });

  it("hides credentials in objects, JSON and text", () => {
    for (const value of [
      { access_token: TOKEN, nested: [{ clientSecret: APP_SECRET }] },
      JSON.stringify({ refresh_token: TOKEN }),
      `Authorization: Zoho-oauthtoken ${TOKEN}`,
    ]) {
      expect(written(value)).not.toMatch(/fakeAccess|fakeAppSecret/);
    }
  });

  it("leaves ordinary values readable", () => {
    expect(withoutCredentials("Capture saved")).toBe("Capture saved");
    expect(withoutCredentials({ count: 2, ok: true })).toEqual({
      count: 2,
      ok: true,
    });
  });
});

describe("log files from earlier versions", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-logs-"));
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  it("lose their credentials and keep the rest", () => {
    const file = path.join(directory, "main.old.log");
    fs.writeFileSync(
      file,
      `[error] Sync failed\n      Authorization: 'Bearer ${TOKEN}',\n    data: 'client_secret=${APP_SECRET}&refresh_token=${TOKEN}',\n  _header: 'GET / HTTP/1.1\\r\\nAuthorization: Zoho-oauthtoken ${TOKEN}\\r\\nCookie: a_session_p1=${TOKEN}; b=${TOKEN}\\r\\n'\n[info] Next line\n`
    );

    cleanLogFiles(directory);

    const text = fs.readFileSync(file, "utf8");
    expect(text).not.toMatch(/fakeAccess|fakeAppSecret/);
    expect(text).toContain("[error] Sync failed");
    expect(text).toContain("[info] Next line");
  });
});
