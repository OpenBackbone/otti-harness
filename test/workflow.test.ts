import { describe, expect, test } from "bun:test"
import {
  FORGE_GITHUB,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TODO_KIND_IMPL,
  TODO_KIND_STUB,
  TODO_SOURCE_ISSUE,
  TODO_SOURCE_PLAN,
  TODO_STATUS_BLOCKED,
  TODO_STATUS_DONE,
  TODO_STATUS_IN_PROGRESS,
  TODO_STATUS_PENDING,
  TODO_STATUS_REVIEWING,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../src/constants"
import {
  applyEdit,
  applyFinished,
  applyManualMode,
  applyMerged,
  applyNote,
  applyOpenedPullRequest,
  applyPlan,
  applyPullRequestHead,
  applyReplan,
  applyReview,
  applyTodoAdd,
  applyTodoUpdate,
  createTaskState,
  getActivePullRequest,
  getApprovalBlocker,
  getNextStep,
  getOpenTodos,
  hasBlockedTodos,
  hasPendingStubTodos,
  type ReviewState,
  type TaskState,
} from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_LATER,
  TEST_NOW,
  TEST_PULL_REQUEST,
  TEST_REPO_LABEL,
  TEST_SECOND_PR_KEY,
  TEST_SECOND_PR_NUMBER,
  TEST_SHA_A,
  TEST_SHA_B,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
  TEST_WORKTREE_PATH,
} from "./constants"

function createState(requirePlan = true): TaskState {
  return createTaskState({
    taskRef: TEST_TASK_REF,
    issueForge: FORGE_GITHUB,
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    worktrees: [
      {
        repo: TEST_REPO_LABEL,
        path: TEST_WORKTREE_PATH,
        sourceRepo: TEST_SOURCE_REPO,
        forge: FORGE_GITHUB,
      },
    ],
    requirePlan,
    implementerFamily: "deepseek",
    now: TEST_NOW,
  })
}

const pullRequest = TEST_PULL_REQUEST

function createReview(overrides: Partial<ReviewState> = {}): ReviewState {
  return {
    sha: TEST_SHA_A,
    reviewer: "reviewer",
    family: "openai",
    verdict: VERDICT_APPROVE,
    ...overrides,
  }
}

function createReviewingState(): TaskState {
  return applyOpenedPullRequest(
    applyPlan(createState(), "Plan", TEST_NOW),
    pullRequest,
    TEST_NOW,
  )
}
function createReviewedState(): TaskState {
  return applyReview(createReviewingState(), createReview(), TEST_LATER)
}

describe("task lifecycle transitions", () => {
  test("starts in started unless plans are disabled", () => {
    expect(createState(true).stage).toBe(STAGE_STARTED)
    expect(createState(false).stage).toBe(STAGE_PLANNED)
  })

  test("records a plan only from the started stage", () => {
    const planned = applyPlan(createState(), "Plan", TEST_LATER)
    expect(planned.stage).toBe(STAGE_PLANNED)
    expect(planned.plan).toBe("Plan")
    expect(planned.updatedAt).toBe(TEST_LATER)
    expect(() => applyPlan(planned, "Again", TEST_NOW)).toThrow(/cannot record a plan/)
    expect(() => applyPlan(createState(), "   ", TEST_NOW)).toThrow(/plan must not be empty/)
  })

  test("opens a pull request and moves to review", () => {
    const planned = applyPlan(createState(), "Plan", TEST_NOW)
    const reviewing = applyOpenedPullRequest(planned, pullRequest, TEST_LATER)
    expect(reviewing.stage).toBe(STAGE_REVIEWING)
    expect(reviewing.pullRequests).toEqual([pullRequest])
    expect(getActivePullRequest(reviewing)?.key).toBe(pullRequest.key)
    expect(() => applyOpenedPullRequest(planned, pullRequest, TEST_NOW)).not.toThrow()
    const plannedWithOpen = { ...planned, pullRequests: [pullRequest] }
    expect(() => applyOpenedPullRequest(plannedWithOpen, pullRequest, TEST_NOW)).toThrow(
      /already open/,
    )
    expect(() => applyOpenedPullRequest(reviewing, pullRequest, TEST_NOW)).toThrow(
      /expected planned/,
    )
    expect(() =>
      applyOpenedPullRequest(createState(), pullRequest, TEST_NOW),
    ).toThrow(/expected planned/)
  })

  test("a new pull request head voids the existing review", () => {
    const approved = createReviewedState()
    expect(approved.stage).toBe(STAGE_APPROVED)
    const same = applyPullRequestHead(approved, pullRequest.key, TEST_SHA_A, TEST_NOW)
    expect(same).toBe(approved)
    const changed = applyPullRequestHead(approved, pullRequest.key, TEST_SHA_B, TEST_LATER)
    expect(changed.stage).toBe(STAGE_REVIEWING)
    expect(getActivePullRequest(changed)?.headSHA).toBe(TEST_SHA_B)
    expect(getActivePullRequest(changed)?.review).toBeUndefined()
  })

  test("records reviewer verdicts bound to the current head", () => {
    const reviewing = createReviewingState()
    const approved = applyReview(reviewing, createReview(), TEST_LATER)
    expect(approved.stage).toBe(STAGE_APPROVED)
    expect(getActivePullRequest(approved)?.review?.verdict).toBe(VERDICT_APPROVE)
    const changes = applyReview(
      reviewing,
      createReview({ verdict: VERDICT_CHANGES, findings: "Fix tests" }),
      TEST_LATER,
    )
    expect(changes.stage).toBe(STAGE_REVIEWING)
    expect(() =>
      applyReview(reviewing, createReview({ sha: TEST_SHA_B }), TEST_NOW),
    ).toThrow(/review is for/)
    expect(() =>
      applyReview(applyPlan(createState(), "Plan", TEST_NOW), createReview(), TEST_NOW),
    ).toThrow(/expected reviewing or approved/)
  })

  test("merging closes the active pull request and returns to planned", () => {
    const approved = createReviewedState()
    const merged = applyMerged(approved, pullRequest.key, TEST_LATER)
    expect(merged.stage).toBe(STAGE_PLANNED)
    expect(merged.activePullRequestKey).toBeUndefined()
    expect(merged.pullRequests[0]?.state).toBe("merged")
    expect(() => applyMerged(merged, pullRequest.key, TEST_NOW)).toThrow(/no open pull request/)
  })

  test("editing an approved pull request voids approval", () => {
    const approved = createReviewedState()
    const edited = applyEdit(approved, TEST_LATER)
    expect(edited.stage).toBe(STAGE_REVIEWING)
    expect(getActivePullRequest(edited)?.review).toBeUndefined()
    const planned = applyPlan(createState(), "Plan", TEST_NOW)
    expect(applyEdit(planned, TEST_LATER)).toBe(planned)
  })

  test("finishes only a planned task with no open pull request", () => {
    const planned = applyPlan(createState(), "Plan", TEST_NOW)
    const finished = applyFinished(planned, TEST_LATER)
    expect(finished.stage).toBe(STAGE_FINISHED)
    expect(() => applyFinished(createReviewedState(), TEST_NOW)).toThrow(/expected planned/)
    const openPlanned = { ...planned, pullRequests: [pullRequest] }
    expect(() => applyFinished(openPlanned, TEST_NOW)).toThrow(/open pull request/)
  })
})

describe("merge approval preflight", () => {
  test("requires a plan and an open pull request", () => {
    expect(getApprovalBlocker(createState(), TEST_SHA_A)).toBe("no open pull request")
    const plannedWithOpen = {
      ...applyPlan(createState(), "Plan", TEST_NOW),
      pullRequests: [pullRequest],
      activePullRequestKey: pullRequest.key,
    }
    expect(getApprovalBlocker({ ...plannedWithOpen, stage: STAGE_STARTED }, TEST_SHA_A)).toBe(
      "task has no plan yet",
    )
    expect(getApprovalBlocker({ ...plannedWithOpen, stage: STAGE_FINISHED }, TEST_SHA_A)).toBe(
      "task is finished",
    )
  })

  test("requires an approval when review is required", () => {
    const reviewing = createReviewingState()
    expect(getApprovalBlocker(reviewing, TEST_SHA_A)).toContain("approved review is required")
    const approved = createReviewedState()
    expect(getApprovalBlocker(approved, TEST_SHA_A)).toBeUndefined()
    expect(getApprovalBlocker(approved, TEST_SHA_B)).toContain("no longer matches")
    expect(
      getApprovalBlocker(
        {
          ...approved,
          pullRequests: [{ ...approved.pullRequests[0]!, review: undefined }],
        },
        TEST_SHA_A,
      ),
    ).toBe("pull request has no review")
    expect(
      getApprovalBlocker(
        {
          ...approved,
          pullRequests: [
            { ...approved.pullRequests[0]!, review: createReview({ verdict: VERDICT_CHANGES }) },
          ],
        },
        TEST_SHA_A,
      ),
    ).toBe("latest review is not an approval")
    expect(
      getApprovalBlocker(
        {
          ...approved,
          pullRequests: [
            { ...approved.pullRequests[0]!, review: createReview({ sha: TEST_SHA_B }) },
          ],
        },
        TEST_SHA_A,
      ),
    ).toContain("approval is for")
  })

  test("skips approval when review is disabled but still requires matching heads", () => {
    const reviewing = createReviewingState()
    expect(getApprovalBlocker(reviewing, TEST_SHA_A, false)).toBeUndefined()
    expect(getApprovalBlocker(reviewing, TEST_SHA_B, false)).toContain("no longer matches")
  })
})

describe("next step", () => {
  test("names the next tool for each stage", () => {
    expect(getNextStep(createState())).toContain(fullToolName(TOOL_NAMES.taskPlan))
    const planned = applyPlan(createState(), "Plan", TEST_NOW)
    expect(getNextStep(planned)).toContain(fullToolName(TOOL_NAMES.taskOpenPr))
    const mergedPlanned = applyMerged(createReviewedState(), pullRequest.key, TEST_LATER)
    expect(getNextStep(mergedPlanned)).toContain(fullToolName(TOOL_NAMES.taskFinish))
    const reviewing = applyOpenedPullRequest(planned, pullRequest, TEST_LATER)
    expect(getNextStep(reviewing)).toContain(fullToolName(TOOL_NAMES.taskReview))
    const approved = createReviewedState()
    expect(getNextStep(approved)).toContain(fullToolName(TOOL_NAMES.taskMerge))
    expect(getNextStep(applyFinished(planned, TEST_LATER))).toContain(
      fullToolName(TOOL_NAMES.taskStart),
    )
    expect(getNextStep(applyManualMode(approved, true, TEST_LATER))).toContain("/manual")
  })
})

describe("todos, stub gate, notes, replan, and manual mode", () => {
  test("adds and updates todos while requiring evidence for done and reason for blocked", () => {
    const planned = applyPlan(createState(), "Plan", TEST_NOW)
    const withTodo = applyTodoAdd(
      planned,
      { title: "Add tests", source: TODO_SOURCE_ISSUE },
      TEST_NOW,
    )
    expect(withTodo.todos).toEqual([
      { id: "T1", title: "Add tests", status: TODO_STATUS_PENDING, source: TODO_SOURCE_ISSUE, kind: TODO_KIND_IMPL },
    ])
    expect(getOpenTodos(withTodo)).toHaveLength(1)
    expect(() => applyTodoAdd(planned, { title: "   " }, TEST_NOW)).toThrow(/must not be empty/)
    expect(() =>
      applyTodoUpdate(withTodo, { id: "T1", status: TODO_STATUS_DONE }, TEST_LATER),
    ).toThrow(/verification evidence/)
    expect(() =>
      applyTodoUpdate(withTodo, { id: "T1", status: TODO_STATUS_BLOCKED }, TEST_LATER),
    ).toThrow(/blockedBy/)
    const blocked = applyTodoUpdate(
      withTodo,
      { id: "T1", status: TODO_STATUS_BLOCKED, blockedBy: "Waiting on owner" },
      TEST_LATER,
    )
    expect(hasBlockedTodos(blocked)).toBe(true)
    expect(() => applyFinished(blocked, TEST_LATER)).toThrow(/open todos: T1/)
    const done = applyTodoUpdate(
      blocked,
      { id: "T1", status: TODO_STATUS_DONE, evidence: "bun test passed" },
      TEST_LATER,
    )
    expect(hasBlockedTodos(done)).toBe(false)
    expect(getOpenTodos(done)).toEqual([])
    expect(applyFinished(done, TEST_LATER).stage).toBe(STAGE_FINISHED)
  })

  test("gates implementation todos and pull requests until stub todos merge", () => {
    let state = applyPlan(createState(), "Plan", TEST_NOW)
    state = applyTodoAdd(state, { title: "PR 1 stubs", source: TODO_SOURCE_PLAN, kind: TODO_KIND_STUB }, TEST_NOW)
    state = applyTodoAdd(state, { title: "PR 2 impl", source: TODO_SOURCE_PLAN, kind: TODO_KIND_IMPL }, TEST_NOW)
    expect(hasPendingStubTodos(state)).toBe(true)
    expect(getNextStep(state)).toContain("stub pull request")

    expect(() =>
      applyTodoAdd(
        state,
        { title: "Sneaky impl", source: TODO_SOURCE_PLAN, kind: TODO_KIND_IMPL, status: TODO_STATUS_IN_PROGRESS },
        TEST_LATER,
      ),
    ).toThrow(/stub todos remain unmerged: T1/)
    const implActive = applyTodoAdd(
      applyPlan(createState(), "Plan", TEST_NOW),
      { title: "Active impl", source: TODO_SOURCE_PLAN, kind: TODO_KIND_IMPL, status: TODO_STATUS_IN_PROGRESS },
      TEST_NOW,
    )
    expect(() =>
      applyTodoAdd(implActive, { title: "Late stub", source: TODO_SOURCE_PLAN, kind: TODO_KIND_STUB }, TEST_LATER),
    ).toThrow(/stub todos remain unmerged: T2/)
    expect(() =>
      applyReplan(
        applyPlan(createState(), "Plan", TEST_NOW),
        "Replan A",
        [],
        [
          { title: "Stub first", kind: TODO_KIND_STUB },
          { title: "Impl second", kind: TODO_KIND_IMPL, status: TODO_STATUS_IN_PROGRESS },
        ],
        TEST_LATER,
      ),
    ).toThrow(/stub todos remain unmerged: T1/)
    expect(() =>
      applyReplan(
        applyPlan(createState(), "Plan", TEST_NOW),
        "Replan B",
        [],
        [
          { title: "Impl first", kind: TODO_KIND_IMPL, status: TODO_STATUS_IN_PROGRESS },
          { title: "Stub second", kind: TODO_KIND_STUB },
        ],
        TEST_LATER,
      ),
    ).toThrow(/stub todos remain unmerged: T2/)

    expect(() =>
      applyTodoUpdate(state, { id: TEST_TODO_ID_2, status: TODO_STATUS_IN_PROGRESS }, TEST_LATER),
    ).toThrow(/stub todos remain unmerged: T1/)
    expect(() =>
      applyTodoUpdate(state, { id: TEST_TODO_ID_1, status: TODO_STATUS_DONE, evidence: "manual" }, TEST_LATER),
    ).toThrow(/merging its pull request/)
    expect(() => applyOpenedPullRequest(state, pullRequest, TEST_LATER)).toThrow(/stub PR must merge first/)
    expect(() =>
      applyOpenedPullRequest(state, { ...pullRequest, todoIds: [TEST_TODO_ID_1, TEST_TODO_ID_2] }, TEST_LATER),
    ).toThrow(/implementation pull request while stub todos remain unmerged/)

    const stubReviewing = applyOpenedPullRequest(state, { ...pullRequest, todoIds: [TEST_TODO_ID_1] }, TEST_LATER)
    expect(stubReviewing.todos?.[0]?.status).toBe(TODO_STATUS_REVIEWING)
    expect(stubReviewing.todos?.[0]?.prKey).toBe(pullRequest.key)

    const stubApproved = applyReview(stubReviewing, createReview(), TEST_LATER)
    const stubMerged = applyMerged(stubApproved, pullRequest.key, TEST_LATER)
    expect(hasPendingStubTodos(stubMerged)).toBe(false)
    expect(stubMerged.todos?.[0]?.status).toBe(TODO_STATUS_DONE)
    expect(stubMerged.todos?.[0]?.evidence).toContain(pullRequest.url)

    const implStarted = applyTodoUpdate(
      stubMerged,
      { id: TEST_TODO_ID_2, status: TODO_STATUS_IN_PROGRESS },
      TEST_LATER,
    )
    expect(implStarted.todos?.[1]?.status).toBe(TODO_STATUS_IN_PROGRESS)
    expect(() =>
      applyOpenedPullRequest(
        implStarted,
        { ...pullRequest, key: TEST_SECOND_PR_KEY, number: TEST_SECOND_PR_NUMBER, todoIds: [TEST_TODO_ID_1] },
        TEST_LATER,
      ),
    ).toThrow(/already done/)
    const implReviewing = applyOpenedPullRequest(
      implStarted,
      { ...pullRequest, key: TEST_SECOND_PR_KEY, number: TEST_SECOND_PR_NUMBER, todoIds: [TEST_TODO_ID_2] },
      TEST_LATER,
    )
    expect(implReviewing.todos?.[1]?.status).toBe(TODO_STATUS_REVIEWING)
  })

  test("appends durable notes, toggles manual mode, and replans without dropping todos", () => {
    const started = createTaskState({
      taskRef: TEST_TASK_REF,
      issueForge: FORGE_GITHUB,
      issueCwd: TEST_SOURCE_REPO,
      branch: TEST_BRANCH,
      worktrees: [],
      requirePlan: true,
      todos: [{ id: "T1", title: "Ship feature", status: TODO_STATUS_PENDING, source: TODO_SOURCE_ISSUE }],
      now: TEST_NOW,
    })
    const noted = applyNote(started, "  Found entry point in src/index.ts  ", TEST_NOW)
    expect(noted.notes).toEqual([{ at: TEST_NOW, text: "Found entry point in src/index.ts" }])
    expect(() => applyNote(started, "   ", TEST_NOW)).toThrow(/must not be empty/)

    const manual = applyManualMode(noted, true, TEST_NOW)
    expect(manual.manualMode).toBe(true)

    expect(() => applyReplan(manual, "Plan", [], [], TEST_LATER)).toThrow(/at least one worktree/)
    const replanned = applyReplan(
      manual,
      "Updated plan",
      [{ repo: TEST_REPO_LABEL, path: TEST_WORKTREE_PATH, sourceRepo: TEST_SOURCE_REPO, forge: FORGE_GITHUB }],
      [{ title: "Ship feature", kind: TODO_KIND_STUB }, { title: "Add unit tests" }],
      TEST_LATER,
    )
    expect(replanned.stage).toBe(STAGE_PLANNED)
    expect(replanned.worktrees).toHaveLength(1)
    expect(replanned.todos?.map((todo) => `${todo.id}:${todo.title}:${todo.kind}`)).toEqual([
      `T1:Ship feature:${TODO_KIND_STUB}`,
      `T2:Add unit tests:${TODO_KIND_IMPL}`,
    ])
  })
})
