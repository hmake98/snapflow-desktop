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

- IPC surface: `connector:*` (14 channels) — full list in `main/docs/ipc-map.md`.
- **Attachments differ:** GitHub uploads the screenshot as a real committed file (`uploadScreenshotToGitHub` in `connectors.ts`); Zoho has no attachment-upload endpoint wired up and instead embeds the Supabase public URL as an `<img>` in the bug's HTML description. This is deliberate — see ADR-0001 (`docs/adr/`) before "fixing" it; building real Zoho attachment upload needs API research this codebase hasn't done yet.
- **GitHub labels:** an edit only adds labels for the tags added in that edit. SnapFlow removes no label, since it cannot tell whether a label was already on the issue, and a manual re-sync leaves labels as they are. Known limitation: tag changes that did not reach GitHub when they were made (for example while offline) are not sent later.
- **Unconfirmed writes:** an update to an existing record replaces a field only while the tracker still holds what SnapFlow recorded after its last write. With nothing recorded, a title is compared with the snap's previous local title and a description is left unchanged. When a Zoho bug cannot be read back after a write, the result message says so. Known limitation: if a tracker applies a write but the response is lost (GitHub or Zoho), nothing is recorded, and later updates to that field may be left unchanged.
- **Delete differs:** deleting a Snap does not edit or remove its tracker records, though screenshots they embed from its cloud files stop loading; removing the records is a separately confirmed step that closes a GitHub issue (reversible) but hard-deletes a Zoho bug (not reversible) — `ZohoService.updateBug` has no status field to close it with instead. See ADR-0002. Don't assume you can make these symmetric without extending the Zoho API layer first.
- `main/CLAUDE.md` § "Two separate GitHub OAuth integrations" — the connector's GitHub OAuth app is not the same one used for login. Don't reuse credentials or code paths between them.
- `connectors.ts` is 1100+ lines — read by method/line-range, not whole (see `main/docs/services.md`).
