# 0002 — Zoho tracker removal is a hard delete; GitHub tracker removal is a soft close

## Status

Accepted (interim)

## Context

Deleting a Snap (`issue:delete`) removes it from SnapFlow only. `issue:delete-from-tracker`, sent only after a separate confirmation, removes its external tracker records:

- GitHub: `connectorService.closeGitHubIssue` — closes the issue, history and reopen option preserved.
- Zoho: `connectorService.deleteZohoBug` — permanently deletes the bug via Zoho's `DELETE` bugs endpoint.

`ZohoService.updateBug` only accepts `title`/`description` — there is no status/state field wired up, so there is currently no way to "close" a Zoho bug the way GitHub issues are closed. Deleting is the only available action.

This asymmetry was found during a functional-gap audit (2026-09-24) and left as-is rather than guessed at, since building a Zoho "close" flow requires confirming the correct status field/value against Zoho's Bugs API, which wasn't verifiable at audit time.

## Decision

Keep Zoho tracker removal as a permanent delete for now. Do not attempt a speculative "soft close" for Zoho without confirming the API contract.

## Consequences

- Confirming tracker removal for a Snap synced to both connectors is recoverable on GitHub (reopen the closed issue) but **not** recoverable on Zoho — the bug is gone for good.
- The tracker removal dialog (`renderer/pages/home.tsx`) says that a Zoho bug is permanently deleted while a GitHub issue can be reopened.
- Deleting a Snap removes its files from SnapFlow cloud storage, so screenshots that a tracker record embeds from those files stop loading and cannot be restored, even if the record is kept (see ADR-0001). Both dialogs in `renderer/pages/home.tsx` say so.

## Revisit when

Zoho's bug status field/values are confirmed and `ZohoService.updateBug` gains real status-change support — then Zoho tracker removal should close (not delete) the bug, matching GitHub's behavior.
