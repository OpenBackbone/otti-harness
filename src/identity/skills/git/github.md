# GitHub git

## Checkouts & identities

- GitHub App identities are configured in the `otti-identity` plugin options;
  keep owner identities for review and merge.
- Each repo has its own branch protection. Identities without a merge use leave
  merging to the owner.
- App git pushes are not signed automatically; check the target repository's
  rules for signature requirements.
- Keep examples, fixtures and docs synthetic.

## Commands

Select the GitHub identity with `identity_switch`, then run `git` and `gh`
with the shell working directory at the checkout. The plugin shell hook
injects that identity's author, installation token and GitHub config, and the
tools run with all arguments unchanged. Use `gh pr create`, `gh pr comment`,
`gh pr review`, `gh issue`, `gh pr checks`, `gh pr view` and `gh api` normally.

## Failures

- `GitHub App is not configured` — missing `app.id` / `app.installation` in
  plugin options, or the identity was not selected.
- `private key not found` — missing `.pem` under `identity.credentialsPath`
  at the configured `app.key` file name.
- `401 Bad credentials` — check the App ID, installation ID and key.
- `403 Resource not accessible by integration` — a missing permission, or the
  installation was not re-approved after a permission change.
- `refusing to allow a GitHub App to ... workflow` — missing Workflows permission.
- `no agent identity` — no identity in `identity_list` matches the checkout
  remote's host and `repos` pattern, or the App is not installed on it.

The private key is the highest-value secret: mode `0600`, outside any repo, one
per machine, and revocable. Only run agents on trusted branches; do not let an
untrusted branch load its own `.opencode` plugins.

## App setup (owner)

1. Target org or account → Settings → Developer settings → GitHub Apps → New
   GitHub App. Webhook inactive; install only on this account.
2. Repository permissions: Contents, Pull requests, Issues and Workflows
   read/write; Checks read; Actions read/write (for `gh run rerun`); Metadata
   read. Create the app.
3. Generate a private key and store it in the configured `credentialsPath`
   (for example `~/.config/opencode/github-app/<app-slug>.pem`) with mode `0600`.
4. Install the app on the target org or account (all or selected repositories).
5. Fill the identity entry in the `otti-identity` plugin options (with a clear
   `description` for agents):

```sh
gh api /orgs/<org>/installations \
  --jq '.installations[] | select(.app_slug=="<app-slug>") | .id'
gh api '/users/<app-slug>[bot]' --jq .id
```

   For a personal account installation, query `/user/installations` instead. Set
   `app.id`, `app.installation`, `app.key` (the file name under
   `credentialsPath`), and `email` to
   `<bot-id>+<app-slug>[bot]@users.noreply.github.com`.
6. Confirm the identity appears in `identity_list`, select it with
   `identity_switch`, and test with a throwaway branch, commit, push, PR and
   comment. Delete the branch and close the PR.

If permissions change later, re-approve them on the installation; old tokens
keep the old permission set.
