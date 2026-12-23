# 0009 — Sign-in with Appwrite Cloud accounts

## Status

Accepted (2026-12-21). Supersedes the no-sign-in part of ADR-0007. The rest of ADR-0007 stands: snaps, workspaces, connectors and tokens stay on the computer.

## Context

SnapFlow is meant to be published for other people to use, and needs to know who is using it: sign-in with GitHub, or with an email and password whose address is verified. Running our own account server was the cost ADR-0007 avoided. Asked which server to use, the owner chose Appwrite Cloud, a managed service.

## Decision

- Accounts live in one Appwrite Cloud project. A build knows only its public endpoint and project ID (`APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`), set like `GITHUB_CLIENT_ID`. No API key or OAuth secret ships; GitHub's client secret is entered in the Appwrite Console only.
- Without both values the app behaves as before: the local profile, no sign-in screen. Development and tests need no account.
- With them, the sign-in screen comes before onboarding, and stays until the account's email is verified. An unverified account is signed in but held at "Check your email".
- The main process does all account work (`main/services/account.ts`) against an `AccountServer` interface; the window sees only a status, name and email.
- **REST instead of the web SDK.** Outside a browser the SDK does not expose the session it creates, which arrives only as a cookie, so it could not be kept across restarts. Inside the window it would keep the session unencrypted in web storage. The app calls the documented REST endpoints and reads the session cookie itself.
- **The session** is one value encrypted with the OS keychain (`main/data/account-session.ts`), bound to the endpoint and project it came from. The app opens with it without waiting for the network, then checks it. Only an answer from Appwrite refusing the session signs the user out; being offline does not.
- **Links return to `http://localhost:3000/auth/account/…`**, the server the Zoho sign-in already uses. `snapflow://` is not registered with the operating system (it only serves library files inside the app), and Appwrite accepts custom schemes only in the form `appwrite-callback-<PROJECT_ID>`.
- **No callback is trusted.** GitHub sign-in and password reset links must return a one-time `state` that this run of the app issued; otherwise nothing in them is used. Verification links stay valid for days, so they carry no `state`: they must name the account signed in here, and Appwrite must accept their secret.
- **The local profile keeps its own ID**, which names the snap folder, and only notes the linked account. Signing in or out never moves, hides or deletes a snap.

## Consequences

- Local data belongs to the computer, not the account. Someone else who signs in on the same computer login sees the same snaps, and the profile is linked to them. Refusing a second account was rejected: a person who lost their account would be locked out of their own files. Separate data per account needs a later decision.
- Sign-in decides who gets past the first screen. It does not protect files on the disk, and nothing on a server depends on it yet. A team backend must check the account on the server.
- Email links work only on the computer where SnapFlow is running, with port 3000 free. Appwrite also offers six-digit codes, which would work from any device; that is the natural next step if links cause trouble.
- A password reset link is refused after SnapFlow restarts, because its `state` is kept in memory; the user asks for another.
- Signing out keeps the tracker tokens and the Zoho app details on this computer, still encrypted, but locks them: the main process cannot read or change them until the same account signs in again, with a verified email. So does a session the server ended, or one found expired at launch; being offline or a server error does not. Unsaved tracker sign-ins are dropped. (Amended 2026-12-23; they were deleted before, which made every sign-out a reconnect.)
- The account ID that saved them is recorded beside them. A session for any other account, verified or not, deletes them before they can be read; connectors stay, marked signed out, and signing in to the same repository or project restores them, with their links to snaps. Credentials saved before the ID was recorded pass only to a session already kept on this computer. Those saved by a build without sign-in belong to no account, and the first sign-in deletes them.
- Signing out offline clears this computer, but the session stays valid on the server until it expires.
- PocketBase remains the plan of record for a team backend. If teams are built on Appwrite instead, that needs its own decision.
- The flows are tested against a fake server. They have not been tried against a live Appwrite project yet.
