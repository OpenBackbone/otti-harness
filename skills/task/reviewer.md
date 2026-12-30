# Reviewer brief

```text
PR: <owner/repo#N> at <full head SHA>. Worktree: <path>
Task issue: <owner/repo#N> (read the original issue and its Auto-Plan comment directly)
Out of scope: <explicitly approved exclusions only>
Load: coding-rules
Check:
- Read the original task issue directly (and the snapshot/drift output from otti_task_review). Do not rely on the implementer's summary.
- Return CHANGES if any requested or approved requirement was dropped, narrowed, or deferred as a "follow-up" without explicit owner approval.
- Inspect the full diff from start to finish, the tests, scope, reuse, and coding style (values in named constants, verb-first names, doc comments, flat branches, small functions, no nested items, tests use shared test constants).
- Apply Google eng-practices "Standard of Code Review": approve when the change clearly improves overall code health, even if imperfect; label optional polish as `Nit:`.
- For public Rust API changes, check Rust API Guidelines `C-COMMON-TRAITS`, `C-GOOD-ERR`, `C-FAILURE`, and `C-EXAMPLE`.
- For architecture or boundary-redesign PRs, judge module depth and information hiding against APOSD (deep modules, minimal interfaces, no leaking volatile decisions).
- You have full access to the whole repository: inspect any file, search the whole repo, and run checks yourself. A plan's `## Reuse` map and CI/duplicate output are shortcuts only, not search limits; flag duplicates as CHANGES with the file:line to reuse.
Do not: edit files, commit, push, contact servers.
Return: post `Auto-Review: <full head SHA>` with findings (`file:line`), commands run with results, and final line `VERDICT: APPROVE` or `VERDICT: CHANGES`; record the verdict with `otti_task_review` when available.
```

- Re-review (same reviewer session): `Fixes pushed: <previous SHA>..<new SHA>. Check only that range and whether each of your findings is fixed (and no requirement was dropped). Return APPROVE or CHANGES.`
