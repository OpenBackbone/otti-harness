# otti-harness

One package containing two portable [OpenCode](https://opencode.ai) V2 plugins:

- **`otti-agents`** (export `./agents`) — agentic behaviour with no forge
  coupling: a per-session Context store, task groups with reviewer-only task
  close, injected behaviour/coding guidelines, deterministic guards, and
  forge-free local worktrees.
- **`otti-identity`** (export `./identity`) — forge credentials: wrapper
  commands (`agent-identity`, `git`, `gh`, `gt`) first on `PATH`, per-command
  author/credential injection, push/PR/issue/merge command guards, and
  throttled workspace sync. See [`src/identity/README.md`](src/identity/README.md)
  for the identity model and safety rules.

There is no combined default entrypoint any more. Add one plugin entry per
export, each carrying only its own options section (see Install). The two
plugins interact only through the shell environment and wrapper-first `PATH`
that `otti-identity` exports; `otti-agents` never calls a forge.

## Install

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "otti-harness/agents",
      "options": {
        "task": {
          "worktreeRoot": ".worktrees"
        },
        "reviewers": {
          "agents": { "reviewer": "openai" },
          "providerFamilies": { "opencode-go": "deepseek" }
        }
      }
    },
    {
      "package": "otti-harness/identity",
      "options": {
        "identity": {
          "registryPath": ".opencode/identities.yaml",
          "workspaceLayoutPath": "workspace.yaml",
          "ingressRoutesPath": "routes.yaml",
          "prPolicyCheckerPath": "pr_policy.py"
        },
        "task": {
          "requiredChecks": ["ci / checks"]
        }
      }
    }
  ]
}
```

All options are optional; omitted fields take the defaults listed in the
Configuration reference. Each parser rejects the other plugin's top-level
sections as unknown keys, and invalid options make only that plugin log a
warning and stay inactive.

> Migrating from the combined plugin: split the old single `options` object
> between the two entries as above (`identity` goes to `otti-identity`, the
> rest to `otti-agents`, and `task` is repeated in both because the identity
> wrappers derive their merge policy from it). Options of the removed legacy
> task workflow (`task.forge`, `task.giteaHosts`, `task.mergeMethod`,
> `task.autoCompact`, and friends) are no longer accepted.

## otti-agents

### Context and instruction injection

Every session (root and subagents) gets a durable per-session Context in
plugin storage under `otti-harness.context:<sessionID>`; subagent sessions
resolve the Context through their ancestor sessions. The Context holds notes
plus the task-group record — a group may be drafted in plan/discussion mode
and is started (locked) only in build mode. On each prompt the plugin injects
into the session instruction entry:

- the bundled behaviour guidelines (`src/agents/prompts/behaviour-guidelines.md`);
- the bundled coding rules (`src/task/prompts/coding-rules.md` plus its Rust
  annex in `src/task/prompts/rust.md`, always bundled together) unless
  `codingRules.enabled` is false;
- for subagent sessions, a role brief (reviewer / worker / errand-runner)
  naming the session's group, worktree, and the group tools.

Compaction is deterministic when `task.deterministicTruncation` is true (the
default): the compaction hook renders the summary from the Context store
instead of a model summary, so notes and group state survive truncation.

### Task groups

Task groups are planned as a whole and locked once started. Tools live in the
`otti` namespace (`otti_group_*`):

| Tool | What it does |
| --- | --- |
| `otti_group_draft` | Draft a group: title plus tasks, each with a fixed definition of done, into the session Context. Planning/discussion agents may draft. |
| `otti_group_start` | Build mode only: lock the drafted group, allocate its local worktree, and enable the editing gate. |
| `otti_group_add_task` | Append one pending task with its own definition of done to a draft or locked group. |
| `otti_group_request_finish` | Mark a pending task `verifying` once its definition of done is met. |
| `otti_group_review` | Reviewer subagents from a different model family only: approve closes the task, changes sends it back to pending. When every task is closed the group finishes. |
| `otti_group_note` | Append a durable note to the Context. |
| `otti_group_status` | Show the Context summary: group, task states, definitions of done, notes, next step. |

Group lifecycle: `draft → locked → finished`; task lifecycle:
`pending → verifying → closed` (reviewer-only close). Locked groups accept
only appended tasks and finish requests — no other mutation.

### Worktrees and the editing gate

Starting a group allocates one local git worktree at
`<workspace>/<task.worktreeRoot>/<branch>` where the branch is derived from
the group title plus a short allocation suffix, so same-title groups in
different sessions never share a worktree. This is forge-free: branches start
from the local `task.baseBranch`, nothing is pushed by the plugin.

The permission hook enforces the gate:

- discussion agents (`task.discussionAgents`, default `["plan"]`) cannot edit
  files or run shell commands;
- reviewer and errand-runner subagents cannot edit, and may run only
  validated read-only shell commands;
- everyone else may edit only inside the verified group worktree, and only
  when a group is locked — no group, a draft group, or a finished group all
  deny edits with a message naming the next tool to call.

### Guards

`otti-agents` also registers the deterministic runtime guards
(`src/guards/register.ts`), configured under `guards`:

- **Compaction cap** — lowers each model's input window to
  `guards.compactionCap.inputLimit` when its effective window is larger;
  `exclude` models (`providerID/modelID`) are left unchanged.
- **Background shell** — shell calls that sleep at least
  `backgroundShell.minimumSleepSeconds` or set a foreground timeout above
  `backgroundShell.maxForegroundTimeoutMs` are converted to background runs.
- **Loop guard** — on session-context requests for matching models, repeated
  identical `read` results collapse to a pointer to the first, and repeated
  identical calls gain warning/correction notes at `repeatDetection.warnAt` /
  `correctAt`. `observeOnly` reports without modifying requests; the optional
  verdict log writes daily JSONL files (tool names, counts, IDs only).

An idle guard nudges a root build session whose locked group has open tasks:
at most once (`DEFAULT_MAX_IDLE_NUDGES` = 1) until the next prompt or tool
call resets it. Subagent sessions are never nudged, and sessions with
background work running are skipped (`task.idleGuard`, default on).

## otti-identity

When `identity.enabled` is true and both the registry file and its sibling
wrapper directory exist, the plugin:

- puts the wrapper directory first on the shell `PATH` and exports the
  registry path, workspace root, wrapper bin directory, configured workspace
  paths, and the merge policy derived from the `task` section — under both
  `OTTI_HARNESS_ROOT` and `OTTI_IDENTITY_ROOT` (plugin package root) so
  wrapper scripts written against either name keep working;
- on the workspace's main checkout, starts a throttled `agent-identity sync`
  when the plugin activates and before tool calls.

The wrappers execute `$OTTI_IDENTITY_ROOT/src/identity/cli.ts` or
`agent-exec.ts` (for `git`, `gh`, `gt`). The resolver requires a selected agent
identity for writes, injects commit author and forge credentials, and borrows
repo credential helpers only through the wrapper. Merges are guarded at the
command layer by the identity merge guard (review/CI/policy checks from the
exported merge policy); there is no agents-side merge preflight or
direct-merge text guard any more.

## Configuration reference

### `task` (otti-agents)

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable the group tools and hooks (guards still register). |
| `baseBranch` | `"main"` | Local branch new group worktrees start from. |
| `worktreeRoot` | `".worktrees"` | Directory under the workspace root holding group worktrees. |
| `discussionAgents` | `["plan"]` | Agent names treated as read-only discussion mode. |
| `deterministicTruncation` | `true` | Render compaction summaries from the Context store. |
| `idleGuard` | `true` | Nudge idle build sessions with open group tasks. |

### `task` (otti-identity)

The identity plugin parses the same `task` section to build the merge-policy
environment its wrappers enforce. Fields the merge policy reads:

| Option | Default | Description |
| --- | --- | --- |
| `baseBranch` | `"main"` | Base branch merges must target. |
| `requirePlan` | `true` | Require a recorded plan in the task issue. |
| `requireReview` | `true` | Require an approving review at the merge head. |
| `requireCi` | `true` | Require green CI checks. |
| `requiredChecks` | `[]` | Exact commit-status context names required. |
| `requireBranchProtection` | `true` | Require branch protection on the base branch. |
| `priorArtHeading` | `"## Prior art"` | Heading that must be non-empty in the latest plan comment. |
| `protectedPaths` | generic list | Glob patterns that block merges. |
| `repositoryProtectedPaths` | `{}` | Per-repository glob patterns keyed by repository directory name. |
| `generatedPaths` | generic list | Glob patterns excluded from changed-line counting and skip-marker checks. |
| `maxChangedLines` | `800` | Maximum changed non-generated lines per merge. |
| `protectTests` | `true` | Block deletion of test files. |
| `needsHumanLabels` | `["needs-human"]` | Labels that block merges. |

`otti-agents` parses (and validates) the same fields but uses only its subset
above; keep the two copies in sync if you rely on the merge policy.

### `guards` (otti-agents)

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

### `identity` (otti-identity)

Paths are relative to the workspace root unless absolute; a leading `~/`
expands to the home directory.

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable the identity wrapper hook, workspace sync, and identity environment export. |
| `registryPath` | `".opencode/identities.yaml"` | Identity registry file; its sibling `bin/` directory holds the wrappers. |
| `workspaceLayoutPath` | `"workspace.yaml"` | Workspace layout file used to resolve host addresses and checkouts. |
| `ingressRoutesPath` | `"routes.yaml"` | Ingress routes file used to resolve host web domains. |
| `prPolicyCheckerPath` | `"pr_policy.py"` | PR policy checker run before `gh pr create` / `gt pr create`. |
| `sync` | `true` | Fast-forward clean workspace checkouts through `agent-identity sync`. |

### Other otti-agents options

| Option | Default | Description |
| --- | --- | --- |
| `codingRules.enabled` | `true` | Inject the bundled coding-rules instructions into every session. |
| `reviewers.agents` | `{}` | Agent IDs treated as reviewers regardless of session model name; also the reviewer family fallback when the session reports none (a known session family wins). |
| `reviewers.providerFamilies` | `{}` | Map a provider ID to a model family; unmapped providers use the provider ID as the family. |
| `binaries.git` | `"git"` | Git executable used for group worktrees. |
| `binaries.gh` | `"gh"` | Accepted for compatibility; otti-agents itself never calls a forge CLI. |
| `binaries.gt` | `"gt"` | Accepted for compatibility; otti-agents itself never calls a forge CLI. |

## Scope

The package is intentionally generic:

- `otti-agents` is forge-free. Forge access happens through whatever
  identity-wrapped `git`/`gh`/`gt` the workspace configures; the plugin only
  talks to local git for worktrees.
- `otti-identity` manages git identity wrappers and forge credential providers
  from a workspace registry, while machine-specific hosts, keys, and paths
  stay in local configuration.
- The bundled behaviour guidelines and coding rules are the default
  instructions; repositories can still keep their own skills and documentation.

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
