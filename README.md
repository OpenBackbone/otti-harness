# otti-harness

One portable [OpenCode](https://opencode.ai) V2 plugin:

- **`otti-identity`** (export `./identity`) — forge credentials: wrapper
  commands (`agent-identity`, `git`, `gh`, `gt`) first on `PATH` that resolve
  the checkout's identity and inject commit author and credentials, then run
  the real command unchanged. It blocks nothing. See
  [`src/identity/README.md`](src/identity/README.md) for the identity model.

The package has one entrypoint, `otti-identity`, carrying its own options
section (see Install).

## Install

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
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
Configuration reference. The parser rejects unknown keys, and invalid options
make the plugin log a warning and stay inactive.

> Migrating from the pre-rewrite config: the `task`, `guards`, `reviewers`,
> `codingRules`, and `binaries` sections are no longer accepted, and neither
> are `identity.prPolicyCheckerPath` or `identity.sync`. A config still
> carrying them makes the plugin log `invalid options` and stay inactive
> until the stale keys are removed. The `otti-agents` plugin and the
> `./agents` export were removed; the coding rules live in
> [`AspadaX/.agents`](https://github.com/AspadaX/.agents) again.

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

## Scope

The package is intentionally generic:

- `otti-identity` manages git identity wrappers and forge credential providers
  from a workspace registry, while machine-specific hosts, keys, and paths
  stay in local configuration.
- Coding rules and other agent instructions live in workspace repositories,
  not in this package.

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
