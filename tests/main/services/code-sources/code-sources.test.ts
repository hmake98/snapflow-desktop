import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLocalStores,
  mapKeyValue,
} from "../../../../main/data/local-stores";
import { CodeSourceService } from "../../../../main/services/code-sources";
import type {
  CodeSourceProgress,
  Connector,
  Workspace,
} from "../../../../renderer/types";

vi.mock("electron", () => ({ app: {} }));
// The real package loads the Electron binary, which a clean install may not have.
vi.mock("electron-store", () => ({ default: class {} }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

let temp: string;
let home: string;

beforeEach(() => {
  temp = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-sources-"))
  );
  home = path.join(temp, "home");
  fs.mkdirSync(path.join(home, "Library", "SnapFlow"), { recursive: true });
  fs.mkdirSync(path.join(home, "SnapFlow"));
});

afterEach(() => {
  fs.rmSync(temp, { recursive: true, force: true });
});

/** A folder in the home folder, with these files. */
function folder(name: string, files: Record<string, string> = {}): string {
  const dir = path.join(home, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

function git(dir: string, ...args: string[]): void {
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    {
      cwd: dir,
      stdio: "ignore",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: os.devNull,
        GIT_CONFIG_SYSTEM: os.devNull,
      },
    }
  );
}

function repository(dir: string, remote?: string): void {
  git(dir, "init", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "--allow-empty", "-m", "first");
  if (remote) git(dir, "remote", "add", "origin", remote);
}

/** Everything about a folder that a write, rename or delete would change. */
function snapshot(dir: string): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  const visit = (file: string) => {
    const stat = fs.lstatSync(file);
    entries[path.relative(dir, file)] = {
      mode: stat.mode,
      ino: stat.ino,
      size: stat.size,
      modified: stat.mtimeMs,
      changed: stat.ctimeMs,
      text: stat.isFile() ? fs.readFileSync(file, "base64") : undefined,
    };
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(file, name));
    }
  };
  visit(dir);
  return entries;
}

function setup({ enabled = true } = {}) {
  const stores = createLocalStores(mapKeyValue());
  for (const id of ["ws", "other"]) {
    stores.workspaces.put({ id } as Workspace);
  }
  const service = new CodeSourceService(
    () => stores,
    () => ({
      home,
      own: [
        path.join(home, "Library", "SnapFlow"),
        path.join(home, "SnapFlow"),
      ],
    }),
    () => enabled
  );
  const progress: CodeSourceProgress[] = [];
  service.onProgress((event) => progress.push(event));
  /** Adds a folder and waits for the setup that starts in the background. */
  const add = async (dir: string, workspaceId = "ws") => {
    const { id } = await service.addFolder(workspaceId, dir);
    return service.setup(workspaceId, id);
  };
  const connect = (patch: Partial<Connector> = {}) =>
    stores.connectors.put({
      id: "gh",
      workspaceId: "ws",
      type: "github",
      enabled: true,
      config: { owner: "acme", repo: "issues" },
      ...patch,
    } as Connector);
  return { stores, service, progress, add, connect };
}

const WEB_APP = {
  "package.json": JSON.stringify({
    description: "The Acme shop",
    scripts: { lint: "eslint .", "type-check": "tsc", test: "vitest" },
    devDependencies: { typescript: "6" },
  }),
  "package-lock.json": "{}",
  "CLAUDE.md": "Use tabs.",
  "README.md": "# Shop\n\nSells things.",
  "src/index.ts": "export {};",
};

describe("adding a folder", () => {
  it("answers at once, then sets the source up in the background", async () => {
    const { service, progress } = setup();
    const dir = folder("shop", WEB_APP);

    const added = await service.addFolder("ws", dir);
    expect(added).toMatchObject({
      kind: "folder",
      name: "shop",
      path: dir,
      runningStep: "check",
    });
    expect(added.setup).toBeUndefined();

    await vi.waitFor(() => expect(progress.at(-1)?.state).toBe("ready"));
    expect(progress.map(({ state, step }) => `${state}:${step}`)).toEqual([
      "running:check",
      "running:detect",
      "running:read",
      "ready:read",
    ]);
    expect(service.list("ws")).toEqual([
      expect.objectContaining({
        language: "TypeScript",
        packageManager: "npm",
        description: "The Acme shop",
        commands: {
          setup: "npm ci",
          lint: "npm run lint",
          typecheck: "npm run type-check",
          test: "npm run test",
        },
        guides: ["CLAUDE.md", "README.md"],
        setup: { state: "ready", finishedAt: expect.any(String) },
        runningStep: null,
      }),
    ]);
  });

  it("keeps the real path of a linked folder, once per workspace", async () => {
    const { service, add } = setup();
    const dir = folder("shop");
    const link = path.join(home, "link");
    fs.symlinkSync(dir, link, "junction");

    expect((await add(link)).path).toBe(dir);
    await expect(service.addFolder("ws", dir)).rejects.toThrow(
      'already in this workspace as "shop"'
    );
    expect((await add(dir, "other")).path).toBe(dir);
  });

  it("refuses the home folder, a drive root, SnapFlow's data and what holds them", async () => {
    const { service } = setup();
    const linkToHome = path.join(temp, "to-home");
    fs.symlinkSync(home, linkToHome, "junction");
    const inData = folder("SnapFlow/Users");
    const file = path.join(folder("shop", { "a.txt": "a" }), "a.txt");

    const refused: [string, string][] = [
      [home, "home folder"],
      [linkToHome, "home folder"],
      [temp, "holds your home folder"],
      [path.parse(home).root, "top of a drive"],
      [path.join(home, "SnapFlow"), "its own data"],
      [inData, "its own data"],
      [path.join(home, "Library"), "its own data"],
      [file, "not a file"],
      [path.join(home, "missing"), "cannot find this folder"],
      ["relative/folder", "Choose a folder on this computer"],
    ];
    for (const [dir, message] of refused) {
      await expect(service.addFolder("ws", dir), dir).rejects.toThrow(message);
    }
    expect(service.list("ws")).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "refuses another drive attached inside this one's folders",
    async () => {
      await expect(setup().service.addFolder("ws", "/dev")).rejects.toThrow(
        "top of a drive"
      );
    }
  );

  it("needs an existing workspace and agents turned on", async () => {
    const dir = folder("shop");
    await expect(setup().service.addFolder("gone", dir)).rejects.toThrow(
      "Workspace not found"
    );

    const off = setup({ enabled: false }).service;
    await expect(off.addFolder("ws", dir)).rejects.toThrow("turned off");
    expect(() => off.list("ws")).toThrow("turned off");
    expect(() => off.remove("ws", "id")).toThrow("turned off");
    expect(() => off.update("ws", "id", {})).toThrow("turned off");
    await expect(off.setup("ws", "id")).rejects.toThrow("turned off");
    await expect(off.refresh("ws", "id")).rejects.toThrow("turned off");
  });
});

describe("what a folder allows", () => {
  it("is analysis only without git", async () => {
    const { add, connect } = setup();
    connect();
    expect(await add(folder("notes"))).toMatchObject({
      git: false,
      delivery: "analysis-only",
    });
  });

  it("is a branch and a patch without a usable GitHub remote", async () => {
    const { add, connect } = setup();
    connect();
    const local = folder("local", { "a.txt": "a" });
    repository(local);
    const elsewhere = folder("elsewhere", { "a.txt": "a" });
    repository(elsewhere, "https://gitlab.com/acme/shop.git");

    expect(await add(local)).toMatchObject({
      git: true,
      defaultBranch: "main",
      delivery: "patch",
    });
    const other = await add(elsewhere);
    expect(other.delivery).toBe("patch");
    expect(other.repo).toBeUndefined();
  });

  it("is a draft pull request with a GitHub remote and a connector", async () => {
    const { service, stores, add, connect } = setup();
    const dir = folder("shop", { "a.txt": "a" });
    repository(dir, "https://x:ghp_secret@github.com/acme/shop.git");

    expect(await add(dir)).toMatchObject({
      repo: { owner: "acme", name: "shop" },
      delivery: "patch",
    });
    expect(JSON.stringify(stores.codeSources.list())).not.toContain("secret");

    connect({ workspaceId: "other" });
    expect(service.list("ws")[0].delivery).toBe("patch");
    connect({ enabled: false });
    expect(service.list("ws")[0].delivery).toBe("patch");
    connect();
    expect(service.list("ws")[0]).toMatchObject({
      delivery: "draft-pr",
      connectorId: "gh",
    });
    connect({ id: "own", config: { owner: "Acme", repo: "Shop" } });
    expect(service.list("ws")[0].connectorId).toBe("own");
  });

  it("follows a folder inside a repository, and a git worktree", async () => {
    const { add } = setup();
    const root = folder("mono", {
      "pnpm-lock.yaml": "",
      "packages/web/package.json": JSON.stringify({
        scripts: { build: "vite build" },
      }),
    });
    repository(root, "git@github.com:acme/mono.git");
    const worktree = path.join(home, "mono-feature");
    git(root, "worktree", "add", "-b", "feature", worktree);

    expect(await add(path.join(root, "packages", "web"))).toMatchObject({
      git: true,
      gitRoot: root,
      repo: { owner: "acme", name: "mono" },
      packageManager: "pnpm",
      commands: {
        setup: "pnpm install --frozen-lockfile",
        build: "pnpm run build",
      },
    });
    expect(await add(worktree)).toMatchObject({
      git: true,
      defaultBranch: "main",
      repo: { owner: "acme", name: "mono" },
    });
  });

  it("does not take the home folder's own repository for the project's", async () => {
    const { add } = setup();
    repository(home);
    expect((await add(folder("notes"))).git).toBe(false);
  });
});

describe("editing", () => {
  it("keeps the user's edits through a refresh and follows the rest", async () => {
    const { service, add } = setup();
    const dir = folder("shop", WEB_APP);
    const { id } = await add(dir);

    const edited = service.update("ws", id, {
      name: " Shop web ",
      role: "frontend",
      urlPatterns: ["localhost:3000/*", " ", "localhost:3000/*"],
      commands: { test: "npm test -- --run", lint: "" },
    });
    expect(edited).toMatchObject({
      name: "Shop web",
      role: "frontend",
      urlPatterns: ["localhost:3000/*"],
    });

    fs.rmSync(path.join(dir, "package-lock.json"));
    fs.writeFileSync(path.join(dir, "yarn.lock"), "");
    const refreshed = await service.refresh("ws", id);

    expect(refreshed).toMatchObject({
      name: "Shop web",
      role: "frontend",
      packageManager: "yarn",
    });
    expect(refreshed.commands).toEqual({
      setup: "yarn install --frozen-lockfile",
      typecheck: "yarn run type-check",
      test: "npm test -- --run",
    });
  });

  it("refuses values that are not what they should be", async () => {
    const { service, add } = setup();
    const { id, path: dir } = await add(folder("shop"));
    const update = (updates: unknown) => () =>
      service.update("ws", id, updates as never);

    expect(update({ name: " " })).toThrow("name");
    expect(update({ role: "boss" })).toThrow("Unknown role");
    expect(update({ urlPatterns: "x" })).toThrow("list");
    expect(update({ commands: { test: "a\nrm -rf b" } })).toThrow("one line");
    expect(update({ commands: { test: 1 } })).toThrow("text");

    const saved = update({ path: "/", workspaceId: "other", git: true })();
    expect(saved).toMatchObject({ path: dir, workspaceId: "ws", git: false });
  });

  it("keeps an edit made while setup is reading", async () => {
    const { service } = setup();
    const { id } = await service.addFolder("ws", folder("shop", WEB_APP));
    service.update("ws", id, { language: "Elm" });
    expect((await service.setup("ws", id)).language).toBe("Elm");
  });
});

describe("workspaces", () => {
  it("shows and changes a source only through its own workspace", async () => {
    const { service, add } = setup();
    const { id } = await add(folder("shop"));

    expect(service.list("other")).toEqual([]);
    expect(() => service.update("other", id, { name: "x" })).toThrow(
      "not found"
    );
    expect(() => service.remove("other", id)).toThrow("not found");
    await expect(service.refresh("other", id)).rejects.toThrow("not found");
    expect(service.list("ws")).toHaveLength(1);
  });

  it("forgets a deleted workspace's sources only", async () => {
    const { service, add } = setup();
    const dir = folder("shop", WEB_APP);
    await add(dir);
    await add(dir, "other");
    const before = snapshot(dir);

    service.removeWorkspaceSources("ws");

    expect(service.list("ws")).toEqual([]);
    expect(service.list("other")).toHaveLength(1);
    expect(snapshot(dir)).toEqual(before);
  });
});

describe("the user's folder", () => {
  it("is the same after add, edit, refresh and remove", async () => {
    const { service, stores, add } = setup();
    const dir = folder("shop", WEB_APP);
    repository(dir, "https://github.com/acme/shop.git");
    fs.writeFileSync(path.join(dir, "src", "index.ts"), "unsaved work");
    fs.symlinkSync("CLAUDE.md", path.join(dir, "AGENTS.md"));
    const before = snapshot(dir);

    const { id, guides } = await add(dir);
    expect(guides).toEqual(["CLAUDE.md", "AGENTS.md", "README.md"]);
    service.update("ws", id, { name: "Shop", commands: { test: "make t" } });
    await service.refresh("ws", id);
    expect(snapshot(dir)).toEqual(before);

    service.remove("ws", id);

    expect(stores.codeSources.list()).toEqual([]);
    expect(snapshot(dir)).toEqual(before);
  });

  it("is not put back on the list by a setup that outlives its removal", async () => {
    const { service, progress } = setup();
    const { id } = await service.addFolder("ws", folder("shop"));
    const running = service.setup("ws", id);
    service.remove("ws", id);

    await expect(running).rejects.toThrow("not found");
    expect(service.list("ws")).toEqual([]);
    expect(progress.some(({ state }) => state === "ready")).toBe(false);
  });

  it("says when it has gone, keeps what was known, and recovers", async () => {
    const { service, progress, add } = setup();
    const dir = folder("shop", WEB_APP);
    const { id } = await add(dir);
    const moved = path.join(home, "moved");
    fs.renameSync(dir, moved);

    await expect(service.refresh("ws", id)).rejects.toThrow(
      "cannot find this folder"
    );
    expect(progress.at(-1)).toMatchObject({ state: "error", step: "check" });
    expect(service.list("ws")[0]).toMatchObject({
      language: "TypeScript",
      setup: {
        state: "error",
        error: expect.stringContaining("cannot find this folder"),
      },
    });

    fs.symlinkSync(moved, dir, "junction");
    await expect(service.refresh("ws", id)).rejects.toThrow("different place");

    fs.unlinkSync(dir);
    fs.renameSync(moved, dir);
    const recovered = await service.refresh("ws", id);
    expect(recovered.setup).toMatchObject({ state: "ready" });
    expect(recovered.setup).not.toHaveProperty("error");
  });
});
