/**
 * Simplified three-level role model.
 *
 *  owner  – created the workspace/tenant; has all permissions
 *  admin  – can manage workspace settings, invite/remove members, change roles
 *  member – can create, view, and capture snaps; cannot manage workspace
 *
 * Legacy roles (pm | qa | dev | client) were collapsed into "member".
 * The DB migration coerces old rows automatically.
 */
export type UserRole = "owner" | "admin" | "member";

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

/**
 * Sign-in as the window sees it. `off`: this build has no account server.
 * `unverified`: signed in, but the emailed link has not been used yet.
 */
export interface AccountState {
  status: "off" | "signed-out" | "unverified" | "signed-in";
  name: string;
  email: string;
  /** A password reset link was opened; a new password can be chosen. */
  resetReady: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  description?: string;
  logoUrl?: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  description?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  role: UserRole;
  joinedAt: string;
}

export interface WorkspaceMemberWithUser extends WorkspaceMember {
  user: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string;
  };
}

export interface WorkspaceWithRole extends Workspace {
  role: UserRole;
  tenantName?: string;
}

export interface WorkspaceWithMembers extends Workspace {
  members?: WorkspaceMember[];
  currentUserRole?: UserRole;
}

/** Active window/app context captured alongside each session screenshot */
export interface WindowContext {
  appName: string;
  windowTitle: string;
  url?: string;
}

export interface SessionSnapData {
  sessionId: string;
  duration: number;
  screenshotCount: number;
  eventCount: number;
  screenshotPaths: string[];
  /** Set by versions that had cloud sync; no longer written. */
  cloudScreenshotUrls?: string[];
  timeline: unknown[];
  /**
   * Per-screenshot window/app metadata captured at the moment each
   * screenshot was taken. Parallel array to screenshotPaths.
   */
  windowContexts?: WindowContext[];
}

export interface Snap {
  id: string;
  workspaceId: string;
  createdBy: string;
  title: string;
  description?: string;
  type: "screenshot" | "session";
  timestamp: string;
  filePath: string;
  thumbnailPath?: string;
  cloudFileUrl?: string;
  cloudThumbnailUrl?: string;
  syncStatus: "local" | "synced" | "syncing" | "failed";
  syncedTo?: {
    platform: string;
    externalId: string;
    url?: string;
    connectorId?: string;
  }[];
  tags?: string[];
  sessionData?: SessionSnapData;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

// Backwards compatibility alias
export type Issue = Snap;

// Tokens are kept encrypted by the main process and never sent to screens,
// so they are present only on the main-process side.
export interface GitHubConnectorConfig {
  accessToken?: string;
  owner: string;
  repo: string;
}

export interface ZohoConnectorConfig {
  accessToken?: string;
  refreshToken?: string;
  portalId: string;
  projectId: string;
  portalName?: string;
  projectName?: string;
  apiDomain?: string;
  accountsServer?: string;
}

export interface Connector {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  type: "github" | "zoho";
  enabled: boolean;
  config: GitHubConnectorConfig | ZohoConnectorConfig;
  /** Set for screens: this computer holds no token for the tracker. */
  needsSignIn?: boolean;
  lastSyncAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** What a Code Source is in the product it belongs to; used to pick the right one. */
export type CodeSourceRole =
  "frontend" | "backend" | "service" | "shared-lib" | "other";

export type CodeSourceCommand =
  "setup" | "format" | "lint" | "typecheck" | "test" | "build";

export type CodeSourceCommands = Partial<Record<CodeSourceCommand, string>>;

/** What setup finds in a Code Source's own files. The user can edit all of it. */
export interface CodeSourceDetails {
  language?: string;
  packageManager?: string;
  description?: string;
  commands: CodeSourceCommands;
}

/** One step of reading a Code Source: the folder and git, its manifests, its guides. */
export type CodeSourceSetupStep = "check" | "detect" | "read";

/** A GitHub repository or local folder attached to a Workspace. */
export interface CodeSource extends CodeSourceDetails {
  id: string;
  workspaceId: string;
  kind: "github" | "folder";
  name: string;
  /** folder: the user's own folder, resolved. SnapFlow only ever reads it. */
  path: string;
  /** The GitHub repository `origin` points to. */
  repo?: { owner: string; name: string };
  role: CodeSourceRole;
  urlPatterns?: string[];
  logPaths?: string[];
  git: boolean;
  /** Set when `path` is a folder inside a repository rather than its top. */
  gitRoot?: string;
  defaultBranch?: string;
  /** What setup last found, so a later refresh can tell the user's edits apart. */
  detected?: CodeSourceDetails;
  /** Guides found, such as CLAUDE.md. Read, never created or changed. */
  guides?: string[];
  /** How the last setup ended; absent until one has finished. */
  setup?: {
    state: "ready" | "error";
    error?: string;
    finishedAt: string;
  };
  index: {
    state: "none" | "building" | "ready" | "stale" | "error";
    commit?: string;
  };
  createdAt: string;
  updatedAt: string;
}

/** How far agents can go with a Code Source (docs/specs/01-code-sources.md). */
export type CodeSourceDelivery = "draft-pr" | "patch" | "analysis-only";

/** A Code Source as `source:*` returns it. */
export interface CodeSourceView extends CodeSource {
  delivery: CodeSourceDelivery;
  /** The Workspace's GitHub connector a pull request would use. */
  connectorId?: string;
  /** The setup step running now, if any. */
  runningStep: CodeSourceSetupStep | null;
}

export interface CodeSourceUpdates {
  name?: string;
  role?: CodeSourceRole;
  description?: string;
  urlPatterns?: string[];
  language?: string;
  packageManager?: string;
  /** An empty command removes it. */
  commands?: CodeSourceCommands;
}

/** Sent as `source:progress` while a Code Source is being set up. */
export interface CodeSourceProgress {
  sourceId: string;
  workspaceId: string;
  state: "running" | "ready" | "error";
  step: CodeSourceSetupStep;
  error?: string;
}

export interface CaptureOptions {
  mode: "fullscreen" | "window" | "region";
  windowId?: string;
  bounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface AppSettings {
  storagePath: string;
  defaultCaptureMode: "fullscreen" | "window" | "region";
  autoSync?: boolean;
  shortcuts: {
    captureScreenshot: string;
    openApp: string;
  };
}

export interface OnboardingStatus {
  hasTenant: boolean;
  hasWorkspace: boolean;
  hasConnector: boolean;
  isComplete: boolean;
  currentStep: number; // 1=tenant, 2=invite, 3=workspace, 4=connectors
  userType?: "owner" | "member"; // owner = owns tenant, member = invited to workspace
  tenant?: Tenant;
  workspace?: Workspace;
}

export type IPCChannel =
  | "user:get"
  | "tenant:create"
  | "tenant:list"
  | "tenant:get"
  | "tenant:update"
  | "workspace:create"
  | "workspace:list"
  | "workspace:get"
  | "workspace:update"
  | "workspace:delete"
  | "workspace:get-user-workspaces"
  | "onboarding:get-status"
  | "onboarding:set-step"
  | "onboarding:complete"
  | "snap:create"
  | "snap:list"
  | "snap:update"
  | "snap:delete"
  | "issue:create"
  | "issue:list"
  | "issue:update"
  | "issue:delete"
  | "issue:delete-from-tracker"
  | "capture:screenshot"
  | "clipboard:paste-bug"
  | "clipboard:copy-bug-data"
  | "connector:list"
  | "connector:add"
  | "connector:update"
  | "connector:delete"
  | "connector:validate-github"
  | "connector:validate-zoho"
  | "connector:zoho-signin"
  | "connector:get-zoho-portals"
  | "connector:get-zoho-projects"
  | "connector:github-signin"
  | "connector:get-github-repos"
  | "connector:get-github-user"
  | "connector:github-use-token"
  | "connector:get-zoho-app"
  | "connector:set-zoho-app"
  | "connector:clear-zoho-app"
  | "sync:snap"
  | "sync:issue"
  | "settings:get"
  | "settings:update"
  | "app:quit"
  | "app:show-window"
  | "app:hide-window";

/** The user's installed Claude Code, as `agent:status` reports it. */
export interface ClaudeStatus {
  state: "ready" | "missing" | "too-old" | "signed-out" | "unavailable";
  message: string;
  action:
    "install" | "choose-path" | "update" | "sign-in" | "check-again" | null;
  path: string | null;
  foundBy: "setting" | "known-location" | "login-shell" | null;
  version: string | null;
  minimumVersion: string;
  authMethod: string | null;
  chosenPath: string | null;
  helpUrl: string | null;
  checkedAt: number;
  detail?: string;
}

/** One cited piece of evidence, as `agent:analyze` returns it. */
export interface AnalysisEvidence {
  kind: "frame" | "console" | "network" | "log" | "code" | "step";
  ref: string;
  label: string;
  /** The Snap image to show: 0 for a screenshot, the frame in a Session. */
  frameIndex?: number;
  /** False when the Snap holds nothing by that name. */
  found: boolean;
}

/** A finished analysis of one Snap (docs/specs/03-analysis.md). */
export interface AnalysisRecord {
  id: string;
  snapId: string;
  workspaceId: string;
  createdAt: string;
  model: string;
  result: {
    title: string;
    summary: string;
    observed: string;
    expected: string;
    stepsToReproduce: string[];
    causes: {
      description: string;
      confidence: "high" | "medium" | "low";
      evidence: AnalysisEvidence[];
      guess: boolean;
    }[];
    affectedSources: { sourceId: string; files: string[]; reason: string }[];
    severity: "critical" | "high" | "medium" | "low";
    missing: string[];
    questions: string[];
    suspiciousContent: boolean;
  };
}

/** What `agent:list-analyses` returns for one Snap. */
export interface AnalysisHistory {
  records: AnalysisRecord[];
  running: boolean;
}

export type AnalysisOutcome =
  | { status: "done"; record: AnalysisRecord }
  | {
      status: "failed";
      reason: string;
      message: string;
      action: "sign-in" | "wait" | "retry" | "check-again";
      resetsAt?: number;
    };
