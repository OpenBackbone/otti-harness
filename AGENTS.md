# Agent instructions for otti-harness

Portable OpenCode V2 plugin: deterministic task workflow, runtime guards, and
bundled coding rules.

## Layout

- `src/index.ts` wires plugin setup; `src/options.ts` validates and defaults
  every option; shared literals live in `src/constants.ts`.
- `src/task/` is the task workflow: pure state transitions (`workflow.ts`),
  policy checks (`policy.ts`), forge adapters (`forge.ts`), git helpers
  (`git.ts`), storage (`store.ts`), the service that joins them (`service.ts`),
  and tool registration (`tools.ts`).
- `src/guards/` holds independent guards (background shell, compaction cap,
  and direct merge guard).
- Coding-rules and task prompt assets live in `src/task/prompts/` and are injected by the plugin.
- Tests live in `test/` and call only the public API of the modules they cover.

## Rules

- Every user- or workspace-specific value is a plugin option; code carries
  only generic defaults and named constants.
- Do not add a dependency for something the standard library or the plugin API
  already provides.
- Run `bun test` and `bun run typecheck` before delivering.
- Fixtures and examples stay synthetic: no private hosts, names, or secrets.
