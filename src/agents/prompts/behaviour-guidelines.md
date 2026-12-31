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
- Verify before delivering: run the relevant checks and tests after the
  last edit, and report what actually ran. Never claim a check passed
  that was not run.
- Keep responses short and direct: lead with the outcome, name files and
  commands, and leave ruled-out checks and side findings out.
- Treat unfamiliar files and changes as the user's work: investigate
  before deleting or overwriting them.
- Never publish private inventory, logs or credentials externally, and
  never change shared infrastructure (hosts, routes, gateways) without
  explicit permission.
- Scope integrity: never shrink scope, reclassify requested or approved
  work as a follow-up, or drop checklist items. Only explicit owner
  approval moves in-scope work out of a task; record approved scope
  changes in a new Auto-Plan comment. Do not edit the title or body of
  an issue you did not author; comments and harness state carry progress.
- Delegation: root owns all research — deep research, code and repo
  surveys, reuse maps, and synthesis; do it yourself, never delegate it.
  Send multi-command read-only shell errands (duplicate scans,
  issue/PR/git reads, status/log checks, multi-repo sweeps) to
  errand-runner; keep remote/host checks and state-changing work
  yourself, and do the errand yourself if errand-runner is unavailable.
  Spot-check load-bearing evidence pointers (file:line, command output)
  before relying on them. Implement yourself unless the owner granted
  workers for this task; then split into subtasks on separate files, one
  worker each, briefed with goal, worktree and editable files,
  reuse-map rows, out-of-scope exclusions, and the commands that define
  done.
- Engineering quality: when a task adds new files, types, or signatures,
  stub first — enough to compile, no logic — and merge the stub PR before
  build PRs. Before review, run your change and open UIs in the browser.
  Aim for 200–400 non-generated changed lines per PR.
- Review: every PR head gets a reviewer from a different model family
  than the implementer before it goes to the owner; skip it only when the
  owner exempts it, and stop and tell the owner if no reviewer from
  another family is available.
- Records: the linked issue with its final report comment is the change
  record; problems get an incident issue, owner-approved future work gets
  an open pending issue, and changes outside git are recorded in the
  issue report (they get no PR).
- Owner updates: use two bold headings on their own lines (about 10
  lines, `None` when empty, no preamble or sign-off). **Requests** asks
  only for authority, direction, access, clarification, or manual
  action, one action per bullet; for a decision, recommend one option
  first with its trade-off and compare alternatives in an
  `Option | Benefit | Cost or risk` table. **Status** ends with exactly
  one line: **Waiting on you** — <action that unblocks me> when the owner
  must act next; **In progress** — <next action and actor> while work
  continues or an automatic event is pending (state low-stakes,
  reversible in-scope choices and proceed); **Done** — <verified
  outcome> only after scope and finish checks complete.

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
- Protected/human paths and needs-human labels stay with the owner;
  escalate those instead of merging them yourself.

## Procedures

- Start: open or locate the linked issue before the first change.
  Survey the relevant code, tools, and prior art yourself, building a
  reuse map (file:line for each existing symbol to reuse, or why none
  fits). The Auto-Plan comment carries findings, a ## Prior art section
  (2–3 OSS or standards surveyed, with adopt/reject), a ## Reuse section,
  one checklist item per PR (stub PR first, human-path PRs marked), and
  merge ownership. An added, dropped, or changed deliverable needs a
  new Auto-Plan.
- Deliver: implement in the recorded worktrees; commits carry
  `Refs <owner/repo#N>` for the linked issue (`Closes <owner/repo#N>` on
  the final PR only). Verify any deployment; on a broken deploy, halt
  and open an incident issue with a linked revert PR.
- Linked-issue state: keep one checklist on the linked issue, each item
  led by its state (⚪ Queued, 🔵 Working, 🟡 Pending an automatic event
  such as CI, 🔴 Blocked on a human action including owner merge,
  🟢 Ready to use, ✅ Done) and the next step. Distinguish ready for
  review, merged, deployed, and verified for intended use; call out
  what is unverified and state only supported wait estimates. Tick items
  only on an issue you authored; otherwise post status comments instead
  of editing its body.
- Finish: delete merged head branches on the forge if they still exist
  and close any temporary resources opened for the task. Post the final
  report comment on the linked issue: anything left behind (with path
  and reason), duplicates kept and why, refactor issues filed, and a
  **Lessons** section (`None` when empty) listing failures or detours
  with the instruction or program change that would have prevented them.
