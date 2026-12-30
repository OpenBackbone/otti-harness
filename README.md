# otti-harness

A portable [OpenCode](https://opencode.ai) V2 plugin that turns a task workflow
into deterministic tools, gates, and hooks:

- **Task workflow** — staged work in isolated git worktrees with explicit plan,
  review, merge, and finish steps. Edits are blocked until a task is planned and
  confined to its worktrees; merging goes through one preflight and direct
  `gh pr merge` / `gt pr merge` shell calls are denied.
- **Runtime guards** — a model compaction cap, automatic backgrounding of long
  shell commands, a loop guard for repeated tool calls, and a guard that blocks
  direct forge merges.
- **Identity layer** — puts workspace wrapper commands (`agent-identity`, `git`,
  `gh`, `gt`) first on `PATH`, injects the selected agent identity's author and
  credential, throttles workspace sync, and guards pushes, PR creation, and
  merges.
- **Bundled instructions** — the task workflow and coding-rules prompt assets
  are injected into sessions by the harness (when `task.enabled` /
  `codingRules.enabled`), so every session shares the same coding rules, task
  workflow, anti-deferral rule, and subagent briefs without separate skills.

The package contains only portable code and generic defaults. Everything that
differs between machines or repositories (forge hosts, reviewers, protected
paths, binaries) is plugin configuration in `opencode.json`.

## Install

Add the plugin to `opencode.json` (or `opencode.jsonc`). A local checkout works
with a directory path; a published package works with its package name.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "./path/to/otti-harness",
      "options": {
        "task": {
          "giteaHosts": ["git.example.com"],
          "worktreeRoot": ".worktrees"
        },
        "reviewers": {
          "agents": {
            "reviewer": "openai"
          },
          "providerFamilies": {
            "opencode-go": "deepseek"
          }
        }
      }
    }
  ]
}
```

All options are optional; omitted fields take the defaults listed below. Invalid
options make the plugin log a warning and stay inactive instead of running with
a partial configuration.

## Task workflow

```mermaid
stateDiagram-v2
    [*] --> started: otti_task_start
    started --> planned: otti_task_plan
    planned --> reviewing: otti_task_open_pr
    reviewing --> approved: otti_task_review (approve)
    reviewing --> reviewing: otti_task_review (changes)
    approved --> reviewing: edit after approval / new head
    approved --> planned: otti_task_merge
    planned --> planned: otti_task_open_pr (next PR)
    planned --> finished: otti_task_finish
    finished --> [*]
```

### Tools

All tools are registered in the `otti` namespace and appear as `otti_task_*`:

| Tool | Input | What it does |
| --- | --- | --- |
| `otti_task_start` | `issue?`, `branch?`, `repos?` | Verifies the open issue (unless the forge is `local`), creates one git worktree per repo on the task branch, and records the task. `repos` defaults to the workspace root. |
| `otti_task_plan` | `plan` | Posts the plan as an `Auto-Plan` comment on the task issue and unlocks edits in the task worktrees. |
| `otti_task_open_pr` | `title`, `body`, `repo?` | Checks the worktree is clean and has changes, pushes the branch, opens the pull request with an `Auto-Task: owner/repo#N` marker in the body, and moves the task to `reviewing`. |
| `otti_task_review` | `verdict`, `findings?` | Records `approve` or `changes` for the current pull request head and posts an `Auto-Review: <sha>` comment. `findings` is required for `changes`. The reviewer must be from a different model family than the implementer when both families are known. |
| `otti_task_merge` | — | Runs the merge preflight and merges the approved pull request. For the local forge, it fast-forwards `<baseBranch>` in the clean source checkout. |
| `otti_task_finish` | — | Removes clean task worktrees, deletes local branches only when merged, preserves unmerged branches in the result, and marks the task `finished`. Requires no open pull request. |
| `otti_task_status` | — | Shows the active task stage, worktrees, pull requests, and the next step. |

The active task summary is injected into session instructions, so the model
sees the current stage, worktree paths, and next required tool on each prompt.
The task state is stored under the plugin storage key `otti-harness.task`.

### Worktrees and branches

Worktrees are created at:

```text
<workspace root>/<task.worktreeRoot>/<branch>/<repository directory name>
```

When `branch` is omitted, it is derived from the issue number and title as
`<number>-<slug>`. A branch is required when the task has no issue number,
such as a local-forge task.

The default branch is `main`. With a non-local forge, branches start from
`origin/<baseBranch>` and are pushed with upstream tracking. Local-forge tasks
use the local `<baseBranch>` even when the repository has an origin remote, and
local merges fast-forward `<baseBranch>` to the reviewed commit.

### Merge preflight

`otti_task_merge` refuses to merge unless all checks pass:

1. A task exists, a plan is recorded (unless `task.requirePlan` is false), and
   the active pull request is open.
2. The remote pull request head matches the local HEAD commit.
3. An approving review exists for that exact head commit (unless
   `task.requireReview` is false). A new head or an edit after approval voids
   the approval and moves the task back to `reviewing`.
4. For non-local forges, the pull request body contains exactly one
   `Auto-Task: <task ref>` line.
5. The pull request has no label from `task.needsHumanLabels`.
6. For non-local forges, the task issue is still open and has no blocking label.
7. CI is green unless `task.requireCi` is false. At least one check is required
   for non-local forges, and pending or failing checks block the merge.
8. The diff passes the policy, computed against the pull request's actual base
   branch (or `task.baseBranch` for the local forge):
   - no path matching `task.protectedPaths` or the repository-specific
     `task.repositoryProtectedPaths`;
   - no deleted test files (unless `task.protectTests` is false);
   - no added skip/ignore markers in non-generated source files;
   - non-generated changed lines do not exceed `task.maxChangedLines`.
9. The forge merge command is called with the reviewed commit as
   `--match-head-commit`, and the result is verified as merged. For the local
   forge, the clean source checkout must be on `<baseBranch>` and is
   fast-forwarded to the reviewed commit.

### Editing gate

The permission hook denies edit/write/patch tools when:

- there is no active task; or
- the task is in `started` (no plan yet) or `finished`; or
- the target path is outside all active task worktrees (including path-prefix
  lookalikes and `..` escapes).

A successful edit while the task is `approved` invalidates the approval and
moves the task back to `reviewing`.

## Guards

### Compaction cap

Lowers each model's input window to `guards.compactionCap.inputLimit` when its
effective window (the smaller of `limit.input` and `limit.context`) is larger.
Models listed in `exclude` (as `providerID/modelID`) are left unchanged.

### Background shell

Before a `shell` tool runs, a command that sleeps for at least
`guards.backgroundShell.minimumSleepSeconds` or sets a timeout above
`guards.backgroundShell.maxForegroundTimeoutMs` is converted to a background
command with no foreground timeout.

### Loop guard

On session context requests for matching models, the loop guard inspects tool
calls and results in the outgoing request:

- a repeated text-only `read` with the same input and result becomes a pointer
  to the earlier identical read;
- repeated identical calls and results add a warning note at `warnAt` and a
  correction note at `correctAt`;
- exempt tools are ignored, and JSON results are not modified (they can still
  be reported and logged).

Set `observeOnly: true` to log/return verdicts without changing the request.
The optional verdict log writes one JSON line per flagged call to daily files in
`verdictLog.directory` (tool names, counts, and IDs only; never inputs or
results) and removes files older than `retentionDays`.

### Direct merge guard

Shell commands invoking `gh pr merge` or `gt pr merge` are denied with a message
pointing to `otti_task_merge`. Other `gh`/`gt` commands are unaffected.

### Identity layer

When `identity.enabled` is true and both the registry file and its sibling
wrapper directory exist, the plugin:

- puts the wrapper directory first on the shell `PATH` and exports the registry,
  workspace root, plugin package root (`OTTI_HARNESS_ROOT`), and configured
  workspace paths so wrapper scripts can find the plugin's `src/identity/`
  entry points;
- exports the same settings to plugin-spawned commands such as task workflow
  git calls;
- on the workspace's main checkout, starts a throttled `agent-identity sync`
  run when the plugin activates and before tool calls.

The wrappers execute `$OTTI_HARNESS_ROOT/src/identity/cli.ts` or
`agent-exec.ts` (for `git`, `gh`, `gt`). The resolver requires a selected agent
identity for writes, injects commit author and forge credentials, and borrows
repo credential helpers only through the wrapper. See
[`src/identity/README.md`](src/identity/README.md) for the identity model and
safety rules.

### Coding rules instructions

The plugin injects the bundled coding-rules prompt assets from
`src/task/prompts/` into build and review sessions on startup, so repositories
do not need to copy them.

## Configuration reference

### `task`

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable the task workflow tools and hooks. |
| `forge` | `"auto"` | `"auto"`, `"github"`, `"gitea"`, or `"local"`. Auto detects `github.com` and hosts in `giteaHosts`, and treats other remotes as local. |
| `giteaHosts` | `[]` | Hostnames that identify Gitea remotes. |
| `baseBranch` | `"main"` | Base branch for worktrees, diffs, and pull requests. |
| `worktreeRoot` | `".worktrees"` | Directory under the workspace root that holds task worktrees. |
| `requirePlan` | `true` | Require `otti_task_plan` before edits. When false, a task starts in `planned`. |
| `requireReview` | `true` | Require an approving review at the current head before merge. |
| `requireCi` | `true` | Require green CI checks before merge. |
| `requiredChecks` | `[]` | Exact commit status context names required by the merge guard and branch protection. |
| `requireBranchProtection` | `true` | Require branch protection on `baseBranch` before merge in the merge guard. |
| `priorArtHeading` | `"## Prior art"` | ATX heading that must be non-empty in the latest `Auto-Plan` comment. |
| `mergeMethod` | `"merge"` | `"merge"`, `"squash"`, or `"rebase"`. |
| `deleteBranchOnMerge` | `false` | Delete the remote branch after merge. |
| `protectedPaths` | generic list | Glob patterns that block merge. Defaults cover agent/config files, dependency manifests and lockfiles, CI, deploy/migrations, and auth/secret paths. |
| `repositoryProtectedPaths` | `{}` | Per-repository glob patterns keyed by repository directory name, merged with `protectedPaths`. |
| `generatedPaths` | generic list | Glob patterns excluded from changed-line counting and skip-marker checks. Defaults cover lockfiles, caches, fixtures, snapshots, build output, and generated files. |
| `maxChangedLines` | `800` | Maximum changed non-generated lines per pull request. |
| `protectTests` | `true` | Block deletion of test files. |
| `needsHumanLabels` | `["needs-human"]` | Labels that block merge on the pull request or task issue. |
| `requireCleanFinish` | `true` | Refuse `otti_task_finish` when a worktree has uncommitted changes. |
| `deleteLocalBranchOnFinish` | `true` | Delete the local task branch after worktree cleanup. |
| `autoCompact` | `false` | Request session compaction after a successful merge. |
| `discussionAgents` | `["plan"]` | Agent names treated as read-only discussion mode; they cannot run mutating task operations. |
| `deterministicTruncation` | `true` | Render compaction summaries from durable task state instead of dropping conversation context. |
| `closeIssueOnFinish` | `true` | Close linked issues when `otti_task_finish` completes. |
| `idleGuard` | `true` | Nudge an idle session with an active task at most once until further activity. |

### `guards`

| Option | Default | Description |
| --- | --- | --- |
| `compactionCap.enabled` | `true` | Enable the model input-window cap. |
| `compactionCap.inputLimit` | `235000` | Input window cap in tokens. |
| `compactionCap.exclude` | `[]` | Models to leave unchanged, as `providerID/modelID`. |
| `backgroundShell.enabled` | `true` | Enable automatic backgrounding. |
| `backgroundShell.maxForegroundTimeoutMs` | `120000` | Timeout above which a shell call moves to the background. |
| `backgroundShell.minimumSleepSeconds` | `30` | Sleep duration that moves a shell call to the background. |
| `loopGuard.enabled` | `true` | Enable the loop guard. |
| `loopGuard.modelPattern` | `".*"` | Case-insensitive regex matched against `providerID/modelID`. |
| `loopGuard.observeOnly` | `false` | Report verdicts without modifying requests. |
| `loopGuard.readDeduplication.enabled` | `true` | Replace duplicate reads with a pointer. |
| `loopGuard.readDeduplication.tools` | `["read"]` | Tools treated as reads. |
| `loopGuard.repeatDetection.enabled` | `true` | Annotate repeated identical calls. |
| `loopGuard.repeatDetection.warnAt` | `2` | Consecutive identical results before a warning. |
| `loopGuard.repeatDetection.correctAt` | `3` | Consecutive identical results before a correction. |
| `loopGuard.repeatDetection.exemptTools` | `["question"]` | Tools excluded from repeat detection. |
| `loopGuard.messages.*` | built-in text | Message templates using `{tool}` and `{count}`. |
| `loopGuard.verdictLog.enabled` | `false` | Write verdicts to daily JSONL files. |
| `loopGuard.verdictLog.directory` | `"~/.local/share/opencode/otti-harness"` | Verdict log directory; a leading `~/` is expanded. |
| `loopGuard.verdictLog.retentionDays` | `30` | Days of verdict files to keep. |

### `identity`

Paths are relative to the workspace root unless absolute; a leading `~/` expands
to the home directory.

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable the identity wrapper hook, workspace sync, and identity environment export. |
| `registryPath` | `".opencode/identities.yaml"` | Identity registry file; its sibling `bin/` directory holds the wrappers. |
| `workspaceLayoutPath` | `"workspace.yaml"` | Workspace layout file used to resolve host addresses and checkouts. |
| `ingressRoutesPath` | `"routes.yaml"` | Ingress routes file used to resolve host web domains. |
| `prPolicyCheckerPath` | `"pr_policy.py"` | PR policy checker run before `gh pr create` / `gt pr create`. |
| `sync` | `true` | Fast-forward clean workspace checkouts through `agent-identity sync`. |

### Other options

| Option | Default | Description |
| --- | --- | --- |
| `codingRules.enabled` | `true` | Inject the bundled coding-rules instructions into build and review sessions. |
| `reviewers.agents` | `{}` | Map an agent ID to its model family, overriding the session model. |
| `reviewers.providerFamilies` | `{}` | Map a provider ID to a model family; unmapped providers use the provider ID as the family. |
| `binaries.git` | `"git"` | Git executable. |
| `binaries.gh` | `"gh"` | GitHub CLI executable. |
| `binaries.gt` | `"gt"` | Gitea CLI executable. |

## Scope

The plugin is intentionally generic:

- Forges are reached through `gh` (GitHub) and `gt` (Gitea), or through plain
  git for the `local` forge. The optional identity layer manages git identity
  wrappers and forge credential providers from a workspace registry, while
  machine-specific hosts, keys, and paths stay in local configuration.
- There is one active task per workspace; finish it before starting another.
- The bundled coding rules are the default rules; repositories can still keep
  their own skills and documentation.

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
