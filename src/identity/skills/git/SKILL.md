---
name: Git
description: Agent git identity selection, wrappers, remotes, branches, PRs, issues and repos across Gitea and GitHub. Use before any git, gh or gt write, when a checkout has no selected identity, when cloning, syncing, creating a repo or opening a PR or issue, or when setting up a GitHub App or switching between Gitea and GitHub.
---

## Layout

- Identity registry: `.opencode/identities.yaml` (or the configured `identity.registryPath`).
- Command wrappers: the registry's sibling `bin/` directory (`git`, `gh`, `gt`, `agent-identity`; put on `PATH` by the identity plugin).

Read only the host guide you need beside this file:

| Host | Guide | When to read |
| --- | --- | --- |
| Gitea | [gitea.md](gitea.md) | Remotes, `gt` CLI, workspace repos, new repos & `main` protection, deploy keys, Gitea troubleshooting |
| GitHub | [github.md](github.md) | GitHub App identities, `gh` usage, failures, owner App setup |

## Rules

- Owner identities are owner-only; `agent-identity use` refuses them. Never use an owner identity, another checkout's identity, or personal credentials.
- Never bypass wrappers via an absolute `git` path, `git -c user.*`, `--author`, or repo-local `credential.*`.
- If a checkout has no agent identity, stop and ask the owner.
- Wrappers never block a command: when no identity resolves, or resolution fails, they pass the command through unchanged. Run `agent-identity status` to check the selection instead of working around the wrappers.
- Keep checkout remotes canonical to the configured host and URL (the workspace layout's `git_base` when present). Never write an identity's SSH alias or credentials into a remote: wrappers inject them per command.
- Identity bindings come from the registry: Gitea identities set Git author and `GITEA_CLI_USER`; GitHub App identities mint a one-hour installation token for `git` and `gh`.

## Procedures

### First write in a checkout or worktree

```sh
agent-identity status
agent-identity use <identity>
```

- Read-only `git` works without a selection; `status` prints the push remote, host, available identities, uses, and active selection.
- Every new worktree starts unselected; run `status` and `use` again there.
- Record the selected identity in the task issue.

### Audit workspace identities

```sh
agent-identity check --workspace <workspace-root>
```

Reports unresolved hosts, non-canonical remotes, repo-local overrides, the `gt` default account and `ssh_host` mapping, and unconfigured GitHub Apps (`--ci` skips the local `gt` check). `agent-identity migrate --dry-run` lists remote/credential repairs for the owner to run on machines still using the old alias.
