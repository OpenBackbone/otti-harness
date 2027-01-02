# Agent instructions for otti-harness

Portable OpenCode V2 package with two plugins:

- `otti-identity` (export `./identity`): explicit forge identity selection
  through tools, and a shell hook that injects the selected identity's
  author/credentials, blocking nothing.
- `otti-reviewer` (export `./reviewer`): read-only reviewer subagent with a
  baked-in review procedure and deny-edit permissions, user-configured
  `codingRules` file paths, and the `requestReview` tool returning findings to
  the root agent.

## Layout

- Entrypoints: `src/identity/index.ts` (`otti-identity`, export `./identity`)
  and `src/reviewer/index.ts` (`otti-reviewer`, export `./reviewer`). Each
  parses only its own options (`src/options.ts`); unknown keys are rejected.
- `src/identity/` is the agent-identity layer: config validation and options,
  resolution and selection (`resolve.ts`, `selection.ts`, `remote.ts`,
  `git.ts`), agent tools (`tools.ts`), the shell hook (`runtime.ts`), the
  bundled git identity skill (`skills.ts`), and forge credential providers
  (`providers/`). `src/identity/README.md` diagrams the layer.
- `src/reviewer/` is the reviewer layer: baked-in review procedure
  (`prompts/reviewer.md`), instruction loading (`instructions.ts`), agent
  registration (`register.ts`), and the `requestReview` tool (`tool.ts`).
- Shared plumbing: `src/constants.ts` (every literal value, defined once),
  `src/options.ts`, `src/errors.ts`, `src/plugin-root.ts`, and
  `src/task/instructions.ts` (bundled prompt-asset loading).
- Tests live in `test/` and call only the public API of the modules they cover.

## Rules

- Every user- or workspace-specific value is a plugin option; code carries
  only generic defaults and named constants.
- Unknown option keys are rejected in every section.
- Identity selection is explicit: no automatic selection, CLI, wrapper scripts
  or PATH hooks.
- otti-identity configures credentials only; it never rewrites a successful
  command, and a broken selection or failed injection replaces the command with
  a fail-closed error result instead of interrupting the session.
- Do not add a dependency for something the standard library or the plugin API
  already provides.
- Run `bun test` and `bun run typecheck` before delivering.
- Fixtures and examples stay synthetic: no private hosts, names, or secrets.
