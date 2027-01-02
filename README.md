# otti-harness

Portable [OpenCode](https://opencode.ai) V2 plugins:

- **`otti-identity`** (export `./identity`) — explicit forge identity
  selection for agents. It registers `identity_list` and `identity_switch`
  tools and a shell hook that injects the selected identity's commit author
  and forge credentials into `git`, `gh` and `gt`. See
  [`src/identity/README.md`](src/identity/README.md) for the identity model.
- **`otti-reviewer`** (export `./reviewer`) — read-only reviewer subagent
  and `requestReview` tool. It bakes in the review procedure and deny-edit
  permissions, injects user-configured `codingRules` files, and returns
  findings directly to the root agent without posting to any forge.

Each plugin is its own entrypoint carrying its own options section (see Install).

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
              "description": "Gitea agent for example repositories: commits, pushes, PRs, issues, comments and reviews.",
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
              "description": "GitHub App for example repositories: commits, pushes, PRs and reviews.",
              "provider": "github-app",
              "repos": ["example/*"],
              "agent": true,
              "app": { "id": 123, "installation": 456, "key": "example-agent.pem" }
            },
            {
              "id": "owner-gitea",
              "host": "gitea",
              "account": "example-owner",
              "description": "Owner Gitea account; owner-only.",
              "provider": "owner",
              "agent": false
            }
          ]
        }
      }
    },
    {
      "package": "otti-harness/reviewer",
      "options": {
        "reviewer": {
          "agentId": "otti-reviewer",
          "description": "Reviews a change against coding rules first, then code quality.",
          "model": "example-provider/example-model#low",
          "codingRules": [
            "~/rules/coding-rules.md"
          ]
        }
      }
    }
  ]
}
```

The parser rejects unknown keys, and invalid options make the plugin log a
warning and stay inactive. `credentialsPath` and `codingRules` paths must be
absolute or start with `~/`, which expands to the home directory.

## otti-identity

The plugin registers the bundled `git` identity skill from
`src/identity/skills/git/` (its `SKILL.md` with the `gitea.md` and `github.md`
host guides), the two identity tools, and one shell hook.

- **`identity_list({ directory? })`** shows the checkout, its target remote,
  the current selection and the available agent identities with their
  `description`. Nothing is selected automatically.
- **`identity_switch({ identity, directory? })`** stores one agent identity as
  the worktree selection in `.git/agent-identity.json`. Owner identities and
  identities whose host or `repos` do not match the checkout are refused.
- **Shell hook (`create.before`)** injects the explicitly selected identity
  into the shell environment: `GIT_AUTHOR_*`/`GIT_COMMITTER_*`, Gitea URL
  rewrite plus `gt` credential helper and `GITEA_CLI_USER`, or GitHub App
  `GH_TOKEN`/`GH_HOST` plus an HTTP authorization header and URL rewrites.
  With no selection, commands run without identity injection. If a selected
  identity cannot be injected, the hook replaces the command with a fail-closed
  error message returned to the model, rather than interrupting the session or
  falling back to ambient credentials.

The hook reads the shell command's starting directory, so run forge commands
with the shell working directory at the selected checkout instead of relying
on `git -C` or `cd` from another checkout.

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
| `gt_user` | for Gitea identities | `gt` CLI account for Gitea credentials. |

Agent identities need `id`, `host`, `account`, `name`, `email`, `provider`,
`repos` and `agent: true`; `description` is optional and shown by
`identity_list`. A Gitea identity's host needs `gt_user` and either
`ssh_alias` or `web`. GitHub App identities also need
`app: { id, installation, key }`. Owner identities set `provider: owner` and
`agent: false`.

### `reviewer` (otti-reviewer)

| Option | Required | Description |
| --- | --- | --- |
| `codingRules` | yes | Non-empty list of absolute or `~/` file paths injected into the reviewer subagent. Missing or unreadable files fail loudly. |
| `agentId` | no | Subagent ID registered with OpenCode (default: `otti-reviewer`). |
| `description` | no | Subagent description shown by OpenCode. |
| `model` | no | Optional `provider/model` or `provider/model#variant` override for the reviewer subagent and child sessions. |

`mode: "subagent"` and `permissions: [{ action: "edit", resource: "*", effect: "deny" }]` are baked in and not configurable. The review procedure (`src/reviewer/prompts/reviewer.md`) is also baked in; coding-rules files stay outside this repository.

## Scope

The package is intentionally generic:

- `otti-identity` manages explicit git identity selection and forge credential
  injection from plugin options, while machine-specific hosts, keys, and paths
  stay in plugin configuration.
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
