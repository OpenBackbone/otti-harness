# Agent instructions for otti-harness

Portable OpenCode V2 plugin: deterministic task workflow, runtime guards,
identity layer, and bundled coding rules.

## Layout

- `src/index.ts` wires plugin setup (guards, identity, task workflow, hooks);
  `src/options.ts` validates and defaults every option; shared literals live
  in `src/constants.ts`. `src/command.ts` runs external commands behind one
  runner interface; `src/errors.ts` and `src/validation.ts` hold the shared
  error type and the plain-record guard.
- `src/task/` is the task workflow: pure state transitions (`workflow.ts`),
  policy checks (`policy.ts`), merge-preflight checks (`preflight.ts`, also
  used by the identity merge guard), forge adapters (`forge.ts`), git helpers
  (`git.ts`), storage (`store.ts`), the versioned state-comment codec
  (`state-comment.ts`), session instructions and prompt-asset loading
  (`instructions.ts`), the service that joins them (`service.ts`), and tool
  registration (`tools.ts`).
- `src/guards/` holds independent guards: background shell, compaction cap,
  direct-merge text match, and `loop-guard/` (request review, fingerprinting,
  and verdict-log persistence).
- `src/identity/` is the agent-identity layer: registry config, identity
  resolution, and selection (`config.ts`, `resolve.ts`, `selection.ts`),
  workspace, remote, and git helpers (`workspace.ts`, `remote.ts`, `git.ts`),
  wrapper runtime and workspace sync (`runtime.ts`, `sync.ts`), the
  `agent-identity` CLI and wrapper entry points (`cli.ts`, `command-line.ts`,
  `agent-exec.ts`), wrapper command planning (`policy.ts`), push, PR, issue,
  and merge guards (`push-guard.ts`, `pr-guard.ts`, `issue-guard.ts`,
  `merge-guard.ts`, `merge-api.ts`), registry
  `check` and `migrate`, and forge credential providers (`providers/`).
  `src/identity/README.md` diagrams the layer.
- Coding-rules and task prompt assets live in `src/task/prompts/` and are
  injected by the plugin.
- Tests live in `test/` and call only the public API of the modules they cover.

## Rules

- Every user- or workspace-specific value is a plugin option; code carries
  only generic defaults and named constants.
- Unknown option keys are rejected in every section; map-shaped sections
  take caller keys, subject to safe-key validation for list maps.
- Do not add a dependency for something the standard library or the plugin API
  already provides.
- Run `bun test` and `bun run typecheck` before delivering.
- Fixtures and examples stay synthetic: no private hosts, names, or secrets.
