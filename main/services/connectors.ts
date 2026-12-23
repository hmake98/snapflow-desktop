import axios from "axios";
import { createHash } from "crypto";
import fs from "fs/promises";
import path from "path";
import { storageManager } from "../utils/storage";
import log from "electron-log";
import { customAlphabet } from "nanoid";
import { localStores } from "../data/local-stores";
import { connectorSecrets } from "../data/tracker-apps";
import {
  isSecureStorageAvailable,
  SECURE_STORAGE_UNAVAILABLE,
} from "../utils/secret-box";
import type {
  ConnectorSecrets,
  ConnectorSecretStore,
  DataStores,
} from "../data/stores";
import { isZohoAccountsServer, zohoService } from "./zoho";
import type {
  Connector,
  GitHubConnectorConfig,
  ZohoConnectorConfig,
} from "../../renderer/types";

const nanoid = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 8);

/** Hashes of the text a tracker held right after SnapFlow last wrote it */
export interface TrackerFingerprint {
  title?: string;
  body?: string;
}

export interface TrackerLink {
  platform: string;
  externalId: string;
  url?: string;
  connectorId?: string;
  fingerprint?: TrackerFingerprint;
}

export interface TrackerSnap {
  title: string;
  description?: string;
  filePath: string;
  syncedTo?: TrackerLink[];
  tags?: string[];
  sessionData?: {
    duration: number;
    screenshotCount: number;
    eventCount: number;
    screenshotPaths?: string[];
  };
}

/** The local image files a tracker record should carry. */
function screenshotFiles(issue: TrackerSnap): string[] {
  const session = (issue.sessionData?.screenshotPaths ?? []).filter(Boolean);
  if (session.length > 0) return session;
  return issue.filePath ? [issue.filePath] : [];
}

/** The snap's text and tags as they were before a local edit */
export interface PreviousSnapText {
  title: string;
  description?: string;
  tags?: string[];
}

export interface TrackerUpdate {
  fingerprint: TrackerFingerprint;
  updated: Array<"title" | "description">;
  /** Fields left as they are on the tracker */
  kept: Array<"title" | "description">;
  unconfirmed: Array<"title" | "description">;
  /** Screenshots that could not be added to the tracker */
  notUploaded?: string[];
}

function fingerprintOf(text: string | null | undefined): string {
  const normalized = (text ?? "").replace(/\r\n/g, "\n").trim();
  return createHash("sha256").update(normalized).digest("hex");
}

export function keptNotice(name: string, kept: TrackerUpdate["kept"]) {
  return `${name} ${kept.join(" and ")} left unchanged, as it may have been edited there`;
}

export function notUploadedNotice(name: string, files: string[]) {
  return files
    .map((file) => `Screenshot not uploaded to ${name}: ${file}`)
    .join(". ");
}

export function unconfirmedNotice(
  name: string,
  unconfirmed: TrackerUpdate["unconfirmed"]
) {
  const them = unconfirmed.length > 1 ? "those fields" : "that field";
  return `${name} ${unconfirmed.join(" and ")} sent but could not be confirmed, so later updates to ${them} may be left unchanged`;
}

function changedFields(issue: TrackerSnap, previous: PreviousSnapText) {
  return {
    title: previous.title !== issue.title,
    body: (previous.description ?? "") !== (issue.description ?? ""),
  };
}

const TOKEN_FIELDS = ["accessToken", "refreshToken"] as const;

function splitSecrets(config: Connector["config"]): {
  config: Connector["config"];
  secrets: ConnectorSecrets;
} {
  const rest = { ...(config as unknown as Record<string, unknown>) };
  const secrets: ConnectorSecrets = {};
  for (const field of TOKEN_FIELDS) {
    const value = rest[field];
    if (typeof value === "string" && value) secrets[field] = value;
    delete rest[field];
  }
  // The Zoho app secret lives in the user's tracker app details, not here.
  delete rest.clientSecret;
  return { config: rest as unknown as Connector["config"], secrets };
}

/** What the screens see: the connector without its tokens. */
export function withoutSecrets(connector: Connector): Connector {
  const { config, secrets } = splitSecrets(connector.config);
  return { ...connector, config, needsSignIn: !secrets.accessToken };
}

function requireToken(connector: Connector): void {
  if (connector.config.accessToken) return;
  if (!isSecureStorageAvailable()) throw new Error(SECURE_STORAGE_UNAVAILABLE);
  const name = connector.type === "github" ? "GitHub" : "Zoho";
  throw new Error(`Sign in to ${name} again in Settings → Connectors.`);
}

function sameTarget(a: Connector["config"], b: Connector["config"]): boolean {
  const target = (config: Connector["config"]) =>
    "repo" in config
      ? [config.owner, config.repo]
      : [config.portalId, config.projectId];
  return target(a).join("/") === target(b).join("/");
}

export class ConnectorService {
  constructor(
    private readonly stores: () => Pick<DataStores, "connectors"> = localStores,
    private readonly secrets: () => ConnectorSecretStore = connectorSecrets
  ) {}

  private get records() {
    return this.stores().connectors;
  }

  /** The stored record with its tokens, for calls to the tracker. */
  private withSecrets(connector: Connector): Connector {
    return {
      ...connector,
      config: {
        ...connector.config,
        ...this.secrets().get(connector.id),
      } as Connector["config"],
    };
  }

  /**
   * Get all connectors for a workspace, newest first, with their tokens.
   * Screens are given `withoutSecrets` copies.
   */
  async getConnectors(workspaceId: string): Promise<Connector[]> {
    return this.records
      .list()
      .filter((c) => c.workspaceId === workspaceId)
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
      .map((c) => this.withSecrets(c));
  }

  async getConnectorById(id: string): Promise<Connector | null> {
    const connector = this.records.get(id);
    return connector ? this.withSecrets(connector) : null;
  }

  async getConnectorsByType(
    workspaceId: string,
    type: "github" | "zoho"
  ): Promise<Connector[]> {
    return (await this.getConnectors(workspaceId)).filter(
      (c) => c.type === type && c.enabled
    );
  }

  async getConnectorByRepo(
    workspaceId: string,
    owner: string,
    repo: string
  ): Promise<Connector | null> {
    return (
      (await this.getConnectors(workspaceId)).find((c) => {
        const config = c.config as GitHubConnectorConfig;
        return (
          c.type === "github" && config.owner === owner && config.repo === repo
        );
      }) ?? null
    );
  }

  /**
   * Check if we can add a connector of a specific type
   * Max 1 GitHub + 1 Zoho per workspace
   */
  async canAddConnector(
    workspaceId: string,
    type: "github" | "zoho"
  ): Promise<boolean> {
    const existing = await this.getConnectorsByType(workspaceId, type);
    return existing.length === 0;
  }

  async addConnector(
    userId: string,
    workspaceId: string,
    connector: Omit<
      Connector,
      "id" | "workspaceId" | "createdBy" | "createdAt" | "updatedAt"
    >
  ): Promise<Connector> {
    const signedOut = (await this.getConnectors(workspaceId)).filter(
      (c) => c.type === connector.type && !c.config.accessToken
    );
    const match = signedOut.find((c) => sameTarget(c.config, connector.config));
    if (match) {
      // Keeps the ID, which links snaps to their tracker records.
      return this.updateConnector(match.id, { config: connector.config });
    }
    const waiting = signedOut.find((c) => c.enabled);
    if (waiting) {
      const target = connector.type === "github" ? "repository" : "project";
      throw new Error(
        `Choose the same ${target} as "${waiting.name}", or remove that connector first.`
      );
    }

    if (!(await this.canAddConnector(workspaceId, connector.type))) {
      throw new Error(
        `Only 1 ${connector.type} connector allowed per workspace`
      );
    }

    if (connector.type === "github") {
      const { owner, repo } = connector.config as GitHubConnectorConfig;
      if (await this.getConnectorByRepo(workspaceId, owner, repo)) {
        throw new Error(`Repository ${owner}/${repo} is already connected`);
      }
    }

    const name = connector.name?.trim();
    if (!name) throw new Error("Connector name is required");
    if (
      (await this.getConnectors(workspaceId)).some(
        (c) => c.name.toLowerCase() === name.toLowerCase()
      )
    ) {
      throw new Error(
        `A connector named "${name}" already exists in this workspace. Please choose a different name.`
      );
    }

    const now = new Date().toISOString();
    const id = `${connector.type}-${Date.now()}-${nanoid()}`;
    const { config, secrets } = splitSecrets(connector.config);
    this.secrets().set(id, secrets);
    this.records.put({
      id,
      workspaceId,
      createdBy: userId,
      name,
      type: connector.type,
      enabled: connector.enabled !== false,
      config,
      createdAt: now,
      updatedAt: now,
    });
    return (await this.getConnectorById(id))!;
  }

  async updateConnector(
    id: string,
    updates: Partial<Pick<Connector, "enabled" | "name" | "config">>
  ): Promise<Connector> {
    const existing = this.records.get(id);
    if (!existing) throw new Error("Connector not found");

    const next: Connector = {
      ...existing,
      ...(updates.enabled !== undefined && { enabled: updates.enabled }),
      ...(updates.name !== undefined && { name: updates.name }),
      updatedAt: new Date().toISOString(),
    };
    if (updates.config) {
      const { config, secrets } = splitSecrets(updates.config);
      next.config = { ...existing.config, ...config } as Connector["config"];
      if (Object.keys(secrets).length > 0) {
        this.secrets().set(id, { ...this.secrets().get(id), ...secrets });
      }
    }
    this.records.put(next);
    return this.withSecrets(next);
  }

  async deleteConnector(id: string): Promise<void> {
    this.secrets().remove(id);
    this.records.remove(id);
  }

  /** Remove every connector of a workspace that is being deleted. */
  async deleteWorkspaceConnectors(workspaceId: string): Promise<void> {
    for (const connector of this.records.list()) {
      if (connector.workspaceId === workspaceId) {
        await this.deleteConnector(connector.id);
      }
    }
  }

  /**
   * Validate GitHub connector (check access and permissions)
   */
  async validateGitHubConnector(
    accessToken: string,
    owner: string,
    repo: string
  ): Promise<boolean> {
    try {
      const response = await axios.get(
        `https://api.github.com/repos/${owner}/${repo}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/vnd.github.v3+json",
          },
        }
      );

      // Check if we have push/admin permissions
      const permissions = response.data.permissions;
      const canPush = permissions?.push === true || permissions?.admin === true;

      if (!canPush) {
        log.warn(
          "[Connector Service] ✗ Insufficient permissions on repository"
        );
      }

      return canPush;
    } catch (error) {
      log.error("[Connector Service] ✗ GitHub validation error:", error);
      return false;
    }
  }

  /**
   * Validate Zoho connector by checking the token can actually list portals
   */
  async validateZohoConnector(
    accessToken: string,
    portalId: string
  ): Promise<boolean> {
    if (!accessToken || !portalId) {
      log.warn("[Connector Service] ✗ Missing Zoho token or portal ID");
      return false;
    }

    return zohoService.validateToken(accessToken);
  }

  /**
   * Upload screenshot to GitHub repository
   */
  private async uploadScreenshotToGitHub(
    connector: Connector,
    filePath: string,
    issueNumber: number
  ): Promise<string | null> {
    if (!storageManager.isLibraryFile(filePath)) {
      log.warn("[GitHub] Screenshot not found in the library:", filePath);
      return null;
    }

    try {
      const fileBuffer = await fs.readFile(filePath);
      const fileName = path.basename(filePath);
      const base64Content = fileBuffer.toString("base64");

      const screenshotPath = `.snapflow-screenshots/issue-${issueNumber}-${fileName}`;

      // Check if file already exists
      let sha: string | undefined;
      try {
        const config = connector.config as {
          owner: string;
          repo: string;
          accessToken: string;
        };
        const existingFile = await axios.get(
          `https://api.github.com/repos/${config.owner}/${config.repo}/contents/${screenshotPath}`,
          {
            headers: {
              Authorization: `Bearer ${config.accessToken}`,
              Accept: "application/vnd.github.v3+json",
            },
          }
        );
        sha = existingFile.data.sha;
      } catch {
        // File doesn't exist yet — sha stays undefined, will create new
      }

      const config = connector.config as {
        owner: string;
        repo: string;
        accessToken: string;
      };
      const uploadPayload: Record<string, unknown> = {
        message: `Add screenshot for issue #${issueNumber}`,
        content: base64Content,
      };

      if (sha) {
        uploadPayload.sha = sha;
      }

      const uploadResponse = await axios.put(
        `https://api.github.com/repos/${config.owner}/${config.repo}/contents/${screenshotPath}`,
        uploadPayload,
        {
          headers: {
            Authorization: `Bearer ${config.accessToken}`,
            Accept: "application/vnd.github.v3+json",
            "Content-Type": "application/json",
          },
        }
      );

      const downloadUrl = uploadResponse.data.content.download_url;
      return downloadUrl;
    } catch (error) {
      log.error(
        "[GitHub] Failed to upload screenshot to repository:",
        error.response?.data || error.message
      );
      return null;
    }
  }

  private githubText(issue: TrackerSnap): string {
    let body = issue.description || "No description provided.";

    // Append session metadata block if this is a session snap
    if (issue.sessionData) {
      const sd = issue.sessionData;
      const durationSec = Math.round(sd.duration / 1000);
      body += `\n\n---\n**Session Summary**\n`;
      body += `- Duration: ${durationSec}s\n`;
      body += `- Screenshots: ${sd.screenshotCount}\n`;
      body += `- Events captured: ${sd.eventCount}\n`;
    }

    return body;
  }

  private async githubBody(
    connector: Connector,
    issue: TrackerSnap,
    issueNumber: number,
    currentBody = ""
  ): Promise<{ body: string; notUploaded: string[] }> {
    let body = this.githubText(issue);
    const linked = Array.from(
      currentBody.matchAll(/\]\((\S+)\)/g),
      (m) => m[1]
    );

    // Images are committed to the repository and linked, so they need no
    // server of SnapFlow's own.
    const urls: string[] = [];
    const notUploaded: string[] = [];
    for (const file of screenshotFiles(issue)) {
      const url = await this.uploadScreenshotToGitHub(
        connector,
        file,
        issueNumber
      );
      const name = path.basename(file);
      const shown =
        url ??
        linked.find((link) => {
          try {
            return decodeURIComponent(new URL(link).pathname).endsWith(
              `/.snapflow-screenshots/issue-${issueNumber}-${name}`
            );
          } catch {
            return false;
          }
        });
      if (shown) urls.push(shown);
      if (!url) notUploaded.push(name);
    }
    if (issue.sessionData && urls.length > 0) {
      body += `\n\n## Screenshots\n\n`;
      urls.forEach((url, i) => {
        body += `**${i + 1}.** ![Screenshot ${i + 1}](${url})\n\n`;
      });
    } else if (urls.length > 0) {
      body += `\n\n## Screenshot\n\n![Screenshot](${urls[0]})`;
    }

    return { body, notUploaded };
  }

  private findGitHubLink(
    connector: Connector,
    issue: TrackerSnap
  ): TrackerLink | undefined {
    const { owner, repo } = connector.config as GitHubConnectorConfig;
    return issue.syncedTo?.find(
      (sync) =>
        sync.platform === "github" && sync.url?.includes(`${owner}/${repo}`)
    );
  }

  /**
   * Update an existing GitHub issue without replacing anything edited there.
   * A title or body is written only while GitHub still holds what SnapFlow
   * last wrote, and labels are only added, never removed.
   */
  private async updateGitHubIssue(
    connector: Connector,
    issue: TrackerSnap,
    link: TrackerLink,
    previous: PreviousSnapText,
    changed: { title: boolean; body: boolean }
  ): Promise<TrackerUpdate> {
    const config = connector.config as GitHubConnectorConfig;
    const issueNumber = parseInt(link.externalId, 10);
    const issueUrl = `https://api.github.com/repos/${config.owner}/${config.repo}/issues/${issueNumber}`;
    const request = {
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        Accept: "application/vnd.github.v3+json",
        "Content-Type": "application/json",
      },
    };
    const fingerprint: TrackerFingerprint = {};
    const updated: TrackerUpdate["updated"] = [];
    const kept: TrackerUpdate["kept"] = [];
    let notUploaded: string[] = [];

    const current =
      changed.title || changed.body
        ? (await axios.get(issueUrl, request)).data
        : undefined;

    const previousTags = previous.tags ?? [];
    const added = (issue.tags ?? []).filter(
      (tag) => !previousTags.includes(tag)
    );
    if (added.length > 0) {
      await axios.post(`${issueUrl}/labels`, { labels: added }, request);
    }

    const patch: { title?: string; body?: string } = {};

    if (changed.title) {
      const held = fingerprintOf(current.title);
      if (held === fingerprintOf(issue.title)) {
        fingerprint.title = held;
      } else if (
        held === (link.fingerprint?.title ?? fingerprintOf(previous.title))
      ) {
        patch.title = issue.title;
      } else {
        kept.push("title");
      }
    }

    if (changed.body) {
      if (fingerprintOf(current.body) === link.fingerprint?.body) {
        const next = await this.githubBody(
          connector,
          issue,
          issueNumber,
          current.body ?? ""
        );
        notUploaded = next.notUploaded;
        if (fingerprintOf(next.body) !== link.fingerprint.body) {
          patch.body = next.body;
        }
      } else {
        kept.push("description");
      }
    }

    if (Object.keys(patch).length > 0) {
      const { data } = await axios.patch(issueUrl, patch, request);
      if (patch.title !== undefined) {
        fingerprint.title = fingerprintOf(data.title ?? patch.title);
        updated.push("title");
      }
      if (patch.body !== undefined) {
        fingerprint.body = fingerprintOf(data.body ?? patch.body);
        updated.push("description");
      }
    }

    return { fingerprint, updated, kept, unconfirmed: [], notUploaded };
  }

  /**
   * Sync issue to GitHub
   */
  async syncToGitHub(
    connector: Connector,
    issue: TrackerSnap
  ): Promise<
    TrackerUpdate & { issueNumber: number; url: string; isUpdate: boolean }
  > {
    const config = connector.config as {
      owner: string;
      repo: string;
      accessToken: string;
    };

    requireToken(connector);
    if (!config.owner || !config.repo) {
      throw new Error("GitHub connector not properly configured");
    }

    try {
      // Check if already synced to this GitHub repo
      const existingSync = this.findGitHubLink(connector, issue);

      if (existingSync?.externalId) {
        try {
          const update = await this.updateGitHubIssue(
            connector,
            issue,
            existingSync,
            issue,
            { title: true, body: true }
          );

          return {
            ...update,
            issueNumber: parseInt(existingSync.externalId, 10),
            url: existingSync.url,
            isUpdate: true,
          };
        } catch (updateError) {
          if (updateError.response?.status === 410) {
            // Fall through to create new issue
          } else {
            throw updateError;
          }
        }
      }

      // Create new issue
      {
        const body = this.githubText(issue);
        const response = await axios.post(
          `https://api.github.com/repos/${config.owner}/${config.repo}/issues`,
          {
            title: issue.title,
            body,
            labels: issue.tags || [],
          },
          {
            headers: {
              Authorization: `Bearer ${config.accessToken}`,
              Accept: "application/vnd.github.v3+json",
              "Content-Type": "application/json",
            },
          }
        );

        const newIssueNumber = response.data.number;
        const issueUrl = response.data.html_url;

        const { body: updatedBody, notUploaded } = await this.githubBody(
          connector,
          issue,
          newIssueNumber
        );
        let storedBody: string = response.data.body ?? body;

        if (updatedBody !== body) {
          const patched = await axios.patch(
            `https://api.github.com/repos/${config.owner}/${config.repo}/issues/${newIssueNumber}`,
            { body: updatedBody },
            {
              headers: {
                Authorization: `Bearer ${config.accessToken}`,
                Accept: "application/vnd.github.v3+json",
                "Content-Type": "application/json",
              },
            }
          );
          storedBody = patched.data.body ?? updatedBody;
        }

        return {
          issueNumber: newIssueNumber,
          url: issueUrl,
          isUpdate: false,
          fingerprint: {
            title: fingerprintOf(response.data.title ?? issue.title),
            body: fingerprintOf(storedBody),
          },
          updated: [],
          kept: [],
          unconfirmed: [],
          notUploaded,
        };
      }
    } catch (error) {
      log.error("GitHub sync error:", error);
      if (error.response?.status === 401) {
        throw new Error("GitHub access token is invalid or expired", {
          cause: error,
        });
      } else if (error.response?.status === 404) {
        throw new Error("Repository not found or access denied", {
          cause: error,
        });
      } else if (error.response?.status === 403) {
        throw new Error(
          "GitHub API rate limit exceeded or insufficient permissions",
          {
            cause: error,
          }
        );
      } else if (error.response?.status === 410) {
        throw new Error("GitHub issue was deleted and could not be recreated", {
          cause: error,
        });
      } else if (error.response?.status === 422) {
        const message = error.response?.data?.message || "Validation failed";
        const errors = error.response?.data?.errors || [];
        log.error("[GitHub] Validation error:", message, errors);
        throw new Error(`GitHub validation error: ${message}`, {
          cause: error,
        });
      }
      throw new Error(
        `Failed to sync to GitHub: ${error.response?.data?.message || error.message}`,
        {
          cause: error,
        }
      );
    }
  }

  /**
   * Call the Zoho API for a connector, refreshing an expired access token once
   */
  private async withZohoToken<T>(
    connector: Connector,
    call: (accessToken: string) => Promise<T>
  ): Promise<T> {
    const config = connector.config as ZohoConnectorConfig;

    // Set accounts server if present (for region-specific API calls)
    if (config.accountsServer || config.apiDomain) {
      let accountsServerUrl = config.accountsServer;
      let apiDomain = config.apiDomain;

      // If apiDomain is a full URL, extract just the hostname
      if (apiDomain && apiDomain.includes("://")) {
        try {
          const url = new URL(apiDomain);
          apiDomain = url.hostname;
        } catch (_e) {
          log.warn("[Zoho] Failed to parse apiDomain as URL:", apiDomain);
        }
      }

      // If we don't have accountsServer but have apiDomain, construct it
      if (!accountsServerUrl && apiDomain) {
        const derived = `https://accounts.${apiDomain}`;
        if (isZohoAccountsServer(derived)) accountsServerUrl = derived;
      }

      // Set the service with proper values
      if (accountsServerUrl) {
        zohoService.setAccountsServer(accountsServerUrl, apiDomain);
      }
    }

    try {
      return await call(config.accessToken);
    } catch (error) {
      // ZohoService wraps request errors, keeping the response on the cause
      const status =
        error.response?.status ?? (error.cause as any)?.response?.status;
      if (status !== 401 || !config.refreshToken) throw error;

      let accessToken: string;
      try {
        accessToken = await zohoService.refreshAccessToken(config.refreshToken);
      } catch (refreshError) {
        log.error("[Zoho] Failed to refresh access token:", refreshError);
        throw new Error(
          "Zoho access token expired and could not be refreshed. Please reconnect in Settings.",
          { cause: refreshError }
        );
      }
      connector.config = { ...config, accessToken };

      // Update the connector with the new token
      try {
        // Signing out meanwhile deleted the tokens; do not bring them back.
        if (this.secrets().get(connector.id).refreshToken) {
          await this.updateConnector(connector.id, {
            config: connector.config,
          });
        }
      } catch (saveError) {
        log.warn("[Zoho] Could not save refreshed access token:", saveError);
      }

      return await call(accessToken);
    }
  }

  /** The bug's HTML text; its screenshots are attached as files. */
  private zohoDescription(issue: TrackerSnap): string {
    let description = issue.description || "Screenshot captured from SnapFlow";
    if (issue.sessionData) {
      const sd = issue.sessionData;
      const durationSec = Math.round(sd.duration / 1000);
      description +=
        `<br/><br/><strong>Session Summary</strong><br/>` +
        `Duration: ${durationSec}s<br/>` +
        `Screenshots: ${sd.screenshotCount}<br/>` +
        `Events captured: ${sd.eventCount}`;
    }
    return description;
  }

  /**
   * Attach the snap's images to a new bug. The upload is untested against a
   * live portal, so a failure is reported and the bug is kept.
   */
  private async attachZohoScreenshots(
    connector: Connector,
    issue: TrackerSnap,
    bugId: string
  ): Promise<string[]> {
    const config = connector.config as ZohoConnectorConfig;
    const notAttached: string[] = [];
    for (const file of screenshotFiles(issue)) {
      if (!storageManager.isLibraryFile(file)) {
        notAttached.push(
          `${path.basename(file)} is not in the SnapFlow library`
        );
        continue;
      }
      try {
        await this.withZohoToken(connector, (accessToken) =>
          zohoService.attachFile(
            accessToken,
            config.portalId,
            config.projectId,
            bugId,
            file
          )
        );
      } catch (error) {
        notAttached.push(
          error instanceof Error ? error.message : String(error)
        );
      }
    }
    return notAttached;
  }

  /**
   * The bug's text as Zoho stores it, which may differ from what was sent.
   * Returns nothing when it cannot be read, so it is never overwritten later.
   */
  private async readZohoFingerprint(
    connector: Connector,
    bugId: string
  ): Promise<TrackerFingerprint> {
    const config = connector.config as ZohoConnectorConfig;
    try {
      const bug = await this.withZohoToken(connector, (accessToken) =>
        zohoService.getBug(
          accessToken,
          config.portalId,
          config.projectId,
          bugId
        )
      );
      return {
        title: bug.title === undefined ? undefined : fingerprintOf(bug.title),
        body:
          bug.description === undefined
            ? undefined
            : fingerprintOf(bug.description),
      };
    } catch (error) {
      log.warn(
        "[Zoho] Could not read bug back:",
        error instanceof Error ? error.message : String(error)
      );
      return {};
    }
  }

  /**
   * Update an existing Zoho bug without replacing anything edited there
   */
  private async updateZohoBug(
    connector: Connector,
    issue: TrackerSnap,
    link: TrackerLink,
    previous: PreviousSnapText,
    changed: { title: boolean; body: boolean }
  ): Promise<TrackerUpdate> {
    const config = connector.config as ZohoConnectorConfig;
    const bugId = link.externalId;
    const fingerprint: TrackerFingerprint = {};
    const updated: TrackerUpdate["updated"] = [];
    const kept: TrackerUpdate["kept"] = [];
    const unconfirmed: TrackerUpdate["unconfirmed"] = [];

    // Zoho has no tags, only title and description
    if (!changed.title && !changed.body) {
      return { fingerprint, updated, kept, unconfirmed };
    }

    const current = await this.withZohoToken(connector, (accessToken) =>
      zohoService.getBug(accessToken, config.portalId, config.projectId, bugId)
    );
    const updates: { title?: string; description?: string } = {};

    if (changed.title) {
      const held = fingerprintOf(current.title);
      if (held === fingerprintOf(issue.title)) {
        fingerprint.title = held;
      } else if (
        current.title !== undefined &&
        held === (link.fingerprint?.title ?? fingerprintOf(previous.title))
      ) {
        updates.title = issue.title;
      } else {
        kept.push("title");
      }
    }

    if (changed.body) {
      if (
        current.description !== undefined &&
        fingerprintOf(current.description) === link.fingerprint?.body
      ) {
        updates.description = this.zohoDescription(issue);
      } else {
        kept.push("description");
      }
    }

    if (Object.keys(updates).length > 0) {
      await this.withZohoToken(connector, (accessToken) =>
        zohoService.updateBug(
          accessToken,
          config.portalId,
          config.projectId,
          bugId,
          updates
        )
      );
      const stored = await this.readZohoFingerprint(connector, bugId);
      if (updates.title !== undefined) {
        if (!stored.title) {
          unconfirmed.push("title");
        } else {
          fingerprint.title = stored.title;
          if (stored.title !== fingerprintOf(current.title)) {
            updated.push("title");
          }
        }
      }
      if (updates.description !== undefined) {
        if (!stored.body) {
          unconfirmed.push("description");
        } else {
          fingerprint.body = stored.body;
          if (stored.body !== fingerprintOf(current.description)) {
            updated.push("description");
          }
        }
      }
    }

    return { fingerprint, updated, kept, unconfirmed };
  }

  /**
   * Sync issue to Zoho Projects as a bug
   */
  async syncToZoho(
    connector: Connector,
    issue: TrackerSnap
  ): Promise<
    TrackerUpdate & {
      bugId: string;
      url: string;
      isUpdate: boolean;
      notAttached: string[];
    }
  > {
    const config = connector.config as ZohoConnectorConfig;

    requireToken(connector);
    if (!config.portalId || !config.projectId) {
      throw new Error("Zoho connector not properly configured");
    }

    try {
      // Check if already synced to this Zoho project
      const existingSync = issue.syncedTo?.find(
        (sync) => sync.platform === "zoho" && sync.connectorId === connector.id
      );

      if (existingSync) {
        const update = await this.updateZohoBug(
          connector,
          issue,
          existingSync,
          issue,
          { title: true, body: true }
        );
        return {
          ...update,
          bugId: existingSync.externalId,
          url: existingSync.url || "",
          isUpdate: true,
          notAttached: [],
        };
      }

      const result = await this.withZohoToken(connector, (accessToken) =>
        zohoService.createBug(accessToken, config.portalId, config.projectId, {
          title: issue.title,
          description: this.zohoDescription(issue),
        })
      );

      const notAttached = await this.attachZohoScreenshots(
        connector,
        issue,
        result.bugId
      );
      const fingerprint = await this.readZohoFingerprint(
        connector,
        result.bugId
      );
      const unconfirmed: TrackerUpdate["unconfirmed"] = [];
      if (!fingerprint.title) unconfirmed.push("title");
      if (!fingerprint.body) unconfirmed.push("description");

      return {
        bugId: result.bugId,
        url: result.url,
        isUpdate: false,
        fingerprint,
        updated: [],
        kept: [],
        unconfirmed,
        notAttached,
      };
    } catch (error) {
      log.error("[Zoho] Sync error:", error);
      if (error.response?.status === 401) {
        throw new Error("Zoho access token is invalid or expired", {
          cause: error,
        });
      } else if (error.response?.status === 404) {
        throw new Error("Zoho portal or project not found", {
          cause: error,
        });
      } else if (error.response?.status === 403) {
        throw new Error("Zoho API access denied or insufficient permissions", {
          cause: error,
        });
      }
      throw new Error(
        `Failed to sync to Zoho: ${error.response?.data?.message || error.response?.data?.errorMessage || error.message}`,
        {
          cause: error,
        }
      );
    }
  }

  /**
   * Send a local edit to the trackers a snap is linked to. It never creates a
   * new record, and anything edited on the tracker stays as it is.
   */
  async pushEditToTrackers(
    issue: TrackerSnap,
    previous: PreviousSnapText
  ): Promise<{
    updates: Array<TrackerUpdate & { platform: string }>;
    warnings: string[];
  }> {
    const updates: Array<TrackerUpdate & { platform: string }> = [];
    const warnings: string[] = [];
    const changed = changedFields(issue, previous);

    for (const link of issue.syncedTo ?? []) {
      if (link.platform !== "github" && link.platform !== "zoho") continue;
      const name = link.platform === "github" ? "GitHub" : "Zoho";
      try {
        const connector = await this.getConnectorById(link.connectorId || "");
        if (!connector || !connector.enabled) continue;
        requireToken(connector);

        let update: TrackerUpdate;
        if (link.platform === "github") {
          if (this.findGitHubLink(connector, issue) !== link) continue;
          update = await this.updateGitHubIssue(
            connector,
            issue,
            link,
            previous,
            changed
          );
        } else {
          update = await this.updateZohoBug(
            connector,
            issue,
            link,
            previous,
            changed
          );
        }

        updates.push({ ...update, platform: link.platform });
        if (update.kept.length > 0) {
          warnings.push(keptNotice(name, update.kept));
        }
        if (update.unconfirmed.length > 0) {
          warnings.push(unconfirmedNotice(name, update.unconfirmed));
        }
        if (update.notUploaded?.length) {
          warnings.push(notUploadedNotice(name, update.notUploaded));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.warn(`[Update] Failed to update ${name}:`, message);
        warnings.push(`${name} was not updated: ${message}`);
      }
    }

    return { updates, warnings };
  }

  /**
   * Close linked GitHub issues and permanently delete linked Zoho bugs.
   * Only for an explicit request: deleting a snap does not call this.
   */
  async removeFromTrackers(links: TrackerLink[]): Promise<string[]> {
    const warnings: string[] = [];

    for (const link of links) {
      if (link.platform !== "github" && link.platform !== "zoho") continue;
      try {
        const connector = await this.getConnectorById(link.connectorId || "");
        if (!connector || !connector.enabled) {
          throw new Error("Connector not found or disabled");
        }
        if (link.platform === "github") {
          await this.closeGitHubIssue(connector, parseInt(link.externalId, 10));
        } else {
          await this.deleteZohoBug(connector, link.externalId);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.warn(`[Delete] Failed to remove from ${link.platform}:`, message);
        warnings.push(`${link.platform}: ${message}`);
      }
    }

    return warnings;
  }

  /**
   * Close (delete equivalent) a GitHub issue
   * Note: GitHub API doesn't support deleting issues, only closing them
   */
  async closeGitHubIssue(
    connector: Connector,
    issueNumber: number
  ): Promise<void> {
    const config = connector.config as {
      owner: string;
      repo: string;
      accessToken: string;
    };

    requireToken(connector);
    if (!config.owner || !config.repo) {
      throw new Error("GitHub connector not properly configured");
    }

    try {
      await axios.patch(
        `https://api.github.com/repos/${config.owner}/${config.repo}/issues/${issueNumber}`,
        { state: "closed" },
        {
          headers: {
            Authorization: `Bearer ${config.accessToken}`,
            Accept: "application/vnd.github.v3+json",
            "Content-Type": "application/json",
          },
        }
      );
    } catch (error) {
      log.error(
        "[GitHub] ✗ Failed to close issue:",
        error.response?.data || error.message
      );
      throw new Error(
        `Failed to close GitHub issue: ${error.response?.data?.message || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Delete a Zoho bug
   */
  async deleteZohoBug(connector: Connector, bugId: string): Promise<void> {
    const config = connector.config as ZohoConnectorConfig;

    requireToken(connector);
    if (!config.portalId || !config.projectId) {
      throw new Error("Zoho connector not properly configured");
    }

    try {
      await this.withZohoToken(connector, (accessToken) =>
        zohoService.deleteBug(
          accessToken,
          config.portalId,
          config.projectId,
          bugId
        )
      );
    } catch (error) {
      log.error("[Zoho] Delete error:", error);
      if (error.response?.status === 401) {
        throw new Error("Zoho access token is invalid or expired", {
          cause: error,
        });
      } else if (error.response?.status === 404) {
        throw new Error("Zoho bug not found", {
          cause: error,
        });
      }
      throw error;
    }
  }
}

export const connectorService = new ConnectorService();
