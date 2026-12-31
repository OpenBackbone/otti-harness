# Agent instructions for otti-harness

Portable OpenCode V2 package with two plugins: `otti-agents` (task groups over
a per-session Context store, guideline injection, runtime guards, forge-free
worktrees) and `otti-identity` (forge credentials: PATH wrappers, command
planner, push/PR/issue/merge guards). There is no combined entrypoint.

## Layout

- Entrypoints: `src/agents/index.ts` (`otti-agents`, export `./agents`) and
  `src/identity/index.ts` (`otti-identity`, export `./identity`). Each parses
  only its own options (`src/options.ts`: `parseAgentsOptions` /
  `parseIdentityPluginOptions`); the identity plugin also parses `task`
  because its wrappers carry the merge policy derived from it.
- `src/agents/` is otti-agents: the group state machine (`group.ts`), the
  per-session Context store (`context.ts`), deterministic truncation and
  guideline assembly (`format.ts`), tools (`tools.ts`), the joining service
  (`service.ts`), the editing/permission gates (`gates.ts`), local worktree
  allocation (`worktree.ts`), and prompt assets (`prompts/`).
- `src/guards/` holds the deterministic guards otti-agents registers:
  background shell, compaction cap, loop guard (`loop-guard/`), and their
  registration (`register.ts`).
- `src/identity/` is the agent-identity layer: registry config, identity
  resolution, and selection (`config.ts`, `resolve.ts`, `selection.ts`),
  workspace, remote, and git helpers (`workspace.ts`, `remote.ts`, `git.ts`),
  wrapper runtime and workspace sync (`runtime.ts`, `sync.ts`), the
  `agent-identity` CLI and wrapper entry points (`cli.ts`, `command-line.ts`,
  `agent-exec.ts`), wrapper command planning (`policy.ts`), push, PR, issue,
  and merge guards (`push-guard.ts`, `pr-guard.ts`, `issue-guard.ts`,
  `merge-guard.ts`, `merge-api.ts`), registry `check` and `migrate`, and forge
  credential providers (`providers/`). `src/identity/README.md` diagrams the
  layer.
- Shared plumbing: `src/constants.ts` (every literal value, defined once),
  `src/options.ts` (option validation/defaults), `src/command.ts` (external
  commands behind one runner interface), `src/errors.ts`,
  `src/validation.ts`, `src/storage.ts`, `src/plugin-root.ts`, and
  `src/sequential-id.ts`. `src/task/` retains only the shared pieces both
  plugins still consume: prompt-asset/brief and coding-rules loading
  (`instructions.ts`), pure policy helpers (`policy.ts`, `git.ts`), and the
  task-state types (`workflow.ts`, types only).
- Coding-rules assets live in `src/task/prompts/`; behaviour guidelines and
  the group reviewer brief live in `src/agents/prompts/`. All are injected by
  otti-agents, not loaded as separate skills.
- Tests live in `test/` and call only the public API of the modules they cover.

## Rules

- Every user- or workspace-specific value is a plugin option; code carries
  only generic defaults and named constants.
- Unknown option keys are rejected in every section; map-shaped sections take
  caller keys, subject to safe-key validation for list maps.
- otti-agents must stay forge-free: no forge APIs or CLIs, only local git (via
  `binaries.git`) for worktrees. Forge state (tasks, PRs, reviews) is never
  stored by otti-agents.
- Do not add a dependency for something the standard library or the plugin API
  already provides.
- Run `bun test` and `bun run typecheck` before delivering.
- Fixtures and examples stay synthetic: no private hosts, names, or secrets.
