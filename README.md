# otti-harness

One package containing two portable [OpenCode](https://opencode.ai) V2 plugins:

- **`otti-agents`** (export `./agents`) — subagent registration and briefs,
  injected behaviour/coding guidelines, and per-session notes and todos over
  the plugin Context store. No forge coupling, no task groups, no guards.
- **`otti-identity`** (export `./identity`) — forge credentials: wrapper
  commands (`agent-identity`, `git`, `gh`, `gt`) first on `PATH` that resolve
  the checkout's identity and inject commit author and credentials, then run
  the real command unchanged. It blocks nothing. See
  [`src/identity/README.md`](src/identity/README.md) for the identity model.

There is no combined default entrypoint. Add one plugin entry per export,
each carrying only its own options section (see Install). The two plugins
interact only through the shell environment and wrapper-first `PATH` that
`otti-identity` exports; `otti-agents` never calls a forge.

## Install

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "otti-harness/agents",
      "options": {
        "subagents": {}
      }
    },
    {
      "package": "otti-harness/identity",
      "options": {
        "identity": {
          "registryPath": ".opencode/identities.yaml",
          "workspaceLayoutPath": "workspace.yaml",
          "ingressRoutesPath": "routes.yaml"
        }
      }
    }
  ]
}
```

All options are optional; omitted fields take the defaults listed in the
Configuration reference. Each parser rejects unknown keys, and invalid
options make only that plugin log a warning and stay inactive.

> Migrating from the pre-rewrite config: the `task`, `guards`, `reviewers`,
> `codingRules`, and `binaries` sections are no longer accepted, and neither
> are `identity.prPolicyCheckerPath` or `identity.sync`. A config still
> carrying them makes that plugin log `invalid options` and stay inactive
> until the stale keys are removed.

## otti-agents

### Subagents and briefs

Subagents are declared in OpenCode's `agents` config. Agents named `worker`,
`errand-runner` (or `errand`), and `reviewer` (or `reviewer-*`,
`pr-reviewer`) are configured as subagents; the read-only roles
(`errand-runner`, `reviewer`) also get an edit-deny permission. The
`subagents` plugin option applies model, variant, and system-brief overrides
to those declared agents; the plugin does not create agents. On every prompt,
each session's plugin-managed instruction entry is synced:

- subagent sessions (those with a parent session) get their role brief —
  worker: one briefed subtask, stub-only rule, no scope shrinking;
  errand-runner: read-only errand with distilled evidence output;
  reviewer: cross-family PR review posting an `Auto-Review:` verdict;
- every session gets the bundled behaviour guidelines
  (`src/agents/prompts/behaviour-guidelines.md`) and coding rules
  (`src/task/prompts/coding-rules.md` plus its Rust annex, always together).

Assets load through warn-once cached loaders: a missing bundled asset logs one
warning and that section is skipped instead of failing prompts.

### Notes and todos

Tools in the `otti` namespace, stored per session in the plugin Context
(`otti-harness.context:<sessionID>`), shared by both stores:

| Tool | What it does |
| --- | --- |
| `otti_note_add {note, kind?}` | Append a durable note (kinds: `note`, `owner_instruction`, `requirement`, `decision`, `blocker`, `open_question`, `caveat`, `failed_approach`). |
| `otti_note_list {}` | List the session's active notes. |
| `otti_note_supersede {id, note}` | Replace an active note; the original is marked superseded and the replacement inherits its kind. |
| `otti_todo_add {todo}` | Append a pending todo. |
| `otti_todo_list {}` | List the session's todos with statuses. |
| `otti_todo_set {id, status}` | Set a todo's status (`pending`, `in_progress`, `done`, `blocked`). |

Notes and todos are session-local: no ancestor resolution, no group state.

## otti-identity

When `identity.enabled` is true, the plugin registers the bundled `git`
identity skill from `src/identity/skills/git/` (its `SKILL.md` with the
`gitea.md` and `github.md` host guides). When the registry file and its
sibling wrapper directory also exist, the plugin puts the wrapper directory
first on the shell `PATH` and exports the registry path, workspace root,
wrapper bin directory, and configured workspace paths — under both
`OTTI_HARNESS_ROOT` and `OTTI_IDENTITY_ROOT` (plugin package root) so wrapper
scripts written against either name keep working.

The wrappers (`git`, `gh`, `gt`) resolve the checkout's selected identity for
the effective directory (`git -C`/`--git-dir` aware), inject the commit author
and forge credentials (gitea env/config entries, GitHub App token via
`GH_TOKEN`/`GH_HOST`, gitea `GITEA_CLI_USER`), and exec the real tool with all
arguments untouched. When no identity resolves — or resolution fails — the
command runs unchanged, so `gh`/`gt auth`, `git config` writes, `git remote`
changes, and `gh api` writes all pass through. The identity layer configures
and never blocks.

## Configuration reference

### `identity` (otti-identity)

Paths are relative to the workspace root unless absolute; a leading `~/`
expands to the home directory.

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable the identity wrapper hook and environment export. |
| `registryPath` | `".opencode/identities.yaml"` | Identity registry file; its sibling `bin/` directory holds the wrappers. |
| `workspaceLayoutPath` | `"workspace.yaml"` | Workspace layout file used to resolve host addresses and checkouts. |
| `ingressRoutesPath` | `"routes.yaml"` | Ingress routes file used to resolve host web domains. |

### otti-agents options

`otti-agents` accepts only the `subagents` map (role or agent name to
optional `model`/`variant`/`system` entries). `model` is `providerID/modelID`;
`variant` requires `model`; `system` replaces the bundled role brief.
Subagent agents themselves are declared in OpenCode's `agents` config.

## Scope

The package is intentionally generic:

- `otti-agents` is forge-free and stores nothing forge-shaped; per-session
  notes and todos live in plugin storage.
- `otti-identity` manages git identity wrappers and forge credential providers
  from a workspace registry, while machine-specific hosts, keys, and paths
  stay in local configuration.
- The bundled behaviour guidelines and coding rules are the default
  instructions; repositories can still keep their own skills and documentation.

## Development

Requirements: [Bun](https://bun.sh) and the CLIs used by the forge you test
against (`git`, and optionally `gh` or `gt`).

```bash
bun install
bun run typecheck
bun test
```

Tests are run through the public module APIs and use synthetic fixtures
captured from real git output. Keep fixtures, examples, and docs free of
private hosts, names, and credentials.

## License

Apache-2.0. See [LICENSE](LICENSE).
