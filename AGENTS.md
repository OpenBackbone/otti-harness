# Agent instructions for otti-harness

Portable OpenCode V2 package with two plugins: `otti-agents` (subagent
registration and briefs, guideline injection, per-session notes/todos) and
`otti-identity` (forge credentials: PATH wrappers that resolve the checkout
identity and inject author/credentials, blocking nothing). There is no
combined entrypoint.

## Layout

- Entrypoints: `src/agents/index.ts` (`otti-agents`, export `./agents`) and
  `src/identity/index.ts` (`otti-identity`, export `./identity`). Each parses
  only its own options (`src/options.ts`); unknown keys are rejected.
- `src/agents/` is otti-agents: subagent registration and brief injection
  (`index.ts`), guideline assembly (`format.ts`), the per-session note and
  todo stores (`notes.ts`, `todos.ts`), and prompt assets (`prompts/`).
- `src/identity/` is the agent-identity layer: registry config, identity
  resolution, and selection (`config.ts`, `resolve.ts`, `selection.ts`),
  workspace, remote, and git helpers (`workspace.ts`, `remote.ts`, `git.ts`),
  wrapper runtime (`runtime.ts`), the `agent-identity` CLI and wrapper entry
  points (`cli.ts`, `command-line.ts`, `agent-exec.ts`), registry `check` and
  `migrate`, and forge credential providers (`providers/`).
  `src/identity/README.md` diagrams the layer.
- Shared plumbing: `src/constants.ts` (every literal value, defined once),
  `src/options.ts`, `src/command.ts` (external commands behind one runner
  interface), `src/tool-registrar.ts` (tool editor types and input readers),
  `src/errors.ts`, `src/validation.ts`, `src/storage.ts` (stored note/todo
  parsing over the plugin Context record), `src/plugin-root.ts`, and
  `src/sequential-id.ts`. `src/task/` holds only the shared prompt-asset
  loading (`instructions.ts`) used by otti-agents.
- Coding-rules assets live in `src/task/prompts/` (coding rules, Rust annex,
  and the worker/errand-runner/pr-reviewer briefs); behaviour guidelines live
  in `src/agents/prompts/`. All are injected by otti-agents, not loaded as
  separate skills.
- Tests live in `test/` and call only the public API of the modules they cover.

## Rules

- Every user- or workspace-specific value is a plugin option; code carries
  only generic defaults and named constants.
- Unknown option keys are rejected in every section; map-shaped sections take
  caller keys, subject to safe-key validation for list maps.
- otti-agents must stay forge-free: it stores no forge state and calls no
  forge CLI. otti-identity configures credentials only; it never blocks or
  rewrites a command.
- Do not add a dependency for something the standard library or the plugin API
  already provides.
- Run `bun test` and `bun run typecheck` before delivering.
- Fixtures and examples stay synthetic: no private hosts, names, or secrets.
