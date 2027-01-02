# Gitea git

Use the `gt` CLI for Gitea issues and pull requests.

## Account & permissions

- Read the active account from the identity tools; keep owner and agent
  identities separate.
- Keep SSH keys outside repositories with owner-only permissions. Ask the owner
  before adding another machine's key.
- Repo admin access varies. Check with
  `gt api repos/<owner>/<repo> --jq .permissions.admin`. Leave repo deletion,
  transfers and org settings to the owner.
- Some Gitea setups exempt bot accounts from 2FA. If authenticated API calls
  return 404 for private repos, verify the selection and credentials first.

## Remotes

- Keep checkout remotes canonical. Use the configured host canonical URL;
  the plugin shell hook injects the selected identity's credentials per command.
- Keep hosts, ports, web URLs and SSH aliases in plugin configuration, not in
  this skill.
- Never put a token in a URL, file, commit or command line.

## `gt` trap

`gt` needs the identity's SSH alias mapped to the Gitea host, or it fails in a
checkout with `SSH remote does not match a configured instance`. Select the
Gitea identity with `identity_switch` first so `GITEA_CLI_USER` is injected:

```sh
gt config set ssh_host <ssh-alias>:<port> --host <web-url>
```

If `gt` still can't resolve a checkout, pass `--repo <owner>/<repo>`; for
`gt pr create` also pass `--head <branch>`.

## Workspace repos

- Follow the workspace layout and repository conventions; nested repos are
  listed in the parent `.gitignore` or tracked as submodules.
- Repos follow the default branch; the identity plugin does not sync
  checkouts. Fast-forward clean shared checkouts yourself and leave dirty,
  diverged or off-branch ones alone.
- When creating a repo, register its path and `description` in the workspace
  layout; the parent ignores nested repos or tracks submodules.
- On a new repo with no protection rules, disable direct and force pushes to
  the default branch and require the repository's CI check. Preserve existing
  rules.
- Before merging, verify the agent account can merge but cannot push directly
  and that the check is mandatory. Confirm the first PR reports the check and
  record the result on the task issue. If blocked, stop and send the owner the
  repo URL and reason. The identity plugin does not enforce branch protection;
  this check is the gate.
- Scope server deploy keys to one repo; never use a user token or password. If
  a server pull returns 401, check the repo has that host's deploy key first.

## Troubleshooting

- `Permission denied (publickey)`: test with `ssh -T -p <port> git@<host>`.
- `Host key verification failed`: stop and ask the owner.
- Don't change Gitea config, accounts, tokens or auth sources from an agent
  checkout; those are owner-managed deployment changes.
