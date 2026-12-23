# Setting up Appwrite for accounts

SnapFlow signs users in with an [Appwrite Cloud](https://cloud.appwrite.io) project ([ADR-0009](adr/0009-appwrite-accounts-for-sign-in.md)). You need this only to offer accounts: without it, the app runs with a local profile and no sign-in screen.

The names below follow the Appwrite documentation of December 2026; the Console may word them slightly differently.

## 1. Create the project

1. Open the [Appwrite Console](https://cloud.appwrite.io/console) and create a project. Choose the region closest to your users.
2. Note the **project ID** and the **API endpoint**, which looks like `https://<REGION>.cloud.appwrite.io/v1`. Both are public.

Do not create an API key. SnapFlow does not use one.

## 2. Add the platform

Appwrite sends people back only to addresses it knows. SnapFlow receives them on the user's own computer, at `http://localhost:3000`.

1. In the project, open **Apps** and choose **Add app**.
2. Pick **Web**, with any name, and enter `localhost` as the hostname, without a port.

One platform covers macOS, Windows and Linux.

## 3. Allow email and password

1. Under **Auth**, open **Settings** and check that **Email/Password** is on.
2. Under **Auth → Policies → Passwords**, consider turning on the password dictionary and **Reject breached passwords**. SnapFlow shows Appwrite's reason when a password is refused. It asks for at least 8 characters itself.

Leave multi-factor sign-in off: SnapFlow does not support it yet.

## 4. Add GitHub

1. In the Appwrite Console, open **Auth → Settings**, choose **GitHub**, and copy the redirect URL it shows.
2. On GitHub, open [Developer settings → OAuth Apps](https://github.com/settings/developers) and register a new app. Paste the redirect URL as the **Authorization callback URL**.
3. Generate a client secret on GitHub. Enter the client ID and the secret in the Appwrite dialog, turn the provider on, and save.

The client secret belongs in the Appwrite Console and nowhere else: not in `.env`, the repository or a build. Use a separate OAuth app from the one behind `GITHUB_CLIENT_ID`, which connects repositories.

## 5. Check the emails

Appwrite sends the verification and password reset emails. Its built-in mail server works without setup, with generic emails you cannot edit.

Before publishing the app, consider your own mail server, which lets you change the text and the sender under **Auth → Templates**. Appwrite offers custom SMTP on the Pro plan and higher.

## 6. Give the values to SnapFlow

For development, put them in `.env` in the project root and restart the app:

```bash
APPWRITE_ENDPOINT=https://<REGION>.cloud.appwrite.io/v1
APPWRITE_PROJECT_ID=<PROJECT_ID>
```

For a build, set them in the environment of `npm run build:pack`. The Build and Release workflow reads the repository variables `SNAPFLOW_APPWRITE_ENDPOINT` and `SNAPFLOW_APPWRITE_PROJECT_ID`.

If either value is missing, or the endpoint does not start with `https://`, there is no sign-in screen. A build stops if a value does not look like an `https://` endpoint or a project ID.

## 7. Try it

1. Start SnapFlow. The sign-in screen appears.
2. Create an account with an email. The app waits at "Check your email".
3. Open the link on the same computer, with SnapFlow running. The app continues to onboarding.
4. Sign out in **Settings → Account**, then try **Continue with GitHub** and **Forgot password?**.

| Problem                                             | Cause                                                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A message about an invalid URL or unregistered host | The `localhost` Web platform is missing (step 2)                                         |
| GitHub says the redirect URI does not match         | The callback URL on GitHub is not the one Appwrite shows (step 4)                        |
| "Port 3000 is being used by another app"            | Close that app and try again                                                             |
| The browser cannot open the emailed link            | SnapFlow is not running on that computer. Start it, then reload the page                 |
| "Too many attempts"                                 | Appwrite limits how often emails and sign-ins can be requested; wait before trying again |
