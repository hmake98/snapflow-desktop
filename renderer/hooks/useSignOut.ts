import { useState } from "react";

export function useSignOut() {
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    const result = await window.api.signOut();
    // On success the app leaves this page for the sign-in screen
    if (!result.success) {
      window.api.showNotification("Could not sign out", result.error);
      setBusy(false);
    }
  };

  return { busy, signOut };
}
