import { useStore } from "../store/useStore";

/**
 * The one way to sign out from the UI: ends the session and empties the store,
 * even if ending the session fails.
 */
export async function signOut(): Promise<void> {
  try {
    await window.api.logout();
  } finally {
    useStore.getState().resetStore();
  }
}
