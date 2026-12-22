/** Routes account links on the localhost server to the account service. */

import type http from "http";
import type { AccountCallback, CallbackResult } from "../services/account";
import { CALLBACK_PORT, page } from "./callback-server";

const PATHS: Record<string, AccountCallback> = {
  "/auth/account/github": "github",
  "/auth/account/verify": "verify",
  "/auth/account/reset": "reset",
};

/** Requests for any other path go to `next`. */
export function createAccountCallbackHandler(
  handle: (
    kind: AccountCallback,
    params: URLSearchParams
  ) => Promise<CallbackResult>,
  next: http.RequestListener
): http.RequestListener {
  return (req, res) => {
    const url = new URL(req.url || "/", `http://localhost:${CALLBACK_PORT}`);
    const kind = PATHS[url.pathname];
    if (!kind) {
      next(req, res);
      return;
    }
    if (req.method !== "GET") {
      page(res, 405, "Not Allowed", "");
      return;
    }
    handle(kind, url.searchParams).then(
      ({ ok, heading, text }) => page(res, ok ? 200 : 400, heading, text),
      () => page(res, 500, "Something Went Wrong", "Return to SnapFlow.")
    );
  };
}
