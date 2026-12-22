import type { AccountState } from "../types";

/** The sign-in screen stays in front until the account's email is verified. */
export function needsSignIn(account: AccountState | null): boolean {
  return account?.status === "signed-out" || account?.status === "unverified";
}
