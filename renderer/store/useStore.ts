import { create } from "zustand";
import type {
  AccountState,
  User,
  Issue,
  Connector,
  Workspace,
  UserRole,
  // ShowPickerPayload,
} from "../types";
import { loadTrackerQueue, saveTrackerQueue } from "../utils/tracker-queue";

export type QueuedSyncType = "syncIssue" | "syncIssueToZoho";

export interface QueuedSync {
  id: string;
  type: QueuedSyncType;
  params: Record<string, string>;
  addedAt: string;
  /** Set when the sync was tried and refused; it waits for a retry. */
  failedAt?: string;
  error?: string;
}

interface AppState {
  // Sign-in state; null until the main process has answered
  account: AccountState | null;
  setAccount: (account: AccountState | null) => void;

  // User state
  user: User | null;
  setUser: (user: User | null) => void;

  // Current user's role in the active workspace
  currentUserRole: UserRole | null;
  setCurrentUserRole: (role: UserRole | null) => void;

  // Active workspace state (persisted across pages)
  activeWorkspace: Workspace | null;
  setActiveWorkspace: (workspace: Workspace | null) => void;

  // Replaced by every reset, so watchAccount() can tell a load is stale
  syncedWorkspaces: Set<string>;

  /**
   * Reset ALL state to initial values, so nothing loaded before the reset is
   * applied after it.
   */
  resetStore: () => void;

  // Issues state
  issues: Issue[];
  setIssues: (issues: Issue[]) => void;
  addIssue: (issue: Issue) => void;
  updateIssue: (issueId: string, updates: Partial<Issue>) => void;
  deleteIssue: (issueId: string) => void;

  // Connectors state
  connectors: Connector[];
  setConnectors: (connectors: Connector[]) => void;
  addConnector: (connector: Connector) => void;
  updateConnector: (connectorId: string, updates: Partial<Connector>) => void;
  deleteConnector: (connectorId: string) => void;

  // UI state
  isLoading: boolean;
  setIsLoading: (loading: boolean) => void;

  // Workspace refresh signal — increment to force WorkspaceSwitcher to re-fetch
  workspaceRefreshSignal: number;
  triggerWorkspaceRefresh: () => void;

  // Network / offline state
  isOnline: boolean;
  setIsOnline: (online: boolean) => void;

  // Sync queue (operations queued while offline)
  syncQueue: QueuedSync[];
  addToSyncQueue: (item: Omit<QueuedSync, "id" | "addedAt">) => void;
  removeFromSyncQueue: (id: string) => void;
  markSyncFailed: (id: string, error: string) => void;
  retrySync: (id: string) => void;
  clearSyncQueue: () => void;
}

export const useStore = create<AppState>((set) => ({
  // Sign-in state
  account: null,
  setAccount: (account) => set({ account }),

  // User state
  user: null,
  setUser: (user) => set({ user }),

  // Current user role
  currentUserRole: null,
  setCurrentUserRole: (currentUserRole) => set({ currentUserRole }),

  // Active workspace
  activeWorkspace: null,
  setActiveWorkspace: (activeWorkspace) => set({ activeWorkspace }),

  // Stale-load tracking (see watchAccount)
  syncedWorkspaces: new Set(),

  // Reset everything
  resetStore: () =>
    set({
      user: null,
      currentUserRole: null,
      activeWorkspace: null,
      syncedWorkspaces: new Set(),
      issues: [],
      connectors: [],
      isLoading: false,
      workspaceRefreshSignal: 0,
      syncQueue: [],
    }),

  // Issues state
  issues: [],
  setIssues: (issues) => set({ issues }),
  addIssue: (issue) => set((state) => ({ issues: [issue, ...state.issues] })),
  updateIssue: (issueId, updates) =>
    set((state) => ({
      issues: state.issues.map((issue) =>
        issue.id === issueId ? { ...issue, ...updates } : issue
      ),
    })),
  deleteIssue: (issueId) =>
    set((state) => ({
      issues: state.issues.filter((issue) => issue.id !== issueId),
    })),

  // Connectors state
  connectors: [],
  setConnectors: (connectors) => set({ connectors }),
  addConnector: (connector) =>
    set((state) => ({ connectors: [...state.connectors, connector] })),
  updateConnector: (connectorId, updates) =>
    set((state) => ({
      connectors: state.connectors.map((connector) =>
        connector.id === connectorId ? { ...connector, ...updates } : connector
      ),
    })),
  deleteConnector: (connectorId) =>
    set((state) => ({
      connectors: state.connectors.filter((c) => c.id !== connectorId),
    })),

  // UI state
  isLoading: false,
  setIsLoading: (loading) => set({ isLoading: loading }),

  // Workspace refresh signal
  workspaceRefreshSignal: 0,
  triggerWorkspaceRefresh: () =>
    set((state) => ({
      workspaceRefreshSignal: state.workspaceRefreshSignal + 1,
    })),

  // Network / offline state
  isOnline: true,
  setIsOnline: (isOnline) => set({ isOnline }),

  // Sync queue; GitHub and Zoho filings survive a restart
  syncQueue: loadTrackerQueue(),
  addToSyncQueue: (item) =>
    set((state) => ({
      syncQueue: [
        ...state.syncQueue,
        {
          ...item,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          addedAt: new Date().toISOString(),
        },
      ],
    })),
  removeFromSyncQueue: (id) =>
    set((state) => ({
      syncQueue: state.syncQueue.filter((q) => q.id !== id),
    })),
  markSyncFailed: (id, error) =>
    set((state) => ({
      syncQueue: state.syncQueue.map((q) =>
        q.id === id ? { ...q, failedAt: new Date().toISOString(), error } : q
      ),
    })),
  retrySync: (id) =>
    set((state) => ({
      syncQueue: state.syncQueue.map((q) =>
        q.id === id ? { ...q, failedAt: undefined, error: undefined } : q
      ),
    })),
  clearSyncQueue: () => set({ syncQueue: [] }),
}));

useStore.subscribe((state, previous) => {
  if (state.syncQueue !== previous.syncQueue) {
    saveTrackerQueue(state.syncQueue);
  }
});

/**
 * Returns a check for whether the store has been reset since this call. Anything
 * requested before a reset belongs to the previous account.
 */
export function watchAccount(): () => boolean {
  const { syncedWorkspaces } = useStore.getState();
  return () => useStore.getState().syncedWorkspaces !== syncedWorkspaces;
}
