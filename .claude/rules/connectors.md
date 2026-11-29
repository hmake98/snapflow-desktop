---
paths:
  - "main/services/connectors.ts"
  - "main/services/github.ts"
  - "main/services/zoho.ts"
  - "renderer/components/settings/GitHubConnectorManager.tsx"
  - "renderer/components/settings/ZohoConnectorManager.tsx"
---

# GitHub / Zoho connectors

Cross-cutting — this rule loads for either side because the two connectors are asymmetric on purpose (documented, not accidental) and a change to one side should be checked against the other before assuming parity.

- IPC surface: `connector:*` (16 channels) — full list in `main/docs/ipc-map.md`.
- **Attachments differ:** GitHub commits each screenshot to the repository and links it from the issue body (`uploadScreenshotToGitHub` in `connectors.ts`); Zoho attaches the files to a new bug through Update Bug's `uploaddoc` field (`zohoService.attachFile`). The Zoho upload is untested against a live portal, so a failed attachment is reported in the sync message and the bug is kept; edits do not re-attach. See ADR-0007 (supersedes ADR-0001).
- **GitHub labels:** an edit only adds labels for the tags added in that edit. SnapFlow removes no label, since it cannot tell whether a label was already on the issue, and a manual re-sync leaves labels as they are. Known limitation: tag changes that did not reach GitHub when they were made (for example while offline) are not sent later.
- **Unconfirmed writes:** an update to an existing record replaces a field only while the tracker still holds what SnapFlow recorded after its last write. With nothing recorded, a title is compared with the snap's previous local title and a description is left unchanged. When a Zoho bug cannot be read back after a write, the result message says so. Known limitation: if a tracker applies a write but the response is lost (GitHub or Zoho), nothing is recorded, and later updates to that field may be left unchanged.
- **Delete differs:** deleting a Snap does not edit or remove its tracker records; removing the records is a separately confirmed step that closes a GitHub issue (reversible) but hard-deletes a Zoho bug (not reversible) — `ZohoService.updateBug` has no status field to close it with instead. See ADR-0002. Don't assume you can make these symmetric without extending the Zoho API layer first.
- `main/CLAUDE.md` § "Tracker connectors" — tokens stay encrypted in the main process and never reach the renderer; GitHub signs in with the device flow or a pasted token, Zoho with the user's own app details. No OAuth client secret ships in the app.
- `connectors.ts` is 1100+ lines — read by method/line-range, not whole (see `main/docs/services.md`).
