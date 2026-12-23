# 01: Code Sources

**Built (AG-4, first half):** the record, local folders, setup steps 1 to 3 for folders, and Settings → Code sources. **Not built:** GitHub sources and cloning, the code index, the summary, `.snapflow/agent.yml`, and checking the `git` and `claude` programs. The offer to run `git init` and make an initial commit in a folder without git is deferred to a later ticket; it needs the user's confirmation.

As built, for folders:

- git is read from its files; the `git` program is not run, because it can rewrite the index and a repository's config can make it start other programs. A folder inside a repository counts as git (`gitRoot`), except when that repository is the home folder itself.
- A folder that holds the home folder or SnapFlow's data is refused too, not only those folders.
- `repo` has no `connectorId`: the connector is looked up each time the source is shown, so it cannot go stale.
- The record also keeps `language`, `packageManager`, `guides`, how the last setup ended, and `detected` (what setup last found, so a refresh can keep the user's edits). Commands live in the record, so there is no `commands.json`.
- Hooks are not read for commands. `logPaths` cannot be edited until something reads it (spec 02).

## Model

A Workspace holds zero or more Code Sources. Add the record to `renderer/types`, a `codeSources: RecordStore<CodeSource>` to `main/data/stores.ts`, and the local implementation to `local-stores.ts`.

```ts
interface CodeSource {
  id: string;
  workspaceId: string; // filter every user-facing lookup on this
  kind: "github" | "folder";
  name: string;
  path: string; // folder: the user's folder. github: SnapFlow's clone
  repo?: { owner: string; name: string; connectorId: string };
  role: "frontend" | "backend" | "service" | "shared-lib" | "other";
  description?: string; // used to route a Snap to the right source
  urlPatterns?: string[]; // e.g. "localhost:3000/*", used for routing
  logPaths?: string[]; // inside `path`, read at capture time (spec 02)
  git: boolean;
  defaultBranch?: string;
  commands: Partial<
    Record<"setup" | "format" | "lint" | "typecheck" | "test" | "build", string>
  >;
  index: {
    state: "none" | "building" | "ready" | "stale" | "error";
    commit?: string;
  };
}
```

## Adding a GitHub source

1. Reuse the GitHub sign-in the Workspace already has (`connectorService`, device flow or pasted token). Do not add a second sign-in.
2. The user picks repositories from `githubService.getRepositories`; several can be added at once.
3. SnapFlow clones to `~/SnapFlow/sources/<sourceId>/`. The token is passed to git at run time (askpass), never written into the remote URL or `.git/config`.
4. If the user already has a local clone, they can add it as a `folder` source; SnapFlow reads `origin` to enable PRs.

The current scope (`repo read:user`) covers clone, push and PRs. It is broad: it reaches every repository the user can. Fine-grained tokens or a GitHub App can narrow it later.

## Adding a local folder

The user picks a folder with the system dialog. SnapFlow stores the resolved real path and refuses the home folder, a drive root, and SnapFlow's own data folder.

| Folder has                      | Analysis | Code changes | Result                                                     |
| ------------------------------- | -------- | ------------ | ---------------------------------------------------------- |
| git + GitHub remote + connector | yes      | yes          | draft PR                                                   |
| git, no usable remote           | yes      | yes          | a branch and a patch file                                  |
| no git                          | yes      | no           | offer `git init` and an initial commit, after confirmation |

## Setup

Runs in the background when a source is added. Each step reports progress and can be retried.

1. **Check** git, `claude`, and sign-in (`claude auth status`).
2. **Detect** language, package manager and commands from manifests, lockfiles and hooks. Show them for editing.
3. **Read** existing `CLAUDE.md`, `AGENTS.md` and README. Do not create or rewrite them.
4. **Index** with codebase-memory MCP (below).
5. **Summarise** the source in under 300 words (one cheap `claude` call), stored for routing.

All SnapFlow files live in `<userData>/sources/<id>/` (`summary.md`, `commands.json`, `mcp.json`). A repository may optionally commit `.snapflow/agent.yml` to fix commands, target branch, protected paths and size limits; it overrides detected values. Changes to its commands require the user's approval in SnapFlow, because they are commands SnapFlow will execute.

## Code index (codebase-memory MCP)

- **Optional.** Without it, agents use ordinary search. Setup offers to install it and says what will be installed.
- **Do not run its `install` command.** It edits the user's global agent configuration and hooks. Pass it to each run instead with `--mcp-config <mcp.json> --strict-mcp-config`.
- **Do not bundle it** until its licence and third-party components are reviewed.
- Its index lives in its own cache folder. Do not enable options that write into the repository.
- Re-index after a fetch that moved the head, and before a run if stale.
- Token savings are expected but **unmeasured**. Ticket AG-4 compares tokens with and without the index on three real tasks; drop the dependency if the gain is small.

## Removing a source

Removes the record, index entry, worktrees and SnapFlow's own clone. It never deletes a user's folder. Removal is blocked while a run is using the source.

## IPC (`source:*`, a new namespace)

`source:list`, `source:add-github`, `source:add-folder`, `source:update`, `source:remove`, `source:setup`, `source:refresh`. Progress arrives as `source:progress` events. All return `{ success, data?, error? }`.
