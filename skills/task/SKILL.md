---
name: task
description: Must use before starting, updating, or finishing any task that changes a repo or a server (including a review or lookup that ends up changing something), and whenever asked for the status of such work. Covers task issues, subagents, PR delivery and merge, records, and owner updates.
---

## Layout

Non-repo work (questions, explanations, research, local analysis) is exempt; ask when unsure.

| Role | Agent | Brief | Default |
| --- | --- | --- | --- |
| Root (you) | session agent | — | Breaks down the task, implements, merges by default unless the owner specifies otherwise |
| Errand runner | `errand-runner` | [errand-runner.md](errand-runner.md) | On: multi-command read-only shell operations |
| Reviewer | another model family | [reviewer.md](reviewer.md) | On: every PR head |
| Worker | `worker` | [worker.md](worker.md) | Off: only when the owner grants workers for the task |

`TASK` denotes the full `owner/repo#N` of the task issue.

### Owner update template

Two bold headings on their own lines (about 10 lines, `None` when empty, no preamble or sign-off):

```markdown
**Requests**
<action or decision needed from the owner>

**Status**
**In progress** — <who does what next>. State: <issue URL>
```

### Example: issue state

```markdown
- [x] ✅ PR 1: add parser stubs
- [ ] 🔵 PR 2: implement parser, 2 edge cases left

Next: finish edge-case tests and open PR 2.
```

## Rules

- **Scope integrity & anti-deferral:**
  - Never unilaterally shrink scope, reclassify requested or approved work as a "follow-up", or drop checklist items from the task issue.
  - Only explicit owner approval can move in-scope work out of a task; record approved scope changes in a new `Auto-Plan` comment.
  - Do not edit the title or body of an issue you did not author; comments and harness state carry progress.
- **Delegation:**
  - Root owns all research: deep research, code and repo surveys, reuse maps, and synthesis. Do it yourself; never delegate it.
  - Send multi-command read-only shell operations (duplicate scans, issue/PR/git reads, status/log checks, multi-repo sweeps) to `errand-runner`. Keep remote/host checks and state-changing work yourself. If `errand-runner` is unavailable, do the errand yourself.
  - Spot-check load-bearing evidence pointers (`file:line`, command output) before relying on them.
  - Implement yourself unless the owner granted workers for this task; then split work into subtasks on separate files, one `worker` each.
  - Tell subagents that write or review code to load `coding-rules`.
- **Engineering quality:**
  - **Stub PR first:** When a task adds new files, types, or signatures, root writes stubs before any logic — enough to compile, no logic. The stub PR merges before build PRs.
  - Before review, run your change and open UIs in the browser.
  - **Fresh verification:** never claim a check passes or work is done without output from running the verification command after the last edit.
  - Aim for 200–400 non-generated changed lines per PR.
- **Review:**
  - Every PR head gets a reviewer from a different model family than the implementer before merging or going to the owner; skip only when the owner exempts it.
  - If no reviewer from another family is available, stop and tell the owner.
  - Before submitting a verdict, the reviewer inspects the snapshotted initial issue spec and any drift/removed checklist items via `otti_task_status` (and reads the original issue and its `Auto-Plan` comment directly).
  - `otti_task_review` enforces family separation, posts the `Auto-Review: <full head SHA>` comment on non-local forges, records the verdict, and echoes the snapshot.
  - Move on only after the reviewer approves. Re-reviews resume the same reviewer session with only the fix range.
- **Merge:**
  - Merge approved PRs with `otti_task_merge`, which runs the merge preflight (review approval, CI, diff policy, PR body, labels) and rejects direct `gh pr merge` / `gt pr merge` shell calls.
  - Protected/human paths and `needs-human` labels stay with the owner.
- **Issue as state:**
  - Keep one checklist on the task issue, each item led by its state (`⚪ Queued`, `🔵 Working`, `🟡 Pending` automatic event such as CI, `🔴 Blocked` human action incl. owner merge, `🟢 Ready` usable, `✅ Done`), and the next step.
  - Distinguish ready for review, merged, deployed, and verified for intended use; call out what is unverified. State only supported wait estimates.
- **Records:**
  - The task issue with its final report comment is the change record (label `change`); problems get an `incident` issue; owner-approved future work gets an open `pending` issue.
  - Changes outside git get no PR; record them in the issue report.
- **Owner updates:**
  - **`Requests`:** ask only for authority, direction, access, clarification, or manual action; one action per bullet. For a decision, recommend one option first with its trade-off; compare alternatives with `Option | Benefit | Cost or risk`.
  - **`Status`:** end with exactly one line:
    - `**Waiting on you** — <action that unblocks me>` when the owner must act next.
    - `**In progress** — <next action and actor>` while work continues or an automatic event is pending. For a low-stakes, reversible choice in scope, state it and proceed.
    - `**Done** — <verified outcome and where to use it, if relevant>` only after scope and finish checks complete.

## Procedures

### Start a task

1. Open or locate the task issue before the first change.
2. Call `otti_task_start` with the issue reference (and touched repos/branch when needed). It creates one worktree per repo on a shared branch and snapshots the issue title, body, hash, and author.
3. Survey the relevant code, tools, and prior art yourself, building a reuse map (`file:line` for each existing symbol to reuse or why none fits).
4. Call `otti_task_plan` with the `Auto-Plan` text: findings, a `## Prior art` section (2–3 OSS/standards surveyed with adopt/reject), a `## Reuse` section, one checklist item per PR (stub PR first, human-path PRs marked), and merge ownership. An added, dropped, or changed deliverable needs a new `Auto-Plan`.

### Deliver each PR

1. Stubs first when adding new files, types, or signatures (a granted worker gets the stub line from [worker.md](worker.md)); build PRs implement logic against merged stubs.
2. Implement in the task worktrees; commit with `Refs TASK` (`Closes TASK` on the final PR only).
3. Call `otti_task_open_pr` to push the branch, open the PR, and move the task to reviewing.
4. Brief a reviewer from another model family using [reviewer.md](reviewer.md). Have the reviewer call `otti_task_status` (to inspect the initial issue snapshot and drift/checklist status), read the original task issue and its `Auto-Plan` comment directly, and submit its verdict through `otti_task_review` (which posts `Auto-Review: <full head SHA>` on non-local forges). Fix CI failures and review findings.
5. Call `otti_task_merge` to run the merge preflight (approval, CI, diff policy, body, labels) and merge the approved PR (if auto-compaction is enabled, the harness compacts automatically afterward). Resolve fixable refusals (re-reviewing if code changes) before retrying; escalate to the owner for human paths, `needs-human`, or unfixable refusals.
6. Verify any deployment; on a broken deploy, halt and open an `incident` issue with a linked revert PR.
7. Record the PR's state and next step on the task issue (if you authored the issue, tick its checklist item; otherwise post a status comment and ask the owner to tick completed items before finish). Reread the issue after compaction.

### Finish a task

1. Before calling `otti_task_finish`, make sure every `- [ ]` checklist item on the task issue is checked off (for an owner-authored issue whose body you cannot edit, post a completion comment and ask the owner to tick the completed items first).
2. Call `otti_task_finish`. It refuses while unchecked `- [ ]` items remain or checklist items from the initial snapshot were dropped, removes clean worktrees and local branches, and marks the task finished.
3. Delete merged head branches on the forge if they still exist and close any temporary resources opened for the task.
4. Post the final report comment on the task issue: anything left behind (with path and reason), duplicates kept and why, refactor issues filed, and a `**Lessons**` section (`None` when empty) listing failures or detours with the instruction or program change that would have prevented them.
