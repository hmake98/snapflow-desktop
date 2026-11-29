# Keeping secrets on your own machine

Keys, tokens and passwords belong on your computer, never in the repository. This repository is public: anything you push can be read and copied by anyone.

## Where secrets go

- Copy `.env.example` to `.env` and put your real values only in `.env`.
- Keep `.env.example` filled with placeholders. It is the only env file that may be committed.
- `resources/app-bootstrap.json` is generated from your `.env` when you run `npm run build:pack`. It holds the same values, so it stays on your machine too.
- Keep private keys and signing certificates outside the project folder when you can.
- Do not paste real values into code, tests, documentation, commit messages, issues or pull requests. Use obviously fake values such as `your-anon-key`.
- Keep a backup of your values in a password manager, not in Git.

Git ignores env files, the bootstrap file and common key and credential files (see `.gitignore`). The checks below also refuse these files by name, including files that are tracked or added with `git add -f`.

## Files that stay on your machine

| Kind                   | File names, in any folder unless a path is shown                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Env files              | `.env*` and `*.env`, except `.env.example`                                                                            |
| Keys and signing files | `*.pem`, `*.key`, `*.p8`, `*.p12`, `*.pfx`, `*.ppk`, `*.jks`, `*.keystore`, `*.mobileprovision`, `*.provisionprofile` |
| SSH private keys       | `id_rsa`, `id_ecdsa`, `id_ed25519`                                                                                    |
| Credential files       | `credentials.json`, `client_secret*.json`, `service-account*.json`                                                    |
| Local app files        | `.claude/settings.local.json`, `resources/app-bootstrap.json`                                                         |

Upper and lower case are treated the same. A template for a key or credential file may be committed if its name ends in `.example.<extension>` or `.template.<extension>`, such as `client_secret.example.json`. Git may still ignore it, so add it with `git add -f`. Its content is scanned like any other file.

## Set up the check

1. Install [gitleaks](https://github.com/gitleaks/gitleaks), a free secret scanner:
   - macOS: `brew install gitleaks`
   - Windows and Linux: download it from the [releases page](https://github.com/gitleaks/gitleaks/releases) and put it on your `PATH`
2. Run `npm install` once in every clone. This installs the check in the clone's Git directory (`.git/secret-guard`).
3. Confirm both are ready:

   ```bash
   gitleaks version
   git config core.hooksPath   # prints a path ending in secret-guard
   ```

The installed check covers commits and pushes on every branch and worktree of the clone, whichever files are checked out. Hooks in `.husky/` run after it.

The setup step installs the check in non-bare clones only; in a worktree of a bare repository it installs nothing.

Run `npm install` again, on a branch that contains the check, to update the installed copy or after moving the clone to another folder. The check applies to a new or moved clone once you have done this. It is turned off by deleting `.git/secret-guard` or by overriding `core.hooksPath` for a worktree or a single command.

## What gets checked

| When                                    | What is refused                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| Before each commit and merge commit     | Staged changes in which gitleaks finds a possible secret                              |
| Before each commit and merge commit     | Added or changed files from the list above                                            |
| Before each push                        | New commits with a possible secret in their changes or messages                       |
| Before each push                        | Annotated tags with a possible secret in their message                                |
| Before each push                        | Any pushed branch or tag with a file from the list above, in its files or new commits |
| On GitHub (every push and pull request) | The same checks as before a push, run by the `Secret Scan` workflow                   |

Commits and pushes are also refused when the installed check cannot run, for example when gitleaks is missing or cannot finish a scan.

Content scanning covers text. UTF-16 text and other files that Git treats as binary are checked by file name only, against the list above.

The local check runs before content leaves your machine, so keep hooks enabled: do not use `--no-verify`. The GitHub check reports on content that has already been uploaded.

## When something is blocked

1. Read the report. The value itself is hidden. For a file it names the file and line. For a commit or tag message it names neither, so check the messages being pushed (`git log`, `git tag -n99`).
2. Remove the value or file and keep it in `.env` instead. To unstage a file but keep it on disk: `git rm --cached <file>`.
3. If it is already in a local commit, rewrite that commit (`git commit --amend` or an interactive rebase). Deleting it in a later commit is not enough. To fix a tag message, delete the tag and create it again.
4. If a real value ever leaves your machine, replace it with a new one at the service that issued it.

If the finding is a false positive, such as a fake value in a test, add a `gitleaks:allow` comment on that line and explain why in the pull request.
