import { describe, expect, test } from "bun:test"
import {
  FORGE_GITHUB,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../src/constants"
import {
  applyEdit,
  applyFinished,
  applyMerged,
  applyOpenedPullRequest,
  applyPlan,
  applyPullRequestHead,
  applyReview,
  createTaskState,
  getActivePullRequest,
  getApprovalBlocker,
  getNextStep,
  type ReviewState,
  type TaskState,
} from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_LATER,
  TEST_NOW,
  TEST_REPO_LABEL,
  TEST_SHA_A,
  TEST_SHA_B,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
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

const pullRequest = {
  key: `${TEST_REPO_LABEL}#7`,
  number: 7,
  url: "https://github.com/acme/widget/pull/7",
  forge: FORGE_GITHUB,
  repo: TEST_REPO_LABEL,
  worktreePath: TEST_WORKTREE_PATH,
  title: "Add widget",
  headSHA: TEST_SHA_A,
  state: "open" as const,
}

function createReview(overrides: Partial<ReviewState> = {}): ReviewState {
  return {
    sha: TEST_SHA_A,
    reviewer: "reviewer",
    family: "openai",
    verdict: VERDICT_APPROVE,
    ...overrides,
  }
}

function createReviewedState(): TaskState {
  const planned = applyPlan(createState(), "Plan", TEST_NOW)
  const reviewing = applyOpenedPullRequest(planned, pullRequest, TEST_LATER)
  return applyReview(reviewing, createReview(), TEST_LATER)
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
    const reviewing = applyOpenedPullRequest(
      applyPlan(createState(), "Plan", TEST_NOW),
      pullRequest,
      TEST_NOW,
    )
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
    const reviewing = applyOpenedPullRequest(
      applyPlan(createState(), "Plan", TEST_NOW),
      pullRequest,
      TEST_NOW,
    )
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
    const reviewing = applyOpenedPullRequest(
      applyPlan(createState(), "Plan", TEST_NOW),
      pullRequest,
      TEST_NOW,
    )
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
  })
})
