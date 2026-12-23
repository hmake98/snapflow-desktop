import fs from "fs/promises";
import path from "path";
import type {
  CodeSourceCommand,
  CodeSourceCommands,
  CodeSourceDetails,
} from "../../../renderer/types";
import { readTextInside } from "./read-text";

const GUIDES = ["CLAUDE.md", "AGENTS.md"];
const README = /^readme(\.(md|markdown|rst|txt))?$/i;
const MAX_DESCRIPTION = 240;
/** Enough of a README for its opening paragraph. */
const README_OPENING = 8000;
const STARTS_WITH_WORD = new RegExp("^[\\p{L}\\p{N}]", "u");
const FRONT_MATTER =
  /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FENCED_CODE =
  /^[ \t]*(`{3,}(?=[^`\n]*$)|~{3,})[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*\r?$|(?![\s\S]))/gm;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const STARRED = /(\*{1,3})(?=[^\s*])(.*?[^\s*])\1/g;
/** Underscores inside a word, or around a code span's name, are not emphasis. */
const UNDERSCORED = new RegExp(
  "(?<![\\p{L}\\p{N}_`])(_{1,3})(?=[^\\s_])(.*?[^\\s_])\\1(?![\\p{L}\\p{N}_`])",
  "gu"
);

/** The files of one folder: names at its top, and text that stays inside it. */
interface SourceFiles {
  has(name: string): boolean;
  find(pattern: RegExp): string | undefined;
  read(name: string): Promise<string>;
}

type Detected = Omit<CodeSourceDetails, "description">;

async function sourceFiles(dir: string): Promise<SourceFiles> {
  const names = (await fs.readdir(dir)).sort();
  return {
    has: (name) => names.includes(name),
    find: (pattern) => names.find((name) => pattern.test(name)),
    read: async (name) =>
      names.includes(name)
        ? ((await readTextInside(dir, path.join(dir, name))) ?? "")
        : "",
  };
}

function parseObject(text: string): Record<string, any> {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

const SCRIPT_NAMES: Record<Exclude<CodeSourceCommand, "setup">, string[]> = {
  format: ["format", "fmt", "prettier"],
  lint: ["lint", "eslint"],
  typecheck: ["typecheck", "type-check", "check-types", "tsc"],
  test: ["test"],
  build: ["build"],
};

function scriptCommands(scripts: unknown, runner: string): CodeSourceCommands {
  const commands: CodeSourceCommands = {};
  if (!scripts || typeof scripts !== "object") return commands;
  for (const [command, names] of Object.entries(SCRIPT_NAMES)) {
    const script = names.find((name) => {
      const value = (scripts as Record<string, unknown>)[name];
      // `npm init` writes a test script that only fails.
      return value && !/no test specified/.test(String(value));
    });
    if (script) commands[command as CodeSourceCommand] = `${runner} ${script}`;
  }
  return commands;
}

const LOCKS: [string, string[]][] = [
  ["pnpm", ["pnpm-lock.yaml"]],
  ["yarn", ["yarn.lock"]],
  ["bun", ["bun.lock", "bun.lockb"]],
  ["npm", ["package-lock.json", "npm-shrinkwrap.json"]],
];

/** Lockfiles sit at the repository's top when the source is one of its packages. */
async function detectNode(
  files: SourceFiles,
  top: SourceFiles
): Promise<Detected> {
  const manifest = parseObject(await files.read("package.json"));
  const ownLock = LOCKS.some(([, names]) => names.some(files.has));
  const level = manifest.packageManager || ownLock ? files : top;
  const pinned = String(
    parseObject(await level.read("package.json")).packageManager ?? ""
  );
  const has = level.has;
  const named = /^(npm|pnpm|yarn|bun)@/.exec(pinned)?.[1];
  const locked = LOCKS.find(([, names]) => names.some(has))?.[0];
  const manager = named ?? locked ?? "npm";

  let setup = `${manager} install`;
  if (locked === manager) {
    const modernYarn = has(".yarnrc.yml") || /^yarn@[^01]/.test(pinned);
    setup = {
      npm: "npm ci",
      pnpm: "pnpm install --frozen-lockfile",
      yarn: `yarn install ${modernYarn ? "--immutable" : "--frozen-lockfile"}`,
      bun: "bun install --frozen-lockfile",
    }[manager]!;
  }

  const typescript =
    files.has("tsconfig.json") ||
    !!manifest.dependencies?.typescript ||
    !!manifest.devDependencies?.typescript;
  return {
    language: typescript ? "TypeScript" : "JavaScript",
    packageManager: manager,
    commands: { setup, ...scriptCommands(manifest.scripts, `${manager} run`) },
  };
}

const QUOTED_OR_COMMENT = /("(?:[^"\\]|\\.)*"|'[^']*')|#.*/g;
const QUOTED = /"[^"]*"|'[^']*'/g;
const SECTION = /^\[+([^\]=]+)\]+\s*$/;
const ASSIGNMENT = /^\s*["']?([\w.-]+)["']?\s*=\s*(.*)$/;
const REQUIREMENT = /^\s*([A-Za-z0-9][\w.-]*)\s*(?=\[|[<>=!~;@\\]|$)/;
const TOOL_SECTION =
  /^(?:tool[.:])?(ruff|black|flake8|mypy|pyright|pytest)(?!\w)/;
/** Tables keyed by package name, and keys or tables that list requirements. */
const DEPENDENCY_TABLE = /(^|\.)(dev-)?(dependencies|packages)$/;
const DEPENDENCY_KEY = /^((dev|extra)-)?dependencies$/;
const DEPENDENCY_LISTS =
  /^(project\.optional-dependencies|dependency-groups|tool\.pdm\.dev-dependencies)$/;

/** The packages Python manifests depend on, and the tools they configure. */
function pythonDeclarations(manifests: [name: string, text: string][]) {
  const packages = new Set<string>();
  const configured = new Set<string>();
  const add = (name?: string) => name && packages.add(name.toLowerCase());

  for (const [file, text] of manifests) {
    let section = "";
    let listing = false;
    for (const raw of text.split(/\r?\n/)) {
      let line = raw.replace(QUOTED_OR_COMMENT, "$1");
      const header = !listing && SECTION.exec(line);
      if (header) {
        section = header[1].trim();
        const tool = TOOL_SECTION.exec(section)?.[1];
        if (tool) configured.add(tool);
        continue;
      }
      if (
        file.endsWith(".txt") ||
        (file === "setup.cfg" && section.startsWith("options"))
      ) {
        add(REQUIREMENT.exec(line)?.[1]);
        continue;
      }
      const assignment = !listing && ASSIGNMENT.exec(line);
      if (assignment) {
        const [, key, value] = assignment;
        if (DEPENDENCY_TABLE.test(section)) add(key);
        listing =
          value.startsWith("[") &&
          (DEPENDENCY_KEY.test(key) || DEPENDENCY_LISTS.test(section));
        line = value;
      }
      if (!listing) continue;
      for (const entry of line.match(QUOTED) ?? []) {
        add(/^.\s*([\w.-]+)/.exec(entry)?.[1]);
      }
      if (line.replace(QUOTED, "").includes("]")) listing = false;
    }
  }
  return { packages, configured };
}

async function detectPython(files: SourceFiles): Promise<Detected> {
  const manifests = await Promise.all(
    [
      "pyproject.toml",
      "requirements.txt",
      "requirements-dev.txt",
      "setup.cfg",
      "Pipfile",
    ].map(async (name): Promise<[string, string]> => [
      name,
      await files.read(name),
    ])
  );
  const managers: [string, boolean, string, string][] = [
    ["uv", files.has("uv.lock"), "uv sync", "uv run "],
    ["poetry", files.has("poetry.lock"), "poetry install", "poetry run "],
    ["pdm", files.has("pdm.lock"), "pdm install", "pdm run "],
    ["pipenv", files.has("Pipfile"), "pipenv install --dev", "pipenv run "],
  ];
  const [manager, , install, run] = managers.find(([, found]) => found) ?? [
    "pip",
    true,
    files.has("requirements.txt")
      ? "pip install -r requirements.txt"
      : "pip install -e .",
    "",
  ];
  const { packages, configured } = pythonDeclarations(manifests);
  const uses = (tool: string) => packages.has(tool) || configured.has(tool);

  const commands: CodeSourceCommands = { setup: install };
  if (uses("ruff")) {
    commands.format = `${run}ruff format .`;
    commands.lint = `${run}ruff check .`;
  }
  if (packages.has("black") || (!commands.format && uses("black"))) {
    commands.format = `${run}black .`;
  }
  if (!commands.lint && uses("flake8")) commands.lint = `${run}flake8`;
  if (uses("mypy")) commands.typecheck = `${run}mypy .`;
  else if (uses("pyright")) commands.typecheck = `${run}pyright`;
  if (
    uses("pytest") ||
    Array.from(packages).some((name) => name.startsWith("pytest-")) ||
    files.has("pytest.ini")
  ) {
    commands.test = `${run}pytest`;
  }
  return { language: "Python", packageManager: manager, commands };
}

async function detectJvm(files: SourceFiles): Promise<Detected> {
  const windows = process.platform === "win32";
  if (files.has("pom.xml")) {
    const wrapper = windows ? "mvnw.cmd" : "mvnw";
    const mvn = files.has(wrapper)
      ? windows
        ? wrapper
        : `./${wrapper}`
      : "mvn";
    return {
      language: "Java",
      packageManager: "maven",
      commands: { test: `${mvn} test`, build: `${mvn} package -DskipTests` },
    };
  }
  const wrapper = windows ? "gradlew.bat" : "gradlew";
  const gradle = files.has(wrapper)
    ? windows
      ? wrapper
      : `./${wrapper}`
    : "gradle";
  const script =
    (await files.read("build.gradle.kts")) + (await files.read("build.gradle"));
  return {
    language: /kotlin/i.test(script) ? "Kotlin" : "Java",
    packageManager: "gradle",
    commands: { test: `${gradle} test`, build: `${gradle} assemble` },
  };
}

async function detectRuby(files: SourceFiles): Promise<Detected> {
  const gems = await files.read("Gemfile");
  const commands: CodeSourceCommands = { setup: "bundle install" };
  const uses = (tool: string) =>
    new RegExp(`^\\s*gem[\\s(]+["']${tool}(-[\\w-]+)?["']`, "m").test(gems);
  if (uses("rubocop")) commands.lint = "bundle exec rubocop";
  if (uses("rspec") || files.has(".rspec")) {
    commands.test = "bundle exec rspec";
  } else if (files.has("Rakefile")) {
    commands.test = "bundle exec rake test";
  }
  return { language: "Ruby", packageManager: "bundler", commands };
}

async function detectPhp(files: SourceFiles): Promise<Detected> {
  const manifest = parseObject(await files.read("composer.json"));
  return {
    language: "PHP",
    packageManager: "composer",
    commands: {
      setup: "composer install",
      ...scriptCommands(manifest.scripts, "composer run"),
    },
  };
}

const RUST: Detected = {
  language: "Rust",
  packageManager: "cargo",
  commands: {
    setup: "cargo fetch",
    format: "cargo fmt",
    lint: "cargo clippy",
    typecheck: "cargo check",
    test: "cargo test",
    build: "cargo build",
  },
};

const DOTNET: Detected = {
  language: "C#",
  packageManager: "dotnet",
  commands: {
    setup: "dotnet restore",
    format: "dotnet format",
    test: "dotnet test",
    build: "dotnet build",
  },
};

function detectGo(files: SourceFiles): Detected {
  const hasLinter = files.find(/^\.golangci\.(ya?ml|toml|json)$/);
  return {
    language: "Go",
    packageManager: "go",
    commands: {
      setup: "go mod download",
      format: "gofmt -w .",
      lint: hasLinter ? "golangci-lint run" : "go vet ./...",
      test: "go test ./...",
      build: "go build ./...",
    },
  };
}

const MAKE_TARGETS: Record<CodeSourceCommand, string[]> = {
  setup: ["setup", "install"],
  ...SCRIPT_NAMES,
};

/** Makefile targets fill the commands that the manifests do not name. */
function withMakeTargets(
  commands: CodeSourceCommands,
  makefile: string
): CodeSourceCommands {
  const filled = { ...commands };
  for (const [command, targets] of Object.entries(MAKE_TARGETS)) {
    if (filled[command as CodeSourceCommand]) continue;
    const target = targets.find((name) =>
      new RegExp(`^${name}\\s*:(?!=)`, "m").test(makefile)
    );
    if (target) filled[command as CodeSourceCommand] = `make ${target}`;
  }
  return filled;
}

/**
 * Language, package manager and commands, worked out from manifests and
 * lockfiles. Nothing from the source is run. A package.json often only holds
 * tooling next to another language's manifest, so it is looked at last.
 */
export async function detectProject(
  folder: string,
  root: string
): Promise<Detected> {
  const files = await sourceFiles(folder);
  let found: Detected = { commands: {} };
  if (files.has("Cargo.toml")) found = RUST;
  else if (files.has("go.mod")) found = detectGo(files);
  else if (files.find(/^(pom\.xml|build\.gradle(\.kts)?)$/)) {
    found = await detectJvm(files);
  } else if (files.find(/\.(sln|slnx|csproj)$/i)) found = DOTNET;
  else if (files.has("Gemfile")) found = await detectRuby(files);
  else if (files.has("composer.json")) found = await detectPhp(files);
  else if (
    files.find(/^(pyproject\.toml|requirements\.txt|setup\.py|Pipfile)$/)
  ) {
    found = await detectPython(files);
  } else if (files.has("package.json")) {
    const top = root === folder ? files : await sourceFiles(root);
    found = await detectNode(files, top);
  }
  return {
    ...found,
    commands: withMakeTargets(found.commands, await files.read("Makefile")),
  };
}

/** The first plain paragraph of a README, past its title and badges. */
function firstParagraph(markdown: string): string | undefined {
  return markdown
    .slice(0, README_OPENING)
    .replace(FRONT_MATTER, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(FENCED_CODE, "\n")
    .split(/\r?\n\s*\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const underline = lines.map((line) => SETEXT_UNDERLINE.test(line));
      return lines
        .slice(underline.lastIndexOf(true) + 1)
        .filter((line) => !/^\s*(#|<|!\[|\[!\[)/.test(line))
        .join(" ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(STARRED, "$2")
        .replace(UNDERSCORED, "$2")
        .replace(/`/g, "")
        .trim();
    })
    .find((text) => STARTS_WITH_WORD.test(text));
}

/** One line, short enough to show and to edit. */
function shorten(text: string | undefined): string | undefined {
  const words = text?.slice(0, README_OPENING).replace(/\s+/g, " ").trim();
  if (!words) return undefined;
  if (words.length <= MAX_DESCRIPTION) return words;
  return `${words.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…`;
}

export interface Guides {
  guides: string[];
  /** From the package manifest, else the README. */
  description?: string;
}

/** Reads CLAUDE.md, AGENTS.md and the README. They are never created or changed. */
export async function readGuides(folder: string): Promise<Guides> {
  const files = await sourceFiles(folder);
  const readme = files.find(README);
  const guides: string[] = [];
  let description: string | undefined;
  for (const name of [...GUIDES, readme]) {
    const text = name && (await files.read(name));
    if (!text) continue;
    guides.push(name);
    if (name === readme) description = firstParagraph(text);
  }
  const manifest = parseObject(await files.read("package.json"));
  if (typeof manifest.description === "string") {
    description = shorten(manifest.description) ?? description;
  }
  return { guides, description: shorten(description) };
}
