import { useStore } from "../store/useStore";

/**
 * The one way to sign out from the UI: ends the session and empties the store.
 * The store is emptied without waiting, so it happens even if ending the session
 * fails, and nothing still loading is applied while it ends.
 */
export async function signOut(): Promise<void> {
  const ended = window.api.logout();
  useStore.getState().resetStore();
  await ended;
}
