/**
 * Auth Service — Main Process
 *
 * Thin wrapper around Supabase Auth for the main process.
 * All network calls go through the custom fetch in supabase.ts. Supabase
 * wraps its failures, so we never need to catch raw network errors here.
 *
 * Public surface used by session.ts and background.ts:
 *   createUser / login / logout / getCurrentUser / updateUser /
 *   requestPasswordReset / setNewPassword /
 *   changePassword / deleteUser / githubSignIn / exchangeCodeForSession /
 *   getSession / setSession / hasAnyUser / getUserById
 */

import { User as SupabaseUser } from "@supabase/supabase-js";
import log from "electron-log";
import { clearStoredAuth, getSupabase } from "../utils/supabase";

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Shared public bucket for avatars and snap files. We reuse the snap-sync
 * bucket so a fresh Supabase project only needs ONE bucket to be created
 * by hand, instead of two. Avatars live under the "avatars/" prefix to keep
 * them separate from snap captures (which use "${userId}/${snapId}/...").
 */
const AVATAR_BUCKET = "snapflow-public-bucket";

/** Deep link that email links and OAuth redirects return to. */
const AUTH_CALLBACK_URL = "snapflow://auth/callback";

// Longer than the 10 s request timeout, so only the SDK's offline retry loop
// can reach it.
const SIGN_OUT_LIMIT_MS = 12_000;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Map a Supabase SDK user object to our lightweight AuthUser shape. */
function mapUser(u: SupabaseUser): AuthUser {
  return {
    id: u.id,
    name: u.user_metadata?.name ?? u.email?.split("@")[0] ?? "User",
    email: u.email!,
    avatarUrl: u.user_metadata?.avatar_url ?? undefined,
    createdAt: new Date(u.created_at),
    updatedAt: new Date(u.updated_at ?? u.created_at),
  };
}

/**
 * Returns a configured Supabase client or throws a consistent error.
 * Avoids repeating the same null-check boilerplate in every method.
 */
function requireSupabase() {
  const client = getSupabase();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Please check your environment variables."
    );
  }
  return client;
}

// ─── Service ──────────────────────────────────────────────────────────────────

class AuthService {
  // ── Account creation ────────────────────────────────────────────────────────

  async createUser(
    name: string,
    email: string,
    password: string
  ): Promise<{ user: AuthUser; needsEmailConfirmation: boolean }> {
    const supabase = requireSupabase();

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });

    if (error) {
      log.error("[Auth] signUp error:", error.message);
      if (error.message.toLowerCase().includes("already registered")) {
        throw new Error("An account with this email already exists.");
      }
      throw new Error(error.message);
    }

    if (!data.user) throw new Error("Sign-up succeeded but no user returned.");

    // No session means the project requires the email address to be confirmed.
    return {
      user: mapUser(data.user),
      needsEmailConfirmation: !data.session,
    };
  }

  // ── Password reset ───────────────────────────────────────────────────────────

  /** Email a link that opens the app so a new password can be chosen. */
  async requestPasswordReset(email: string): Promise<void> {
    const supabase = requireSupabase();

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: AUTH_CALLBACK_URL,
    });

    if (error) {
      log.error("[Auth] password reset request error:", error.message);
      throw new Error(error.message);
    }
  }

  /** Set a new password for the session opened by a reset link. */
  async setNewPassword(newPassword: string): Promise<void> {
    const supabase = requireSupabase();

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
  }

  // ── Sign-in ──────────────────────────────────────────────────────────────────

  async login(email: string, password: string): Promise<AuthUser> {
    const supabase = requireSupabase();

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      log.error("[Auth] signIn error:", error.message);
      const msg = error.message.toLowerCase();
      if (
        msg.includes("invalid_credentials") ||
        msg.includes("invalid login")
      ) {
        throw new Error("Invalid email or password.");
      }
      if (msg.includes("email not confirmed")) {
        throw new Error(
          "Please confirm your email address first. Check your inbox for the confirmation link."
        );
      }
      throw new Error(error.message);
    }

    if (!data.user) throw new Error("Sign-in succeeded but no user returned.");

    const user = mapUser(data.user);
    return user;
  }

  // ── Lookup ───────────────────────────────────────────────────────────────────

  /**
   * Look up a user by ID.
   *
   * Strategy (anon-key safe):
   *  1. If the requested ID matches the currently-authenticated user, return
   *     their live session data — zero extra queries.
   *  2. Otherwise query the `user_profiles` table which is readable by any
   *     authenticated user (populated by a DB trigger on auth.users).
   *     This avoids using auth.admin.getUserById which requires the service-role key.
   */
  async getUserById(userId: string): Promise<AuthUser | null> {
    const supabase = getSupabase();
    if (!supabase) return null;

    // Fast path: current user
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const sessionUser = sessionData?.session?.user;
      if (sessionUser && sessionUser.id === userId) {
        return mapUser(sessionUser);
      }
    } catch {
      // ignore, fall through
    }

    // Slow path: query public user_profiles table
    try {
      const { data, error } = await supabase
        .from("user_profiles")
        .select("id, name, email, avatar_url")
        .eq("id", userId)
        .single();

      if (error || !data) return null;

      return {
        id: data.id as string,
        name:
          (data.name as string) ||
          (data.email as string).split("@")[0] ||
          "User",
        email: data.email as string,
        avatarUrl: (data.avatar_url as string) ?? undefined,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Returns the locally-cached user matching the given email by comparing
   * against the current Supabase session user.  No separate DB query needed.
   */
  async getUserByEmail(email: string): Promise<AuthUser | null> {
    const supabase = getSupabase();
    if (!supabase) return null;

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user && user.email === email) return mapUser(user);
    return null;
  }

  // ── Current session / user ───────────────────────────────────────────────────

  /**
   * Returns the locally-cached session from the electron-store adapter.
   * Does NOT make a network request.
   */
  async getSession() {
    const supabase = getSupabase();
    if (!supabase) return null;

    const { data } = await supabase.auth.getSession();
    return data.session ?? null;
  }

  /**
   * Validates the current JWT with the Supabase server (network call).
   * Returns null instead of throwing when the network is unavailable —
   * the caller (session.ts) decides whether to fall back to the cached user.
   */
  async getCurrentUser(): Promise<AuthUser | null> {
    const supabase = getSupabase();
    if (!supabase) return null;

    try {
      const { data, error } = await supabase.auth.getUser();

      if (error) {
        // status === 0 means network unreachable (AbortError path from our custom fetch)
        if (error.status === 0) {
          log.warn("[Auth] getUser: server unreachable, returning null");
          return null;
        }
        log.error("[Auth] getUser error:", error.message);
        return null;
      }

      return data.user ? mapUser(data.user) : null;
    } catch {
      // Safety net — Supabase normally returns network failures as errors.
      log.warn("[Auth] getUser threw unexpectedly, returning null");
      return null;
    }
  }

  /**
   * Explicitly restores a session from stored tokens.
   * The SDK will attempt a network refresh if the access token is expired.
   * Returns both the session and the user object for efficient OAuth flows.
   */
  async setSession(accessToken: string, refreshToken: string) {
    const supabase = requireSupabase();

    const { data, error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) throw new Error(error.message);

    // Extract user from session to avoid subsequent network calls
    const user = data.session?.user ? mapUser(data.session.user) : null;
    return { session: data.session, user };
  }

  /** Returns true when there is an active Supabase session (no network call). */
  async hasAnyUser(): Promise<boolean> {
    const session = await this.getSession();
    return session !== null;
  }

  // ── Account management ───────────────────────────────────────────────────────

  async updateUser(
    _userId: string,
    updates: Partial<Pick<AuthUser, "name" | "email">>
  ): Promise<AuthUser> {
    const supabase = requireSupabase();

    const payload: Record<string, unknown> = {};
    if (updates.email) payload.email = updates.email;
    if (updates.name) payload.data = { name: updates.name };

    const { data, error } = await supabase.auth.updateUser(payload);

    if (error) {
      log.error("[Auth] updateUser error:", error.message);
      if (error.message.toLowerCase().includes("already in use")) {
        throw new Error("That email address is already in use.");
      }
      throw new Error(error.message);
    }

    if (!data.user) throw new Error("Update succeeded but no user returned.");

    const user = mapUser(data.user);
    return user;
  }

  async changePassword(
    currentPassword: string,
    newPassword: string
  ): Promise<void> {
    const supabase = requireSupabase();

    // Verify current password by re-authenticating first.
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) throw new Error("No authenticated user found.");

    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    });
    if (verifyError) throw new Error("Current password is incorrect.");

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
  }

  /**
   * Signs the user out.  Full account deletion requires a server-side Edge
   * Function (supabase.auth.admin.deleteUser) — out of scope for the client.
   */
  async deleteUser(_userId: string): Promise<void> {
    log.warn(
      "[Auth] deleteUser: client can only sign out. " +
        "Full deletion requires a Supabase Edge Function."
    );
    await this.logout();
  }

  // ── GitHub OAuth (LOGIN — not the sync connector) ───────────────────────────

  /**
   * Begin a GitHub OAuth flow via Supabase. Returns the OAuth redirect URL to
   * be opened in the system browser; the app completes the flow via the
   * `snapflow://auth/callback` deep link and exchangeCodeForSession.
   *
   * This is the "Sign in with GitHub" login button, using the GitHub OAuth
   * App configured in the Supabase Dashboard (Authentication → Providers).
   * It is unrelated to the separate GitHub sync connector in
   * `services/github.ts`, which uses its own GITHUB_CLIENT_ID/SECRET from `.env`.
   */
  async githubSignIn(): Promise<string> {
    const supabase = requireSupabase();

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: {
        redirectTo: AUTH_CALLBACK_URL,
        skipBrowserRedirect: true,
      },
    });

    if (error) throw new Error(error.message);
    if (!data?.url) throw new Error("Failed to generate GitHub OAuth URL.");

    return data.url;
  }

  mapSessionUser(user: SupabaseUser): AuthUser {
    return mapUser(user);
  }

  /** Exchange the PKCE code from the deep-link callback for a live session. */
  async exchangeCodeForSession(callbackUrl: string) {
    const supabase = requireSupabase();

    const { data, error } =
      await supabase.auth.exchangeCodeForSession(callbackUrl);
    if (error) throw new Error(error.message);

    return data.session;
  }

  // ── Avatar management ────────────────────────────────────────────────────────

  async uploadAvatar(
    userId: string,
    fileData: Buffer,
    mimeType: string,
    extension: string
  ): Promise<AuthUser> {
    const supabase = requireSupabase();

    // Avatars share the same public bucket as snap captures so no extra
    // Supabase setup is required. The "avatars/" prefix keeps them isolated
    // from snap files (which use "${userId}/${issueId}/...").
    const filePath = `avatars/${userId}/avatar.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(filePath, fileData, {
        contentType: mimeType,
        upsert: true,
      });

    if (uploadError) {
      log.error("[Auth] avatar upload error:", uploadError.message);
      throw new Error(uploadError.message);
    }

    const { data: urlData } = supabase.storage
      .from(AVATAR_BUCKET)
      .getPublicUrl(filePath);

    const avatarUrl = `${urlData.publicUrl}?t=${Date.now()}`;

    // Persist to auth user metadata and user_profiles
    const { data, error } = await supabase.auth.updateUser({
      data: { avatar_url: avatarUrl },
    });
    if (error) throw new Error(error.message);

    await supabase
      .from("user_profiles")
      .update({ avatar_url: avatarUrl })
      .eq("id", userId);

    const user = mapUser(data.user);
    return user;
  }

  async removeAvatar(userId: string): Promise<AuthUser> {
    const supabase = requireSupabase();

    // Remove all files under the user's avatar folder in the shared bucket
    const folder = `avatars/${userId}`;
    const { data: files } = await supabase.storage
      .from(AVATAR_BUCKET)
      .list(folder);

    if (files && files.length > 0) {
      const paths = files.map((f) => `${folder}/${f.name}`);
      await supabase.storage.from(AVATAR_BUCKET).remove(paths);
    }

    const { data, error } = await supabase.auth.updateUser({
      data: { avatar_url: null },
    });
    if (error) throw new Error(error.message);

    await supabase
      .from("user_profiles")
      .update({ avatar_url: null })
      .eq("id", userId);

    const user = mapUser(data.user);
    return user;
  }

  // ── Sign-out ─────────────────────────────────────────────────────────────────

  async logout(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<{ error: Error }>((resolve) => {
      timer = setTimeout(
        () => resolve({ error: new Error("Timed out") }),
        SIGN_OUT_LIMIT_MS
      );
    });

    try {
      const { error } = await Promise.race([supabase.auth.signOut(), limit]);
      if (error) {
        log.error("[Auth] signOut error:", error.message);
        // Offline with an expired token the SDK returns early and keeps the
        // stored session, which would sign the user back in on next launch.
        clearStoredAuth();
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

export const authService = new AuthService();
