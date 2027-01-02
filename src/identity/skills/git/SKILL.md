---
name: Git
description: Agent git identity selection with the identity_list and identity_switch tools, remotes, branches, PRs, issues and repos across Gitea and GitHub. Use before any git, gh or gt write, when a checkout has no selected identity, when cloning, syncing, creating a repo or opening a PR or issue, or when setting up a GitHub App or switching between Gitea and GitHub.
---

## Layout

- Identity configuration: `otti-identity` plugin options in `opencode.json` (`hosts`, `identities` with `description`, `credentialsPath`).
- Identity tools: `identity_list` shows the identities available for a checkout, their descriptions and the current selection; `identity_switch` selects one for that checkout worktree.
- The plugin shell hook injects the selected identity's commit author and credentials into `git`, `gh` and `gt` commands. Nothing is injected until an identity is explicitly selected.

Read only the host guide you need beside this file:

| Host | Guide | When to read |
| --- | --- | --- |
| Gitea | [gitea.md](gitea.md) | Remotes, `gt` CLI, workspace repos, new repos & `main` protection, deploy keys, Gitea troubleshooting |
| GitHub | [github.md](github.md) | GitHub App identities, `gh` usage, failures, owner App setup |

## Rules

- Owner identities are owner-only; `identity_switch` refuses them. Never use an owner identity, another checkout's identity, or personal credentials.
- Select an identity with `identity_switch` before any `git`, `gh` or `gt` write. If `identity_list` has no applicable identity or its descriptions do not make the choice clear, ask the owner.
- Never override the selected identity's author or credentials via repo-local git config, `git -c user.*`, `--author`, or `credential.*`.
- With no identity selected, no author or credentials are injected; read-only `git` still works. If a selected identity cannot be injected, the shell returns an identity error instead of running the command; fix the selection with `identity_switch` or ask the owner.
- Keep checkout remotes canonical to the configured host URL. Never write an SSH alias or token into a remote.
- Run `git`, `gh` and `gt` commands with the shell working directory at the target checkout. The hook resolves identity from the command's starting directory, not from `-C` or `cd` targets.
- Identity bindings come from plugin config: Gitea identities set Git author and `GITEA_CLI_USER`; GitHub App identities mint a one-hour installation token for `git` and `gh`.

## Procedures

### First write in a checkout or worktree

Call `identity_list` for the checkout path, choose an available identity whose description matches the work, and call `identity_switch` with its id and the checkout path.

- Every new worktree starts unselected; list and switch again there.
- If the available descriptions are ambiguous or none applies, ask the owner before switching.
- Record the selected identity in the task issue.
