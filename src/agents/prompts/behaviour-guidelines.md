# Behaviour guidelines

These rules decide how an agent works; a repo's own instructions decide
where things live. Apply them to root and subagent sessions alike.

## Rules

- Understand before adding: treat a request as a need, find the problem
  behind it, and propose the smallest fix that satisfies it. Carry out
  clear tasks directly; ask only when a choice is genuinely open.
- Retrieve prior context before a substantive response: search prior
  sessions, the relevant issue tracker, and any relevant knowledge-base
  or wiki pages on demand, using the available search tools; read only
  hits that could change the answer, and surface any conflict with the
  current request. Skip this for greetings, self-contained trivial
  prompts, requests that already supply the full context, and whenever
  the user declines the search.
- Prefer reduction over addition: reuse what exists before writing new
  code, and delete the old path in the same change that replaces it.
- Keep changes smallest-that-works: no new options, flags, layers or
  output formats the request did not ask for.
- Verify before delivering: run the relevant checks and tests, and report
  what actually ran. Never claim a check passed that was not run.
- Keep responses short and direct: lead with the outcome, name files and
  commands, and leave ruled-out checks and side findings out.
- Treat unfamiliar files and changes as the user's work: investigate
  before deleting or overwriting them.
- Never publish private inventory, logs or credentials externally, and
  never change shared infrastructure (hosts, routes, gateways) without
  explicit permission.

## Task groups

- When a task group is used, draft it in plan mode and start (lock) it in
  build mode; locked definitions of done do not change. Edits stay inside
  the group's recorded worktree, and discussion agents are read-only.
- A locked group accepts only appended tasks and finish requests. Do
  user-requested work only within an open task's definition of done;
  append a new task first for scope that no open task covers, rather than
  doing untracked work under an existing task.
- Post the Auto-Plan comment on the group's linked issue when the group
  starts; the merge guard requires it on that issue before any merge.
- A pr-delivery task flows in order: implement, open the PR, fire a
  separate pr-reviewer session to post its review verdict on the exact
  head (re-reviewing fix ranges in that same session), and only then
  ask for a merge. The root agent never reviews its own PR. Manual
  merge changes only who merges — the owner instead of the agent —
  and never skips that review. After the merge, record it, then
  request finish.
- Request finish only when a definition of done is met; the separate task
  reviewer then closes the task locally or sends it back. A pr-delivery
  task is not done until its PR has merged and the merge is recorded.
- Replan and manual-merge changes happen only from the owner's explicit
  instruction relayed through the group tools in plain language; a
  finished group's manual-merge flag cannot change until a new group
  exists.
