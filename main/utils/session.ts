/**
 * Session Manager — Main Process
 *
 * Responsibilities:
 *  1. On startup: ask Supabase for the existing session (reads from
 *     electron-store via the custom adapter — no network unless token expired).
 *  2. Validate the session user against the server; fall back to the locally
 *     cached AuthUser if the network is unavailable or slow.
 *  3. Expose the current AuthUser synchronously to the rest of the main process.
 *  4. Listen to Supabase auth-state events to keep in-memory state current.
 *  5. On login/logout: update in-memory state + notify storage manager.
 *
 * What we deliberately DO NOT do here:
 *  • Mirror session tokens manually — the Supabase SDK + electron-store adapter
 *    in supabase.ts already own that persistence.
 *  • Refresh tokens manually — autoRefreshToken handles it automatically.
 *  • Judge a session by its access-token expiry — that token is replaced
 *    routinely. Only Supabase rejecting the session ends it.
 */

import { net } from "electron";
import Store from "electron-store";
import log from "electron-log";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { authService, type AuthUser } from "../services/auth";
import { getSupabase, type SupabaseClient } from "./supabase";
import { storageManager } from "./storage";
import { syncService } from "../services/sync";

// ─── Persistent store (user profile cache only) ───────────────────────────────

interface SessionCache {
  userId: string | null;
  user: AuthUser | null;
  expiresAt: number | null; // UNIX timestamp in milliseconds
}

const sessionStore = new Store<SessionCache>({
  name: "snapflow-session",
  defaults: { userId: null, user: null, expiresAt: null },
});

// How long startup waits for the network before using the cached user.
const STARTUP_WAIT_MS = 2_000;
// How long after launch server checks will wait for a pending startup restore.
const STARTUP_LIMIT_MS = 5_000;

// ─── SessionManager ───────────────────────────────────────────────────────────

class SessionManager {
  private currentUser: AuthUser | null = null;
  private listenerAttached = false;
  private isClearing = false;
  private initializationComplete = false;
  private restored: Promise<unknown> = Promise.resolve();
  private startupDeadline = 0;
  // Bumped on sign-in and sign-out so a slow startup restore cannot undo them.
  private accountVersion = 0;
  private sessionEndedHandler: (() => void) | null = null;
  private accountDroppedHandler: (() => void) | null = null;

  // ── Startup ────────────────────────────────────────────────────────────────

  /**
   * Restore session on app startup.
   *
   * Flow:
   *   getSession()  — reads tokens from electron-store, refreshing if expired
   *     └─ session found  → getUser() to validate with server
   *         ├─ success    → restore in-memory state, trigger background sync
   *         └─ offline    → fall back to cached user (best-effort)
   *     └─ network error  → fall back to cached user
   *     └─ no session     → clear stale cache, proceed to auth screen
   *
   * If the network is down or slow, the cached user is applied straight away
   * and the restore finishes in the background.
   */
  async initialize(): Promise<void> {
    this.startupDeadline = Date.now() + STARTUP_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const supabase = getSupabase();
      if (!supabase) {
        log.warn("[Session] Supabase not available — skipping session restore");
        return;
      }

      const version = this.accountVersion;
      const restored = this.restore(supabase, version)
        .catch((err) => log.error("[Session] Error restoring session:", err))
        .then(() => "restored" as const);
      this.restored = restored;
      const waited = new Promise<"waiting">((resolve) => {
        timer = setTimeout(
          () => resolve("waiting"),
          net.isOnline() ? STARTUP_WAIT_MS : 0
        );
      });

      if (
        (await Promise.race([restored, waited])) === "waiting" &&
        version === this.accountVersion
      ) {
        await this.restoreFromCache();
      }
    } finally {
      clearTimeout(timer);
      this.attachAuthListener();
      this.initializationComplete = true;
    }
  }

  private async restore(
    supabase: SupabaseClient,
    version: number
  ): Promise<void> {
    let result: Awaited<ReturnType<typeof supabase.auth.getSession>>;
    try {
      result = await supabase.auth.getSession();
    } catch (err) {
      log.warn("[Session] getSession threw, going offline:", err);
      if (version === this.accountVersion) await this.restoreFromCache();
      return;
    }
    if (version !== this.accountVersion) return;

    const { data, error } = result;
    if (error && isAuthRetryableFetchError(error)) {
      log.warn("[Session] Network unreachable at startup, going offline");
      await this.restoreFromCache();
      return;
    }
    if (error || !data.session) {
      if (error) log.error("[Session] getSession error:", error.message);
      this.endSession();
      return;
    }

    const session = data.session;
    this.writeExpiry(session.expires_at);

    let user = await authService.getCurrentUser();
    if (version !== this.accountVersion) return;

    if (!user) {
      // The server may have rejected the session, which removes it.
      const check = await supabase.auth.getSession();
      if (version !== this.accountVersion) return;
      if (!check.data.session && !check.error) {
        this.endSession();
        return;
      }
      user = this.getCachedUser() ?? authService.mapSessionUser(session.user);
      log.warn("[Session] Server unreachable — restoring locally:", user.email);
    }

    await this.applyUser(user);
    // Background cloud sync — non-blocking, best-effort. Pulls cloud snaps
    // for the user's primary workspace so that a fresh device sees synced
    // state on launch. The home page also fires syncFromCloud on workspace
    // activation, so this is belt-and-suspenders for the initial paint.
    this.syncFromCloudOnLogin(user.id).catch((err) =>
      log.warn("[Session] Background sync failed:", err)
    );
  }

  /**
   * Called when the cached access token has expired, for example after sleep.
   * Refreshes it, and ends the session only if Supabase no longer accepts it.
   */
  async refreshSession(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;

    const version = this.accountVersion;
    const { data, error } = await supabase.auth.getSession();
    if (version !== this.accountVersion) return;

    if (data.session) {
      this.writeExpiry(data.session.expires_at);
      return;
    }
    if (error && isAuthRetryableFetchError(error)) return;
    this.endSession();
  }

  /** Register a callback for a session that ends without the user signing out. */
  onSessionEnded(handler: () => void): void {
    this.sessionEndedHandler = handler;
  }

  /**
   * Register a callback for a stored account that is rejected, or replaced by a
   * different one.
   */
  onAccountDropped(handler: () => void): void {
    this.accountDroppedHandler = handler;
  }

  // ── Auth state listener ────────────────────────────────────────────────────

  private attachAuthListener(): void {
    if (this.listenerAttached) return;

    const supabase = getSupabase();
    if (!supabase) {
      log.warn(
        "[Session] Cannot attach auth listener — Supabase not initialised"
      );
      return;
    }

    supabase.auth.onAuthStateChange(async (event, session) => {
      switch (event) {
        case "TOKEN_REFRESHED":
          // Tokens are already written back to electron-store by the SDK adapter.
          // Update the expiry time in our cache.
          this.writeExpiry(session?.expires_at);
          break;

        case "SIGNED_IN":
          if (session?.user) {
            this.writeExpiry(session.expires_at);
            if (session.user.id !== this.currentUser?.id) {
              const user = authService.mapSessionUser(session.user);
              log.info("[Session] SIGNED_IN:", user.email);
              await this.applyUser(user);
            }
          } else if (session) {
            log.warn("[Session] SIGNED_IN: No user in session");
          }
          break;

        case "SIGNED_OUT":
          // The SDK has already removed the session, so only local state is
          // left. Calling signOut() from here can deadlock the SDK.
          log.info("[Session] SIGNED_OUT");
          this.endSession();
          break;
      }
    });

    this.listenerAttached = true;
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Call after a successful login (email/password or OAuth).
   * Persists the user to cache and sets up storage paths.
   */
  async setUser(user: AuthUser): Promise<void> {
    this.accountVersion++;
    this.restored = Promise.resolve();
    await this.applyUser(user);
    this.attachAuthListener();

    // Pull cloud snaps for the user's primary workspace after explicit login.
    // Best-effort; never blocks the login flow.
    this.syncFromCloudOnLogin(user.id).catch((err) =>
      log.warn("[Session] Cloud sync after setUser failed:", err)
    );
  }

  getUser(): AuthUser | null {
    return this.currentUser;
  }

  getUserId(): string | null {
    return this.currentUser?.id ?? null;
  }

  isAuthenticated(): boolean {
    return this.currentUser !== null;
  }

  isInitialized(): boolean {
    return this.initializationComplete;
  }

  /**
   * Run a server check for the signed-in user once startup restore has settled.
   * Rejects when offline, signed out, restore outlasts the startup time, or
   * there is no usable session to query with.
   */
  async afterRestore<T>(check: (userId: string) => Promise<T>): Promise<T> {
    if (!net.isOnline()) throw new Error("Server unreachable: offline");

    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Server unreachable: timed out")),
        Math.max(0, this.startupDeadline - Date.now())
      );
    });

    try {
      await Promise.race([this.restored, limit]);
    } finally {
      clearTimeout(timer);
    }

    const userId = this.getUserId();
    if (!userId) throw new Error("User not authenticated");

    // Without a session the SDK queries anonymously, which returns no rows.
    const result = await getSupabase()?.auth.getSession();
    if (!result?.data.session) {
      throw new Error("Server unreachable: no session");
    }
    return check(userId);
  }

  /**
   * Synchronous pre-flight check — reads from cache without any network call.
   * Used by main.ts to pick the initial route without waiting for initialize().
   */
  hasStoredSession(): boolean {
    return (sessionStore as any).get("userId") !== null;
  }

  /**
   * Sign the user out: clears in-memory + cached state and calls Supabase signOut.
   * Guarded against re-entrant calls.
   */
  async clearUser(): Promise<void> {
    if (this.isClearing) return;
    this.isClearing = true;

    try {
      this.accountVersion++;
      this.clearLocalState();

      try {
        await authService.logout();
      } catch (err) {
        log.error("[Session] Error during Supabase signOut:", err);
      }
    } finally {
      this.isClearing = false;
    }
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private clearLocalState(): void {
    this.currentUser = null;
    storageManager.clearCurrentUser();
    this.clearCache();
  }

  private endSession(): void {
    const wasSignedIn = this.currentUser !== null;
    if (wasSignedIn || this.hasStoredSession()) this.accountDroppedHandler?.();
    this.clearLocalState();
    if (wasSignedIn) this.sessionEndedHandler?.();
  }

  private writeExpiry(expiresAtSeconds: number | undefined): void {
    if (!expiresAtSeconds) return;
    (sessionStore as any).set("expiresAt", expiresAtSeconds * 1000);
  }

  /**
   * Apply a resolved user: set in-memory state, update storage manager,
   * and write the user profile to the cache store.
   */
  private async applyUser(user: AuthUser): Promise<void> {
    const previous = this.getCachedUser();
    if (previous && previous.id !== user.id) this.accountDroppedHandler?.();
    this.currentUser = user;
    storageManager.setCurrentUser(user.id);
    await storageManager.ensureDirectories();
    this.writeCache(user);
  }

  /** Attempt to restore in-memory state from the local cache only. */
  private async restoreFromCache(): Promise<void> {
    const user = this.getCachedUser();
    if (user) {
      log.info("[Session] Restored from cache (offline):", user.email);
      this.currentUser = user;
      storageManager.setCurrentUser(user.id);
      await storageManager.ensureDirectories();
    }
  }

  private getCachedUser(): AuthUser | null {
    return ((sessionStore as any).get("user") as AuthUser | undefined) ?? null;
  }

  private writeCache(user: AuthUser): void {
    (sessionStore as any).set("user", user);
    (sessionStore as any).set("userId", user.id);
  }

  private clearCache(): void {
    (sessionStore as any).set("user", null);
    (sessionStore as any).set("userId", null);
    (sessionStore as any).set("expiresAt", null);
  }

  /**
   * Returns the session expiry time (UNIX timestamp in ms), or null if unavailable.
   * Used by the renderer to show expiry warnings.
   */
  getSessionExpiryTime(): number | null {
    return (
      ((sessionStore as any).get("expiresAt") as number | undefined) ?? null
    );
  }

  /**
   * Returns true if session is expiring within the next N minutes (default 30).
   */
  isSessionExpiringsoon(minutesBuffer: number = 30): boolean {
    const expiresAt = this.getSessionExpiryTime();
    if (!expiresAt) return false;

    const now = Date.now();
    const bufferMs = minutesBuffer * 60 * 1000;
    return now + bufferMs >= expiresAt;
  }

  /** Download cloud captures for the user after login — best-effort. */
  private async syncFromCloudOnLogin(userId: string): Promise<void> {
    try {
      const result = await syncService.fetchFromCloud(userId);
      if (!result.success) {
        log.warn(`[Session] Cloud sync errors: ${result.errors.join(", ")}`);
      }
    } catch (err) {
      log.error("[Session] Cloud sync failed:", err);
      // Don't rethrow — sync failure must never block login
    }
  }
}

export const sessionManager = new SessionManager();
