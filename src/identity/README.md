# Agent identity

Agent-facing identity selection and per-command credential injection for
OpenCode shells.

```mermaid
flowchart LR
  subgraph agent["agent"]
    T["identity_list / identity_switch tools"]
  end
  subgraph plugin["otti-identity plugin"]
    CFG[("plugin options")]
    SEL[("worktree selection<br/>.git/agent-identity.json")]
    HOOK["shell.create.before hook"]
    T --> CFG
    T --> SEL
    HOOK --> CFG
    HOOK --> SEL
  end
  subgraph shell["OpenCode shell command"]
    TOOLS["git · gh · gt"]
  end
  HOOK -->|"selected identity env + git config"| TOOLS
```

The plugin validates its options (hosts, identities with descriptions, and
the credentials directory) and registers the bundled git skill, the
`identity_list` and `identity_switch` tools, and the shell hook. Agents look
up the identities available for a checkout and switch explicitly; when the
choice is unclear they ask the owner. Nothing is auto-selected.

The hook applies only an explicit selection, and only when the shell command
starts in the checkout carrying that selection: commit author env, Gitea URL
rewrite plus `gt` credential helper and `GITEA_CLI_USER`, or a cached GitHub
App installation token via `GH_TOKEN`/`GH_HOST` and an HTTP authorization
header. With no selection the shell environment is unchanged; if a selected
identity cannot be injected, the hook replaces the shell command with a
fail-closed error message the model can read, instead of interrupting the
session or allowing ambient credentials.

## Files

- `src/identity/` — resolver, providers, tools and shell hook (this directory).
- `src/identity/tools.ts` — the `identity_list` and `identity_switch` tools.
- `src/identity/runtime.ts` — the shell hook that injects the selected identity.
- `src/identity/skills/git/` — the bundled `git` identity skill and its
  `gitea.md` and `github.md` host guides, registered by the plugin.
- `test/identity.test.ts` — tests and synthetic fixtures.

Hosts carry explicit `canonical` (and Gitea `web`) URLs; hostnames and the SSH
alias (and `web` hostname) become aliases. GitHub App keys are read from
`identity.credentialsPath`; the identity `app.key` is a relative file name.
Each identity has an optional `description` shown to agents in `identity_list`.

## Tools

- `identity_list({ directory? })` — available agent identities, their
  descriptions and the current selection; `directory` defaults to the session
  directory.
- `identity_switch({ identity, directory? })` — select one available agent
  identity for the worktree; refuses owner and out-of-scope identities.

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
- The shell hook injects the author and credentials only for an explicitly
  selected identity; a broken selection or injection failure returns a
  fail-closed error message through the shell result instead of interrupting
  the session or falling back to ambient credentials. Branch and merge
  discipline is the caller's concern.
