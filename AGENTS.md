# Agent instructions for otti-harness

Portable OpenCode V2 package with one plugin: `otti-identity` (forge
credentials: PATH wrappers that resolve the checkout identity and inject
author/credentials, blocking nothing).

## Layout

- Entrypoint: `src/identity/index.ts` (`otti-identity`, export `./identity`).
  It parses only its own options (`src/options.ts`); unknown keys are rejected.
- `src/identity/` is the agent-identity layer: config loading, identity
  resolution, and selection (`config.ts`, `resolve.ts`, `selection.ts`),
  remote and git helpers (`remote.ts`, `git.ts`), wrapper runtime
  (`runtime.ts`), the `agent-identity` CLI and wrapper entry points (`cli.ts`,
  `command-line.ts`, `agent-exec.ts`), the bundled git identity skill
  (`skills.ts`), and forge credential providers (`providers/`).
  `src/identity/README.md` diagrams the layer.
- `bin/` holds the wrapper entry points (`agent-identity`, `git`, `gh`, `gt`)
  shipped with the package.
- Shared plumbing: `src/constants.ts` (every literal value, defined once),
  `src/options.ts`, `src/command.ts` (external commands behind one runner
  interface), `src/errors.ts`, `src/plugin-root.ts`, and
  `src/task/instructions.ts` (bundled prompt-asset loading used by
  otti-identity's skill registration).
- Tests live in `test/` and call only the public API of the modules they cover.

## Rules

- Every user- or workspace-specific value is a plugin option; code carries
  only generic defaults and named constants.
- Unknown option keys are rejected in every section.
- otti-identity configures credentials only; it never blocks or rewrites a
  command.
- Do not add a dependency for something the standard library or the plugin API
  already provides.
- Run `bun test` and `bun run typecheck` before delivering.
- Fixtures and examples stay synthetic: no private hosts, names, or secrets.
