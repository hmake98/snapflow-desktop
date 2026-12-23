import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectProject,
  readGuides,
} from "../../../../main/services/code-sources/detect";
import { parseGitHubRemote } from "../../../../main/services/code-sources/git-info";

let temp: string;
let dir: string;

beforeEach(() => {
  temp = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-detect-"))
  );
  dir = path.join(temp, "source");
  fs.mkdirSync(dir);
});

afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

function write(files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), text);
  }
}

const detect = () => detectProject(dir, dir);

describe("the package manager of a Node project", () => {
  const cases: [string, Record<string, string>, string, string][] = [
    ["no lockfile", {}, "npm", "npm install"],
    ["npm", { "package-lock.json": "" }, "npm", "npm ci"],
    [
      "pnpm",
      { "pnpm-lock.yaml": "" },
      "pnpm",
      "pnpm install --frozen-lockfile",
    ],
    ["yarn 1", { "yarn.lock": "" }, "yarn", "yarn install --frozen-lockfile"],
    [
      "yarn 4",
      { "yarn.lock": "", ".yarnrc.yml": "" },
      "yarn",
      "yarn install --immutable",
    ],
    ["bun", { "bun.lock": "" }, "bun", "bun install --frozen-lockfile"],
  ];
  it.each(cases)("%s", async (_name, files, manager, setup) => {
    write({ "package.json": "{}", ...files });
    expect(await detect()).toEqual({
      language: "JavaScript",
      packageManager: manager,
      commands: { setup },
    });
  });

  it("prefers the packageManager field over a leftover lockfile", async () => {
    write({
      "package.json": JSON.stringify({ packageManager: "pnpm@10.1.0" }),
      "package-lock.json": "",
    });
    expect(await detect()).toMatchObject({
      packageManager: "pnpm",
      commands: { setup: "pnpm install" },
    });
  });
});

describe("commands", () => {
  it.each([
    [
      "an isort profile named black",
      '[tool.ruff]\n[tool.isort]\nprofile = "black"',
    ],
    ["a comment naming Black", "[tool.ruff.format]\n# Same as Black.\n"],
    [
      "a lint rule comment naming pytest",
      '[tool.ruff.lint]\nselect = [\n  "PT", # flake8-pytest-style\n]',
    ],
  ])("takes no tool from %s", async (_name, pyproject) => {
    write({ "pyproject.toml": pyproject });
    expect((await detect()).commands).toEqual({
      setup: "pip install -e .",
      format: "ruff format .",
      lint: "ruff check .",
    });
  });

  it.each([
    [
      "project dependencies",
      "pyproject.toml",
      '[project]\ndependencies = [\n  "uvicorn[standard]",\n  "black>=24",\n]',
    ],
    [
      "a Poetry table",
      "pyproject.toml",
      '[tool.poetry.group.dev.dependencies]\nblack = "^24"',
    ],
    ["a requirements file", "requirements.txt", "black==24.1.0  # pinned"],
    ["setup.cfg", "setup.cfg", "[options.extras_require]\ndev =\n    black"],
  ])("finds a dependency in %s", async (_name, file, text) => {
    write({ "pyproject.toml": "[tool.ruff]", [file]: `${text}\n[tool.ruff]` });
    expect((await detect()).commands.format).toBe("black .");
  });

  it("takes Ruby tools from gem lines, not comments", async () => {
    write({ Gemfile: '# gem "rubocop"\ngem "rspec-rails"\n' });
    expect((await detect()).commands).toEqual({
      setup: "bundle install",
      test: "bundle exec rspec",
    });
  });

  it("skips the failing test script that npm init writes", async () => {
    write({
      "package.json": JSON.stringify({
        scripts: { test: 'echo "Error: no test specified" && exit 1' },
      }),
    });
    expect((await detect()).commands.test).toBeUndefined();
  });

  it("reads Python tools and runs them through the project's manager", async () => {
    write({
      "pyproject.toml": '[dependency-groups]\ndev = ["pytest", "ruff", "mypy"]',
      "uv.lock": "",
    });
    expect(await detect()).toEqual({
      language: "Python",
      packageManager: "uv",
      commands: {
        setup: "uv sync",
        format: "uv run ruff format .",
        lint: "uv run ruff check .",
        typecheck: "uv run mypy .",
        test: "uv run pytest",
      },
    });
  });

  it.each([
    ["go.mod", "Go", "go test ./..."],
    ["Cargo.toml", "Rust", "cargo test"],
    ["pom.xml", "Java", "mvn test"],
    ["build.gradle.kts", "Java", "gradle test"],
    ["Shop.sln", "C#", "dotnet test"],
    ["composer.json", "PHP", undefined],
    ["Gemfile", "Ruby", undefined],
  ])("%s means %s", async (manifest, language, test) => {
    write({ [manifest]: "", "package.json": "{}" });
    const found = await detect();
    expect(found.language).toBe(language);
    expect(found.commands.test).toBe(test);
  });

  it("fills gaps from a Makefile without replacing what manifests name", async () => {
    write({
      "go.mod": "",
      Makefile:
        "build := x\ntypecheck: deps\n\tgo vet\ntest:\n\tgo test\ninstall:\n\ttrue\n",
    });
    const { commands } = await detect();
    expect(commands.typecheck).toBe("make typecheck");
    expect(commands.test).toBe("go test ./...");
  });

  it("finds nothing in a folder without manifests, or with broken ones", async () => {
    expect(await detect()).toEqual({ commands: {} });
    write({ "package.json": "{ not json" });
    expect(await detect()).toMatchObject({ language: "JavaScript" });
  });
});

describe("guides", () => {
  it("takes the description from the README's first plain paragraph", async () => {
    write({
      "README.md":
        "<!-- note -->\n# Shop\n\n[![CI](x)](y)\n\nSells **things** to\n[people](https://example.com).\n\nMore.",
    });
    expect(await readGuides(dir)).toEqual({
      guides: ["README.md"],
      description: "Sells things to people.",
    });
  });

  it.each([
    [
      "keeps underscores inside identifiers",
      "API for the user_service and `__init__`, _not_ __legacy__ *code*.",
      "API for the user_service and __init__, not legacy code.",
    ],
    [
      "skips setext headings",
      "Shop\n====\n\nAbout\n-----\nSells things.",
      "Sells things.",
    ],
    [
      "skips YAML front matter",
      "---\ntitle: Shop\n\ntags: [a]\n---\n\nSells things.",
      "Sells things.",
    ],
    [
      "skips fenced code",
      "# Shop\n\n## Install\n\n```bash\nnpm install\n\nnpm start\n```\n\nSells things.",
      "Sells things.",
    ],
    ["takes nothing from an unclosed fence", "~~~\nnpm install", undefined],
  ])("%s", async (_name, readme, description) => {
    write({ "README.md": readme });
    expect((await readGuides(dir)).description).toBe(description);
  });

  it("does not follow a link out of the source", async () => {
    fs.writeFileSync(path.join(temp, "secret.md"), "Private notes.");
    fs.symlinkSync(path.join(temp, "secret.md"), path.join(dir, "README.md"));
    expect(await readGuides(dir)).toEqual({
      guides: [],
      description: undefined,
    });
  });

  it.skipIf(process.platform === "win32")(
    "is not held up by a named pipe",
    async () => {
      execFileSync("mkfifo", [path.join(dir, "README.md")]);
      expect((await readGuides(dir)).guides).toEqual([]);
    }
  );

  it("stays quick on text built to slow it down", async () => {
    write({ "README.md": "<!--[".repeat(200_000) });
    const start = Date.now();
    await readGuides(dir);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe("a package inside a repository", () => {
  it("prefers its own lockfile to the pin and lockfile at the top", async () => {
    fs.writeFileSync(path.join(temp, "yarn.lock"), "");
    fs.writeFileSync(
      path.join(temp, "package.json"),
      JSON.stringify({ packageManager: "yarn@4.1.0" })
    );
    write({ "package.json": "{}", "package-lock.json": "" });
    expect(await detectProject(dir, temp)).toMatchObject({
      packageManager: "npm",
      commands: { setup: "npm ci" },
    });
  });

  it("reads the lockfile at the top, but follows no link to a sibling", async () => {
    const sibling = path.join(temp, "private");
    fs.mkdirSync(sibling);
    fs.writeFileSync(path.join(sibling, "README.md"), "Private notes.");
    fs.writeFileSync(
      path.join(sibling, "package.json"),
      JSON.stringify({ scripts: { test: "vitest" } })
    );
    fs.writeFileSync(path.join(temp, "pnpm-lock.yaml"), "");
    for (const name of ["README.md", "package.json"]) {
      fs.symlinkSync(path.join(sibling, name), path.join(dir, name));
    }

    expect(await detectProject(dir, temp)).toEqual({
      language: "JavaScript",
      packageManager: "pnpm",
      commands: { setup: "pnpm install --frozen-lockfile" },
    });
    expect(await readGuides(dir)).toEqual({
      guides: [],
      description: undefined,
    });
  });
});

describe("GitHub remotes", () => {
  it.each([
    "https://github.com/acme/shop.web.git",
    "https://github.com/acme/shop.web/",
    "https://token@github.com/acme/shop.web",
    "git@github.com:acme/shop.web.git",
    "ssh://git@github.com/acme/shop.web.git",
    "ssh://git@ssh.github.com:443/acme/shop.web.git",
  ])("%s", (url) => {
    expect(parseGitHubRemote(url)).toEqual({ owner: "acme", name: "shop.web" });
  });

  it.each([
    "https://gitlab.com/acme/shop",
    "https://github.com.example.com/acme/shop",
    "https://example.com/github.com/acme/shop",
    "/srv/git/shop.git",
  ])("not %s", (url) => {
    expect(parseGitHubRemote(url)).toBeUndefined();
  });
});
