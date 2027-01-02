# Agent identity

The wrappers that give each workspace checkout the right commit author and
credential, and keep the owner's terminal separate from the agent shell.

```mermaid
flowchart LR
  subgraph checkout["checkout · canonical remote"]
    R["configured host canonical URL"]
  end
  subgraph owner["owner terminal"]
    O["owner account"]
  end
  subgraph agent["OpenCode shell"]
    A["git · gh · gt"]
    W["plugin bin wrappers"]
  end
  subgraph layer["identity layer"]
    RES["resolver"]
    CFG[("plugin config env")]
    SEL[("worktree selection")]
    CLI["agent-identity"]
    W --> RES
    RES --> CFG
    RES --> SEL
    CLI --> RES
  end
  O -->|"owner credentials"| R
  A --> W
  W -->|"gitea-bot / GitHub Apps"| R
```

The plugin validates its options (hosts, identities, and the credentials
directory), puts its package `bin/` wrappers first on `PATH`, exports the
config as JSON, and registers the bundled git skill. The wrappers resolve the
checkout's selected identity, inject the author and credential, and exec the
real `git`/`gh`/`gt` with all arguments untouched; when no identity resolves
the command runs unchanged. The identity layer configures and never blocks.
Owner identities are listed in `status` but `use` refuses them.

## Files

- `bin/` — the `agent-identity`, `git`, `gh` and `gt` wrapper entry points
  shipped with the package.
- `src/identity/` — resolver, providers, CLI and wrapper exec (this directory).
- `src/identity/skills/git/` — the bundled `git` identity skill and its
  `gitea.md` and `github.md` host guides, registered by the plugin.
- `src/identity/runtime.ts` — the plugin hook that injects `PATH` and
  environment values; shared names live in `src/constants.ts`.
- `test/identity.test.ts` — tests and synthetic fixtures.

Hosts carry explicit `canonical` (and Gitea `web`) URLs; hostnames and the SSH
alias (and `web` hostname) become aliases. GitHub App keys are read from
`identity.credentialsPath`; the identity `app.key` is a relative file name.

Wrappers execute the installed plugin sources from their own package
directory:

```sh
exec bun "$root/src/identity/cli.ts" "$@"
exec bun "$root/src/identity/agent-exec.ts" git "$@"
```

## Commands

```sh
agent-identity status [--json]
agent-identity use <identity-id>
agent-identity credential <host>
```

`status` shows the resolved checkout identity; `use` selects an agent identity
for the checkout; `credential` is the internal GitHub App git credential
helper.

## Setup

The Gitea provider uses an SSH alias and the `gt` keyring account; the host
entry declares the alias and `gt_user`, and the remote canonical base. The
GitHub provider uses the GitHub Apps configured in the identities; keys live
under `identity.credentialsPath`, outside the workspace at 0600.

## Safety

- No secrets in this directory; keys stay outside the repos at 0600.
- Credentials are minted or selected per command, never stored in remotes, git
  config or a shell profile.
- Only run agents on trusted branches. The App key can write to the repos it is
  installed on.
- The wrappers never block a command: identity resolution only injects the
  author and credentials, and any resolution failure passes the command
  through unchanged. Branch and merge discipline is the caller's concern.
