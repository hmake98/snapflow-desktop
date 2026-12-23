import React from "react";
import { Button } from "../ui/Button";
import { useStore } from "../../store/useStore";
import { useSignOut } from "../../hooks/useSignOut";

/** Who is signed in, and signing out. Empty when this build has no sign-in. */
export const SignedInAccount: React.FC = () => {
  const account = useStore((state) => state.account);
  const { busy, signOut } = useSignOut();

  if (account?.status !== "signed-in") return null;

  return (
    <div className="bg-gray-900 border border-gray-800 rounded-md px-4 py-3 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm text-gray-200 truncate">
          Signed in as {account.email}
        </p>
        <p className="text-xs text-gray-500 mt-0.5">
          Signing out keeps your snaps on this computer. Your saved GitHub and
          Zoho sign-ins and your Zoho client ID and secret stay locked until you
          sign in with this account again. Signing in with a different account
          deletes them.
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={signOut} isLoading={busy}>
        Sign out
      </Button>
    </div>
  );
};
