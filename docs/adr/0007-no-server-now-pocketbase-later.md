# 0007 — No server now; PocketBase later for teams

## Status

Accepted (2026-11-29). The no-sign-in part is superseded by ADR-0009; the rest stands. Supersedes ADR-0001. ADR-0003, ADR-0004 and ADR-0005 describe server-side invite and onboarding data that no longer exists; their numbering rules still apply if a team backend brings that data back.

## Context

SnapFlow used a hosted Supabase project for sign-in, the tenant/workspace/member tables, connector records (with tracker tokens in a shared database column) and a public storage bucket for snap images. Its database rules let any signed-in user make themselves admin of any workspace and read, overwrite or delete any file in the bucket. Fixing that, and keeping a server running, is effort spent on a product that today has one user.

A backend comparison (2026-11-29) recommended: run with no server and no sign-in until a second person needs shared workspaces, then add PocketBase (MIT, one small program that runs on the owner's own machine). Self-hosted Supabase is the fallback if PocketBase disappoints.

## Decision

- The app runs with no server. The profile, tenant, workspaces, connectors and onboarding progress are kept on the computer, behind the storage interfaces in `main/data/stores.ts` (local implementation: `main/data/local-stores.ts`). A team backend implements the same interfaces.
- There is no sign-in. The app opens at onboarding, or at Home once onboarding is done. On first launch, snaps already on the computer are adopted into local workspaces (`main/data/adopt-local-data.ts`); no snap file is moved or deleted.
- Tracker tokens stay on the computer, encrypted with the OS keychain, apart from the connector records. No OAuth client secret ships in the app: GitHub signs in with the device flow (needs only a public `GITHUB_CLIENT_ID`) or takes a pasted token; Zoho uses each user's own app details.
- Snap images go straight into the tracker: committed to the GitHub repository and linked from the issue, and attached to a new Zoho bug through Update Bug's `uploaddoc` file field. The Zoho upload has not been tried against a live portal, so a failed attachment is reported in the sync result and the bug is kept.
- Supabase is removed: package, client and session code, `supabase/` folder and email templates, the bootstrap secrets file, release workflow secrets, and the `*.supabase.co` image rule.

## Consequences

- No cloud backup and no second-computer sync; team members, invites and the team view are gone until the team backend exists. Back up `~/SnapFlow` and the app's data folder (Time Machine or similar).
- Connectors made against Supabase are not carried over (they lived in the server); each is connected again on this computer.
- `GITHUB_CLIENT_ID` is public, so a build embeds the value set in its environment (`nextron.config.js`); the runtime environment and a development `.env` take precedence. A build made without it offers token sign-in only for GitHub; release builds take it from the `SNAPFLOW_GITHUB_CLIENT_ID` repository variable (not a secret), which must be set for them to offer GitHub sign-in. Releases stay switched off.
- Old Zoho bugs and GitHub issues that embedded Supabase image URLs lose those images when the Supabase project is deleted; new records carry their own copies.
- The database-rules branch and its tests remain the specification for the team backend's access rules.
