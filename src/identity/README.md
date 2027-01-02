# Agent identity

The registry and wrappers that give each workspace checkout the right commit author
and credential, and keep the owner's terminal separate from the agent shell.

```mermaid
flowchart LR
  subgraph checkout["checkout · canonical remote"]
    R["Gitea: workspace.yaml git_base<br/>GitHub: https://github.com/…"]
  end
  subgraph owner["owner terminal"]
    O["owner account"]
  end
  subgraph agent["OpenCode shell"]
    A["git · gh · gt"]
    W["wrappers"]
  end
  subgraph layer["identity layer"]
    RES["resolver"]
    REG[("identity registry")]
    SEL[("worktree selection")]
    CLI["agent-identity"]
    W --> RES
    RES --> REG
    RES --> SEL
    CLI --> RES
  end
  O -->|"owner credentials"| R
  A --> W
  W -->|"gitea-bot / GitHub Apps"| R
```

The plugin only puts the wrapper directory on `PATH` and exports the path
settings. The wrappers resolve the checkout's selected identity, inject the
author and credential, and exec the real `git`/`gh`/`gt` with all arguments
untouched; when no identity resolves the command runs unchanged. The identity
layer configures and never blocks. Owner identities are listed in `status`
but `use` refuses them.

## Files

Paths are relative to the workspace root. The registry location is a plugin
option (default `.opencode/identities.yaml`); the wrapper `bin/` directory is
derived as its sibling, not an option.

- `identities.yaml` — hosts, checkouts, identities, uses and providers.
- `bin/` — the `agent-identity`, `git`, `gh` and `gt` wrapper entry points.
- `src/identity/` — resolver, providers, CLI and wrapper exec (this directory).
- `src/identity/skills/git/` — the bundled `git` identity skill and its
  `gitea.md` and `github.md` host guides, registered by the plugin.
- `src/identity/runtime.ts` — the plugin hook that injects `PATH` and
  environment values; shared names and defaults live in `src/constants.ts`.
- `test/identity.test.ts` and `test/fixtures/identity/` — tests and fixtures.

A host entry with `model: gitea` resolves its address and web domain from the
configured workspace layout and ingress routes files; the identity file does not
repeat the address or domain. The GitHub host is public.

Wrappers execute the installed plugin sources using `OTTI_HARNESS_ROOT`, which
the plugin sets for shells and plugin-spawned commands:

```sh
exec bun "$OTTI_HARNESS_ROOT/src/identity/cli.ts" "$@"
exec bun "$OTTI_HARNESS_ROOT/src/identity/agent-exec.ts" git "$@"
```

## Commands

```sh
agent-identity status [--json]
agent-identity use <identity-id>
agent-identity check [--ci] [--workspace PATH]
agent-identity migrate [--dry-run] [--workspace PATH]
```

`status` shows the resolved checkout identity; `use` selects an agent identity
for the checkout. `check` reports drift; `migrate` repairs old alias remotes
and repo-local credential overrides.

## Setup

The Gitea provider uses an SSH alias and the `gt` keyring account; the registry
declares the alias and the workspace layout resolves the host. `agent-identity
check` reports a missing SSH host mapping. The GitHub provider uses the GitHub
Apps registered in the registry; keys stay outside the workspace.

## Safety

- No secrets in this directory; keys stay outside the repos at 0600.
- Credentials are minted or selected per command, never stored in remotes, git config
  or a shell profile.
- Only run agents on trusted branches. The App key can write to the repos it is
  installed on.
- The wrappers never block a command: identity resolution only injects the
  author and credentials, and any resolution failure passes the command
  through unchanged. Branch and merge discipline is the caller's concern.
