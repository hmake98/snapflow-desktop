import { createPackage } from "@electron/asar";
import { getConfig } from "app-builder-lib/out/util/config/config";
import { spawnSync } from "child_process";
import { randomBytes } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import checkPackaged from "../../scripts/check-packaged";
import publicBuildValues from "../../scripts/public-build-values";

const hasGitleaks = spawnSync("gitleaks", ["version"]).status === 0;

// Generated values in the documented shape of each secret.
const fakeToken = () => `ghp_${randomBytes(18).toString("hex")}`;
const fakeAppwriteKey = () => `standard_${randomBytes(128).toString("hex")}`;
const fakeClientSecret = () => randomBytes(20).toString("hex");

describe.skipIf(!hasGitleaks)("check-packaged.js", { timeout: 30_000 }, () => {
  let dir: string;

  /** Packages `files`, keyed by path. Paths under `app/` go in the archive. */
  const pack = async (files: Record<string, string>) => {
    const resources = path.join(dir, "resources");
    const source = path.join(dir, "source");
    const all = { "app/main.js": "start();\n", ...files };
    for (const [name, content] of Object.entries(all)) {
      const root = name.startsWith("app/") ? source : resources;
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content);
    }
    await createPackage(source, path.join(resources, "app.asar"));
    return resources;
  };

  const check = async (files: Record<string, string>) => {
    const resources = await pack(files);
    await checkPackaged({
      appOutDir: dir,
      packager: { getResourcesDir: () => resources },
    });
  };

  /** Runs the check in its own process, to read what it prints. */
  const report = async (files: Record<string, string>) => {
    const code = "require(process.argv[1]).checkResources(process.argv[2]);";
    const script = path.resolve(__dirname, "../../scripts/check-packaged.js");
    const args = ["-e", code, script, await pack(files)];
    return spawnSync(process.execPath, args, { encoding: "utf-8" });
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "packaged-secrets-test-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("passes an app with public values only", async () => {
    await check({
      "app/main.js": 'const id="Ov23liFAKEFAKEFAKE00";',
      "tray-icon.png": "image",
    });
  });

  it.each([
    ["the main bundle", "app/main.js", () => `const t="${fakeToken()}";`],
    ["a page", "app/_next/chunk.js", () => `const t="${fakeToken()}";`],
    [
      "a line with an allow comment",
      "app/main.js",
      () => `const t="${fakeToken()}"; // gitleaks:allow`,
    ],
    ["a file beside the archive", "notes.txt", fakeToken],
    ["an Appwrite key", "app/main.js", () => `f("${fakeAppwriteKey()}")`],
  ])("stops the build for a planted secret: %s", async (_, file, content) => {
    await expect(check({ [file]: content() })).rejects.toThrow(
      "did not pass the secret check"
    );
  });

  // Paths that gitleaks leaves out by default.
  it.each([
    "app/images/icon.svg",
    "app/package-lock.json",
    "app/fonts/inter.woff2",
    "app/jquery.min.js",
    "app/gitleaks.toml",
    "app/node_modules/dependency/index.js",
    "tray-icon.png",
  ])(
    "stops the build for a planted secret in %s and names it",
    async (file) => {
      const token = fakeToken();
      const result = await report({ [file]: `const t="${token}";` });

      expect(result.status).toBe(1);
      expect(result.stderr).not.toContain(token);
      const reported = /^File: +(.*)$/m.exec(result.stderr)?.[1];
      expect(reported).toBe(
        file.startsWith("app/") ? `app.asar.contents/${file}` : file
      );
    }
  );

  it.each([
    ["app/node_modules/dependency/index.js", 0],
    ["app/main.js", 1],
  ])("guesses from variable names in own code only: %s", async (file, exit) => {
    const line = `const api_key="${fakeClientSecret()}";\n`;

    expect((await report({ [file]: line })).status).toBe(exit);
  });

  it.each(["app/.env", "app/nested/signing.pem", "app-bootstrap.json"])(
    "stops the build for a file that must stay local: %s",
    async (file) => {
      await expect(check({ [file]: "x\n" })).rejects.toThrow(
        "did not pass the secret check"
      );
    }
  );

  it("stops the build when there is no archive to check", () => {
    fs.writeFileSync(path.join(dir, "main.js"), "start();\n");

    expect(() => checkPackaged.checkResources(dir)).toThrow("no app archive");
  });
});

it("is the hook electron-builder runs after packaging", async () => {
  const root = path.resolve(__dirname, "../..");
  const config = await getConfig(root, null, null);

  const hook = await import(path.resolve(root, String(config.afterPack)));

  expect(hook.default).toBe(checkPackaged);
});

describe("public-build-values.js", () => {
  it("returns the public settings and nothing else", () => {
    expect(
      publicBuildValues({
        GITHUB_CLIENT_ID: "Ov23liFAKEFAKEFAKE00",
        APPWRITE_ENDPOINT: "https://fra.cloud.appwrite.io/v1",
        GITHUB_CLIENT_SECRET: "fake",
      })
    ).toEqual({
      GITHUB_CLIENT_ID: "Ov23liFAKEFAKEFAKE00",
      APPWRITE_ENDPOINT: "https://fra.cloud.appwrite.io/v1",
      APPWRITE_PROJECT_ID: "",
    });
  });

  it.each([
    ["GITHUB_CLIENT_ID", "a client secret", fakeClientSecret()],
    ["GITHUB_CLIENT_ID", "a token", fakeToken()],
    ["APPWRITE_PROJECT_ID", "an API key", fakeAppwriteKey()],
    ["APPWRITE_ENDPOINT", "an API key", fakeAppwriteKey()],
    ["APPWRITE_ENDPOINT", "plain http", "http://example.invalid/v1"],
    ["APPWRITE_ENDPOINT", "a password", "https://a:b@example.invalid/v1"],
    ["APPWRITE_ENDPOINT", "a query", "https://example.invalid/v1?key=b"],
  ])("refuses %s holding %s without showing it", (name, _, value) => {
    let message = "";
    try {
      publicBuildValues({ [name]: value });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain(`Build stopped: ${name}`);
    expect(message).not.toContain(value);
  });
});
