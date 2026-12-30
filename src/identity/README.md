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
settings. The wrappers run the command, resolve the push remote, require a
selected agent identity for writes, and inject the author and credential for that
command. Owner identities are listed in `status` but `use` refuses them.

## Files

Paths are relative to the workspace root; registry and wrapper locations are
plugin options, defaulting to `.opencode/identities.yaml` and its sibling `bin/`
directory.

- `identities.yaml` — hosts, checkouts, identities, uses and providers.
- `bin/` — the `agent-identity`, `git`, `gh` and `gt` wrapper entry points.
- `src/identity/` — resolver, providers, CLI and guards (this directory).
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
agent-identity check [--ci] [--workspace PATH]
agent-identity migrate [--dry-run] [--workspace PATH]
agent-identity sync [--workspace PATH]
```

`check` reports drift; `migrate` repairs old alias remotes and repo-local
credential overrides. `sync` fast-forwards every clean workspace layout repo
and `checkouts` entry on its remote default branch, fetching through the
wrapper; the plugin runs it when a location activates and, at most every 5
minutes, before a tool call there.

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
- Before a push to a repo listed under `checkouts`, the wrapper extracts the
  checkout's HEAD tree with `git archive` and runs `push_guard` over it, refusing
  the push when the guard fails; only pushing the current branch's HEAD or a local tag (never forced) is allowed.
