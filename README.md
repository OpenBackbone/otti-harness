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

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "otti-harness/identity",
      "options": {
        "identity": {
          "credentialsPath": "~/.config/opencode/github-app",
          "hosts": {
            "gitea": {
              "canonical": "ssh://git@192.0.2.10:222/",
              "web": "https://gitea.example.test",
              "ssh_alias": "gitea-bot",
              "gt_user": "example-agent"
            },
            "github": {
              "canonical": "https://github.com/"
            }
          },
          "identities": [
            {
              "id": "gitea-bot",
              "host": "gitea",
              "account": "example-agent",
              "name": "OpenCode Agent",
              "email": "example-agent@noreply.gitea.example.test",
              "provider": "gitea",
              "repos": ["example/*"],
              "agent": true
            },
            {
              "id": "github-bot",
              "host": "github",
              "account": "example-agent[bot]",
              "name": "Example Agent",
              "email": "12345+example-agent[bot]@users.noreply.github.com",
              "provider": "github-app",
              "repos": ["example/*"],
              "agent": true,
              "app": { "id": 123, "installation": 456, "key": "example-agent.pem" }
            },
            {
              "id": "owner-gitea",
              "host": "gitea",
              "account": "example-owner",
              "provider": "owner",
              "agent": false
            }
          ]
        }
      }
    }
  ]
}
```

The parser rejects unknown keys, and invalid options make the plugin log a
warning and stay inactive. `credentialsPath` must be absolute or start with
`~/`, which expands to the home directory.

## otti-identity

The plugin registers the bundled `git` identity skill from
`src/identity/skills/git/` (its `SKILL.md` with the `gitea.md` and `github.md`
host guides), puts the package's `bin/` wrapper directory first on the shell
`PATH`, and exports the validated config as JSON to shells and plugin-spawned
commands.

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

| Option | Required | Description |
| --- | --- | --- |
| `credentialsPath` | for GitHub App identities | Directory holding GitHub App private keys; `app.key` is a relative file name under it. |
| `hosts` | yes | Map of host id to host configuration. |
| `identities` | yes | Non-empty list of identities; `repos` scopes an agent identity to `owner/repo` patterns on its host. |

Host fields:

| Field | Required | Description |
| --- | --- | --- |
| `canonical` | yes | Canonical remote base URL; its hostname is an alias. |
| `web` | no | Web base URL for the host; its hostname is an alias. |
| `aliases` | no | Extra remote host aliases. |
| `ssh_alias` | no | Agent SSH host alias for Gitea remotes; also an alias. |
| `gt_user` | no | `gt` CLI account for Gitea credentials. |

Agent identities need `id`, `host`, `account`, `name`, `email`, `provider`,
`repos` and `agent: true`; GitHub App identities also need
`app: { id, installation, key }`. Owner identities set `provider: owner` and
`agent: false`.

## Scope

The package is intentionally generic:

- `otti-identity` manages git identity wrappers and forge credential providers
  from plugin options, while machine-specific hosts, keys, and paths stay in
  plugin configuration.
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

Tests are run through the public module APIs and use synthetic fixtures.
Keep fixtures, examples, and docs free of private hosts, names, and
credentials.

## License

Apache-2.0. See [LICENSE](LICENSE).
