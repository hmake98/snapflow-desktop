/**
 * Supabase Client — Main Process (Electron)
 *
 * Key design decisions based on the official Supabase docs:
 *
 * 1. STORAGE  — electron-store is used as a custom storage adapter so the
 *    Supabase SDK can persist & restore sessions across app restarts without
 *    touching the renderer's localStorage.
 *
 * 2. FETCH    — A custom fetch wrapper adds a timeout. Network failures on
 *    auth requests are thrown, which Supabase reports as
 *    AuthRetryableFetchError and leaves the stored session in place.
 *
 * 3. AUTO-REFRESH — autoRefreshToken is kept ON.  The custom fetch above
 *    ensures that refresh failures on poor networks are handled gracefully.
 *
 * 4. SINGLETON — one client instance per process, stored on `global` so that
 *    hot-reload doesn't create duplicates. Separate clients would each refresh
 *    the same rotating refresh token and end the session.
 */

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import Store from "electron-store";
import log from "electron-log";
import { net } from "electron";

// ─── Global singleton (prevents duplicates during hot-reload) ────────────────
declare global {
  var __supabaseClient: SupabaseClient | undefined;
}

// ─── electron-store for session persistence ──────────────────────────────────
const supabaseStore = new Store<Record<string, string>>({
  name: "snapflow-supabase-storage",
  defaults: {},
});

// ─── Network-error helpers ───────────────────────────────────────────────────

/**
 * Returns true when `err` is a connectivity/timeout error from Node's undici
 * HTTP stack or any well-known network-failure code.
 */
function isNetworkOrTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;

  const msg = err.message.toLowerCase();
  if (
    msg.includes("fetch failed") ||
    msg.includes("connect timeout") ||
    msg.includes("network request failed") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.startsWith("net::")
  ) {
    return true;
  }

  // undici surfaces the real code on err.cause
  const cause = (err as NodeJS.ErrnoException & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as NodeJS.ErrnoException).code ?? "";
    // UND_ERR_CONNECT_TIMEOUT, UND_ERR_SOCKET, etc.
    if (
      code.startsWith("UND_ERR") ||
      code === "ECONNREFUSED" ||
      code === "ENOTFOUND" ||
      code === "ETIMEDOUT"
    ) {
      return true;
    }
  }

  return false;
}

// ─── Custom fetch with timeout ───────────────────────────────────────────────

/**
 * Wraps Electron's `net.fetch` with an AbortController-based timeout.
 *
 * Connectivity failures are reported differently by request type:
 *  • Auth requests throw. The auth SDK treats a thrown fetch as retryable and
 *    keeps the stored session, whereas any not-ok response to a token refresh
 *    can make it delete the session.
 *  • Other requests get a status-0 response, so queries fail at once instead
 *    of going through the query SDK's retry delays.
 */
function buildFetchWithTimeout(timeoutMs: number) {
  const networkErrorMessage = "Network request failed (offline/unreachable)";
  const networkErrorResponse = {
    ok: false as const,
    status: 0,
    headers: new Headers(),
    json: async () => ({
      error: "network_error",
      error_description: networkErrorMessage,
    }),
    text: async () => "network_error",
  } as unknown as Response;

  return async (
    url: RequestInfo | URL,
    options?: RequestInit
  ): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // net.fetch uses Chromium's network stack and the OS trust store, so it
      // works behind TLS-inspecting corporate proxies where Node's fetch fails
      // with UNABLE_TO_GET_ISSUER_CERT_LOCALLY.
      const response = await net.fetch(
        typeof url === "string" ? url : url.toString(),
        {
          ...options,
          signal: controller.signal,
        }
      );
      return response;
    } catch (err) {
      if (
        isNetworkOrTimeoutError(err) ||
        (err instanceof Error &&
          (err.name === "AbortError" || err.name === "TimeoutError"))
      ) {
        const cause = (err as { cause?: { code?: string; message?: string } })
          .cause;
        log.warn(
          "[Supabase] fetch failed:",
          typeof url === "string" ? new URL(url).host : "(request)",
          err instanceof Error ? err.name : "",
          cause?.code ?? cause?.message ?? (err as Error).message
        );
        const href = typeof url === "string" ? url : url.toString();
        if (new URL(href).pathname.startsWith("/auth/")) {
          throw new Error(networkErrorMessage, { cause: err });
        }
        return networkErrorResponse;
      }
      // Non-network errors (programming mistakes, etc.) should still surface.
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
}

// ─── electron-store storage adapter ─────────────────────────────────────────

/**
 * Supabase docs recommend a custom `storage` adapter when running outside a
 * browser (no localStorage).  This adapter stores all Supabase auth keys in
 * a dedicated electron-store file ("snapflow-supabase-storage").
 *
 * The `typeof window !== "undefined"` guard makes the adapter a no-op in
 * renderer frames — the renderer uses its own localStorage-backed client.
 */
const electronStoreAdapter = {
  getItem(key: string): string | null {
    if (typeof window !== "undefined") return null;
    return ((supabaseStore as any).get(key) as string | undefined) ?? null;
  },
  setItem(key: string, value: string): void {
    if (typeof window !== "undefined") return;
    (supabaseStore as any).set(key, value);
  },
  removeItem(key: string): void {
    if (typeof window !== "undefined") return;
    (supabaseStore as any).delete(key);
  },
};

// ─── Client factory ───────────────────────────────────────────────────────────

function createSupabaseClient(): SupabaseClient | null {
  const supabaseUrl = process.env.SUPABASE_URL ?? "";
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY ?? "";

  if (!supabaseUrl || !supabaseAnonKey) {
    log.warn(
      "[Supabase] ⚠️  SUPABASE_URL / SUPABASE_ANON_KEY not set — " +
        'Supabase features will be unavailable. Run "npm run seed-secrets".'
    );
    return null;
  }

  const client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      /**
       * autoRefreshToken — keep ON so the SDK proactively refreshes the JWT
       * before it expires.
       */
      autoRefreshToken: true,

      /**
       * persistSession — keep ON so the SDK writes updated tokens back to
       * our electron-store adapter after every successful refresh.
       */
      persistSession: true,

      /**
       * detectSessionInUrl — OFF in Electron (no browser URL bar).
       */
      detectSessionInUrl: false,

      /**
       * Custom storage backed by electron-store so sessions survive restarts.
       */
      storage: electronStoreAdapter,
    },

    global: {
      /** 10-second timeout per request. */
      fetch: buildFetchWithTimeout(10_000),
    },
  });

  log.info("[Supabase] Client initialised ✓");
  return client;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Returns the singleton Supabase client for the main process.
 *
 * Lazily created on first call, then reused for the life of the process.
 */
export function getSupabase(): SupabaseClient | null {
  if (global.__supabaseClient) {
    return global.__supabaseClient;
  }

  const client = createSupabaseClient();
  if (!client) return null;

  global.__supabaseClient = client;

  return client;
}

/** Removes the persisted session from this device without contacting the server. */
export function clearStoredAuth(): void {
  (supabaseStore as any).clear();
}

/**
 * Returns a Supabase client initialised with the service-role key.
 * This bypasses Row-Level Security and grants access to auth.admin APIs
 * (e.g. inviteUserByEmail).  Only use in the main process — never expose
 * to the renderer.
 *
 * Returns null if SUPABASE_SERVICE_ROLE_KEY is not set.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const supabaseUrl = process.env.SUPABASE_URL ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

  if (!supabaseUrl || !serviceRoleKey) {
    log.warn(
      "[Supabase] ⚠️  SUPABASE_SERVICE_ROLE_KEY not set — " +
        "admin operations (e.g. invite emails) will be unavailable."
    );
    return null;
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      fetch: buildFetchWithTimeout(10_000),
    },
  });
}

export type { SupabaseClient };
