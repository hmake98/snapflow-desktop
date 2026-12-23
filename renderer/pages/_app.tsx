import React, { useEffect } from "react";
import type { AppProps } from "next/app";
import { useRouter } from "next/router";
import { TooltipProvider } from "../components/ui/Tooltip";
import { SplashScreen } from "../components/ui/SplashScreen";
import { ToastHost } from "../components/ui/Toast";
import { useStore, watchAccount } from "../store/useStore";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { refreshFeatureFlags } from "../hooks/useFeatureFlags";
import { activateWorkspace } from "../utils/active-workspace";
import { needsSignIn } from "../utils/account";

import "../styles/globals.css";

// Overlay/utility routes that skip the startup checks.
// Checked synchronously so these windows never flash the splash screen.
// IMPORTANT: every route that runs in its own BrowserWindow (not the main
// window) MUST be listed here so it skips the startup/splash-screen flow.
const OVERLAY_ROUTES = [
  "/area-capture",
  "/window-capture",
  "/session-hud",
  "/500",
];

// Routes that are utility/overlay windows — no traffic light bar on these.
const NO_TITLEBAR_ROUTES = ["/area-capture", "/window-capture", "/session-hud"];

function MyApp({ Component, pageProps }: AppProps) {
  const router = useRouter();
  useNetworkStatus();
  const showTitleBar = !NO_TITLEBAR_ROUTES.some((r) =>
    router.pathname.startsWith(r)
  );
  // Use router.pathname (consistent between SSR and client) to avoid hydration mismatch.
  // Initialize synchronously for overlay routes so they never flash the splash screen.
  const isOverlay = OVERLAY_ROUTES.some((r) => router.pathname.includes(r));
  const [authChecked, setAuthChecked] = React.useState(isOverlay);
  const [hasInitialized, setHasInitialized] = React.useState(isOverlay);
  const { setUser, account, setAccount } = useStore();
  const signInNeeded = !isOverlay && needsSignIn(account);
  const heldForSignIn = signInNeeded && router.pathname !== "/sign-in";

  // Notify main process of route changes so tray can enable/disable capture actions
  useEffect(() => {
    window.ipc.send("route:change", router.pathname);
  }, [router.pathname]);

  useEffect(() => {
    const unsubscribeNavigate = window.api.onNavigate((route: string) => {
      router.push(route);
    });

    return () => {
      unsubscribeNavigate();
    };
  }, []);

  useEffect(() => {
    if (isOverlay) return;
    return window.api.onAccountChanged((next) => {
      setAccount(next);
      // Signing out deletes the Zoho app details the flags report on
      refreshFeatureFlags();
    });
  }, [isOverlay]);

  // Whatever page is asked for, sign-in comes first
  useEffect(() => {
    if (router.isReady && heldForSignIn) router.replace("/sign-in");
  }, [router.isReady, heldForSignIn]);

  useEffect(() => {
    if (signInNeeded) {
      // The startup checks run again once the user is signed in
      setHasInitialized(false);
      setAuthChecked(true);
      return;
    }

    // Skip if router is not ready yet or already initialized
    if (!router.isReady || hasInitialized) {
      return;
    }

    const checkAuth = async () => {
      const publicRoutes = [
        "/500",
        "/area-capture",
        "/window-capture",
        "/session-hud",
      ];

      const accountChanged = watchAccount();

      try {
        // The main process creates the local profile at startup; wait for it
        // (max 5 seconds).
        let isInitialized = false;
        for (let attempts = 0; attempts < 50; attempts++) {
          const initResult = await window.api.isSessionInitialized();
          if (initResult.success && initResult.data) {
            isInitialized = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!isInitialized) {
          console.warn(
            "[App] Profile not ready after 5 seconds, proceeding anyway"
          );
        }

        if (publicRoutes.includes(router.pathname)) {
          setAuthChecked(true);
          setHasInitialized(true);
          return;
        }

        const accountResult = await window.api.getAccount();
        if (accountResult.success) {
          setAccount(accountResult.data);
          if (needsSignIn(accountResult.data)) return;
        }

        // Requested now so that it and the onboarding check wait side by side
        const workspacesRequest = window.api.getUserWorkspaces();

        if (router.pathname !== "/onboarding") {
          const onboardingResult = await window.api.getOnboardingStatus();

          if (
            !accountChanged() &&
            onboardingResult.success &&
            !onboardingResult.data?.isComplete
          ) {
            await router.push("/onboarding");
            setAuthChecked(true);
            setHasInitialized(true);
            return;
          }
        }

        // ── Load user context into store atomically ────────────────────────
        // Pages no longer need to re-fetch the user themselves.
        try {
          const [freshUser, workspacesResult] = await Promise.all([
            window.api.getUser(),
            workspacesRequest,
          ]);

          if (!accountChanged()) {
            if (freshUser.success && freshUser.data) {
              setUser(freshUser.data);
            }

            await activateWorkspace(workspacesResult);
          }
        } catch (ctxErr) {
          console.error(
            "[App] Failed to load user context into store:",
            ctxErr
          );
        }

        if (router.pathname === "/sign-in") await router.push("/home");
        setAuthChecked(true);
        setHasInitialized(true);
      } catch (err) {
        console.error("Startup check error:", err);
        setAuthChecked(true);
        setHasInitialized(true);
      }
    };

    checkAuth();
  }, [router.isReady, hasInitialized, signInNeeded]);

  return (
    <TooltipProvider delayDuration={300}>
      {showTitleBar && (
        <div
          className="fixed top-0 left-0 right-0 h-8 bg-gray-950 z-[9999]"
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        />
      )}
      {!authChecked || heldForSignIn ? (
        <SplashScreen />
      ) : (
        <Component {...pageProps} />
      )}
      {/* In-app toast host — replaces native desktop notifications */}
      {!isOverlay && <ToastHost />}
    </TooltipProvider>
  );
}

export default MyApp;
