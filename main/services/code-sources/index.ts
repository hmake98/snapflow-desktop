import { randomUUID } from "crypto";
import path from "path";
import { app } from "electron";
import type {
  CodeSource,
  CodeSourceCommand,
  CodeSourceCommands,
  CodeSourceDetails,
  CodeSourceProgress,
  CodeSourceRole,
  CodeSourceSetupStep,
  CodeSourceUpdates,
  CodeSourceView,
  GitHubConnectorConfig,
} from "../../../renderer/types";
import type { DataStores } from "../../data/stores";
import { localStores } from "../../data/local-stores";
import { agentsFeatureEnabled } from "../agents/agent-settings";
import { storageManager } from "../../utils/storage";
import { detectProject, readGuides } from "./detect";
import {
  realPath,
  resolveSourceFolder,
  type ProtectedFolders,
} from "./folder-rules";
import { readGitInfo, type GitInfo } from "./git-info";

const ROLES: CodeSourceRole[] = [
  "frontend",
  "backend",
  "service",
  "shared-lib",
  "other",
];
const COMMANDS: CodeSourceCommand[] = [
  "setup",
  "format",
  "lint",
  "typecheck",
  "test",
  "build",
];

/** One trimmed line, or undefined when it is empty. */
function line(value: unknown, label: string, max: number): string | undefined {
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  const text = value.trim();
  if (/[\r\n\0]/.test(text)) throw new Error(`${label} must be one line.`);
  if (text.length > max) {
    throw new Error(`${label} must be at most ${max} characters.`);
  }
  return text || undefined;
}

/** A newly found value replaces the last found one, but not one the user typed. */
function follow<T>(
  current: T | undefined,
  lastFound: T | undefined,
  found: T | undefined
): T | undefined {
  return current === lastFound ? found : current;
}

function followAll(
  source: CodeSource,
  found: CodeSourceDetails
): CodeSourceDetails {
  const last = source.detected ?? { commands: {} };
  const commands: CodeSourceCommands = {};
  for (const name of COMMANDS) {
    const command = follow(
      source.commands[name],
      last.commands[name],
      found.commands[name]
    );
    if (command) commands[name] = command;
  }
  return {
    language: follow(source.language, last.language, found.language),
    packageManager: follow(
      source.packageManager,
      last.packageManager,
      found.packageManager
    ),
    description: follow(
      source.description,
      last.description,
      found.description
    ),
    commands,
  };
}

/**
 * The code attached to a Workspace. A folder source is the user's own folder:
 * SnapFlow reads it and never writes to it, and removing the source removes
 * only SnapFlow's record.
 */
export class CodeSourceService {
  private readonly running = new Map<string, Promise<void>>();
  private readonly steps = new Map<string, CodeSourceSetupStep>();
  private notify: (progress: CodeSourceProgress) => void = () => {};

  constructor(
    private readonly stores: () => Pick<
      DataStores,
      "codeSources" | "connectors" | "workspaces"
    > = localStores,
    private readonly protectedFolders: () => ProtectedFolders = () => ({
      home: app.getPath("home"),
      own: [app.getPath("userData"), storageManager.getRootDir()],
    }),
    private readonly enabled: () => boolean = () => agentsFeatureEnabled()
  ) {}

  ensureEnabled(): void {
    if (!this.enabled()) {
      throw new Error("Agents are turned off in this build.");
    }
  }

  onProgress(listener: (progress: CodeSourceProgress) => void): void {
    this.notify = listener;
  }

  list(workspaceId: string): CodeSourceView[] {
    this.ensureEnabled();
    return this.inWorkspace(workspaceId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((source) => this.view(source));
  }

  /** Attaches a folder and starts setting it up in the background. */
  async addFolder(
    workspaceId: string,
    folder: string
  ): Promise<CodeSourceView> {
    this.ensureEnabled();
    const real = await resolveSourceFolder(folder, this.protectedFolders());
    if (!this.stores().workspaces.get(workspaceId)) {
      throw new Error("Workspace not found");
    }
    const existing = this.inWorkspace(workspaceId).find(
      (source) => source.path === real
    );
    if (existing) {
      throw new Error(
        `This folder is already in this workspace as "${existing.name}".`
      );
    }
    const now = new Date().toISOString();
    const source = this.stores().codeSources.put({
      id: randomUUID(),
      workspaceId,
      kind: "folder",
      name: path.basename(real).slice(0, 100),
      path: real,
      role: "other",
      git: false,
      commands: {},
      index: { state: "none" },
      createdAt: now,
      updatedAt: now,
    });
    // A failure is kept on the record and sent as progress.
    this.runSetup(source).catch(() => {});
    return this.view(source);
  }

  update(
    workspaceId: string,
    sourceId: string,
    updates: CodeSourceUpdates
  ): CodeSourceView {
    this.ensureEnabled();
    const source = this.require(workspaceId, sourceId);
    const next: CodeSource = { ...source, commands: { ...source.commands } };

    if (updates.name !== undefined) {
      const name = line(updates.name, "The name", 100);
      if (!name) throw new Error("Give the code source a name.");
      next.name = name;
    }
    if (updates.role !== undefined) {
      if (!ROLES.includes(updates.role)) throw new Error("Unknown role.");
      next.role = updates.role;
    }
    if (updates.description !== undefined) {
      next.description = line(updates.description, "The description", 1000);
    }
    if (updates.language !== undefined) {
      next.language = line(updates.language, "The language", 60);
    }
    if (updates.packageManager !== undefined) {
      next.packageManager = line(
        updates.packageManager,
        "The package manager",
        60
      );
    }
    if (updates.urlPatterns !== undefined) {
      if (!Array.isArray(updates.urlPatterns)) {
        throw new Error("Page addresses must be a list.");
      }
      const patterns = updates.urlPatterns
        .map((pattern) => line(pattern, "A page address", 500))
        .filter((pattern): pattern is string => !!pattern);
      next.urlPatterns = Array.from(new Set(patterns));
    }
    for (const name of COMMANDS) {
      const command = updates.commands?.[name];
      if (command === undefined) continue;
      const text = line(command, `The ${name} command`, 1000);
      if (text) next.commands[name] = text;
      else delete next.commands[name];
    }

    next.updatedAt = new Date().toISOString();
    return this.view(this.stores().codeSources.put(next));
  }

  /** Forgets the source. The user's folder is not touched. */
  remove(workspaceId: string, sourceId: string): void {
    this.ensureEnabled();
    this.stores().codeSources.remove(this.require(workspaceId, sourceId).id);
  }

  /** Forgets every source of a workspace that is being deleted. */
  removeWorkspaceSources(workspaceId: string): void {
    for (const source of this.inWorkspace(workspaceId)) {
      this.stores().codeSources.remove(source.id);
    }
  }

  /** Runs setup, or waits for the one already running. */
  async setup(workspaceId: string, sourceId: string): Promise<CodeSourceView> {
    this.ensureEnabled();
    await this.runSetup(this.require(workspaceId, sourceId));
    return this.view(this.require(workspaceId, sourceId));
  }

  /** Reads the folder again, keeping what the user edited. */
  async refresh(
    workspaceId: string,
    sourceId: string
  ): Promise<CodeSourceView> {
    return this.setup(workspaceId, sourceId);
  }

  private inWorkspace(workspaceId: string): CodeSource[] {
    return this.stores()
      .codeSources.list()
      .filter((source) => source.workspaceId === workspaceId);
  }

  private require(workspaceId: string, sourceId: string): CodeSource {
    const source = this.stores().codeSources.get(sourceId);
    if (!source || source.workspaceId !== workspaceId) {
      throw new Error("Code source not found");
    }
    return source;
  }

  private view(source: CodeSource): CodeSourceView {
    const connectorId = source.git ? this.connectorFor(source) : undefined;
    return {
      ...source,
      connectorId,
      delivery: !source.git
        ? "analysis-only"
        : connectorId
          ? "draft-pr"
          : "patch",
      runningStep: this.steps.get(source.id) ?? null,
    };
  }

  /** The Workspace's GitHub sign-in, preferring the one set up for this repository. */
  private connectorFor(source: CodeSource): string | undefined {
    const { repo, workspaceId } = source;
    if (!repo) return undefined;
    const connectors = this.stores()
      .connectors.list()
      .filter(
        (connector) =>
          connector.workspaceId === workspaceId &&
          connector.type === "github" &&
          connector.enabled
      );
    const fullName = `${repo.owner}/${repo.name}`.toLowerCase();
    const exact = connectors.find((connector) => {
      const config = connector.config as GitHubConnectorConfig;
      return `${config.owner}/${config.repo}`.toLowerCase() === fullName;
    });
    return (exact ?? connectors[0])?.id;
  }

  private runSetup(source: CodeSource): Promise<void> {
    const current = this.running.get(source.id);
    if (current) return current;
    const run = this.readSource(source).finally(() => {
      this.running.delete(source.id);
    });
    this.running.set(source.id, run);
    return run;
  }

  private async readSource({ id, workspaceId, path: folder }: CodeSource) {
    let step: CodeSourceSetupStep = "check";
    const start = (next: CodeSourceSetupStep) => {
      step = next;
      this.steps.set(id, step);
      this.notify({ sourceId: id, workspaceId, state: "running", step });
    };
    /** Saves over the record as it is now: it may have been edited, or removed. */
    const finish = (
      changes: (now: CodeSource) => Partial<CodeSource>,
      error?: string
    ) => {
      this.steps.delete(id);
      const now = this.stores().codeSources.get(id);
      if (!now) return;
      const finishedAt = new Date().toISOString();
      const state = error === undefined ? "ready" : "error";
      this.stores().codeSources.put({
        ...now,
        ...changes(now),
        setup: { state, error, finishedAt },
        updatedAt: finishedAt,
      });
      this.notify({ sourceId: id, workspaceId, state, step, error });
    };

    try {
      start("check");
      const git = await this.check(folder);
      const root = git.gitRoot ?? folder;
      start("detect");
      const project = await detectProject(folder, root);
      start("read");
      const { guides, description } = await readGuides(folder);
      const detected: CodeSourceDetails = { ...project, description };
      finish((now) => ({
        git: git.git,
        gitRoot: git.gitRoot,
        defaultBranch: git.defaultBranch,
        repo: git.repo,
        guides,
        detected,
        ...followAll(now, detected),
      }));
    } catch (error) {
      finish(
        () => ({}),
        error instanceof Error ? error.message : String(error)
      );
      throw error;
    }
  }

  /** The folder is held to the same rules every time it is read. */
  private async check(folder: string): Promise<GitInfo> {
    const folders = this.protectedFolders();
    const real = await resolveSourceFolder(folder, folders);
    if (real !== folder) {
      throw new Error(
        "This folder now leads to a different place. Remove it here, then add the new folder."
      );
    }
    return readGitInfo(real, await realPath(folders.home));
  }
}

export const codeSourceService = new CodeSourceService();
