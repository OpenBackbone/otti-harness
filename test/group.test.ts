import { describe, expect, test } from "bun:test"
import {
  DELIVERY_MERGED,
  DELIVERY_READY_FOR_REVIEW,
  GROUP_REPLAN_DECISION_CLOSE_GROUP,
  GROUP_REPLAN_DECISION_DENY,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_KIND_OPERATION,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
} from "../src/constants"
import {
  addGroupTask,
  applyGroupTaskReview,
  assertGroupInvariants,
  createTaskGroup,
  decideGroupReplan,
  markGroupTaskPrMerged,
  requestGroupReplan,
  requestGroupTaskFinish,
  setGroupManualMerge,
  startTaskGroup,
  type GroupTask,
  type TaskGroup,
} from "../src/agents/group"
import {
  TEST_DEFINITION_OF_DONE,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TASK_ID_3,
  TEST_GROUP_TASK_TITLE_B,
  TEST_GROUP_TITLE,
  TEST_LATER,
  TEST_NOW,
  TEST_PR_REFERENCE,
  TEST_REPLAN_REASON,
  TEST_REVIEWER_AGENT,
  TEST_STOP_REASON,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
  TEST_UNKNOWN_GROUP_TASK_ID,
} from "./constants"
import { buildDraftGroup, buildLockedGroup, buildLockedPrDeliveryGroup, buildReviewerReview } from "./helpers"

/** Builds a locked group whose first task awaits reviewer verification. */
function createVerifyingGroup(): TaskGroup {
  return requestGroupTaskFinish(buildLockedGroup(), TEST_TODO_ID_1, TEST_LATER)
}

describe("task group state machine", () => {
  test("drafts a group with sequential pending task IDs and fixed definitions of done", () => {
    const group = buildDraftGroup()
    expect(group.state).toBe(GROUP_STATE_DRAFT)
    expect(group.tasks).toEqual([
      {
        id: TEST_TODO_ID_1,
        title: TEST_GROUP_TASK_TITLE,
        definitionOfDone: TEST_DEFINITION_OF_DONE,
        state: GROUP_TASK_STATE_PENDING,
        kind: GROUP_TASK_KIND_OPERATION,
        prMerged: false,
      },
      {
        id: TEST_TODO_ID_2,
        title: TEST_GROUP_TASK_TITLE_B,
        definitionOfDone: TEST_DEFINITION_OF_DONE,
        state: GROUP_TASK_STATE_PENDING,
        kind: GROUP_TASK_KIND_OPERATION,
        prMerged: false,
      },
    ])
    expect(group.manualMerge).toBe(false)
    expect(group.closedViaOwnerReplan).toBe(false)
    expect(group.createdAt).toBe(TEST_NOW)
    expect(group.updatedAt).toBe(TEST_NOW)
  })

  test("rejects empty titles, an empty task list, and a task without a definition of done", () => {
    expect(() => createTaskGroup({ title: " ", tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] }, TEST_NOW)).toThrow(
      "task group title must not be empty",
    )
    expect(() => createTaskGroup({ title: TEST_GROUP_TITLE, tasks: [] }, TEST_NOW)).toThrow(
      "task group must contain at least one task",
    )
    expect(() =>
      createTaskGroup({ title: TEST_GROUP_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: " " }] }, TEST_NOW),
    ).toThrow("must define its definition of done")
    expect(() =>
      createTaskGroup({ title: TEST_GROUP_TITLE, tasks: [{ title: " ", definitionOfDone: TEST_DEFINITION_OF_DONE }] }, TEST_NOW),
    ).toThrow("group task title must not be empty")
  })

  test("locks a draft exactly once", () => {
    const draft = buildDraftGroup()
    const locked = startTaskGroup(draft, TEST_LATER)
    expect(locked.state).toBe(GROUP_STATE_LOCKED)
    expect(locked.updatedAt).toBe(TEST_LATER)
    expect(draft.state).toBe(GROUP_STATE_DRAFT)
    expect(() => startTaskGroup(locked, TEST_LATER)).toThrow(`cannot start a task group in state ${GROUP_STATE_LOCKED}`)
  })

  test("appends a pending task with its own definition of done to draft and locked groups", () => {
    const appended = addGroupTask(
      buildLockedGroup(),
      { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE },
      TEST_LATER,
    )
    expect(appended.tasks).toHaveLength(3)
    expect(appended.tasks[2]).toEqual({
      id: TEST_GROUP_TASK_ID_3,
      title: TEST_GROUP_TASK_TITLE,
      definitionOfDone: TEST_DEFINITION_OF_DONE,
      state: GROUP_TASK_STATE_PENDING,
      kind: GROUP_TASK_KIND_OPERATION,
      prMerged: false,
    })
    expect(() =>
      addGroupTask(appended, { title: TEST_GROUP_TASK_TITLE, definitionOfDone: " " }, TEST_LATER),
    ).toThrow("must define its definition of done")
  })

  test("rejects appends to a finished group", () => {
    const verifying = createVerifyingGroup()
    const oneClosed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    const verifyingSecond = requestGroupTaskFinish(oneClosed, TEST_TODO_ID_2, TEST_LATER)
    const finished = applyGroupTaskReview(verifyingSecond, TEST_TODO_ID_2, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(finished.state).toBe(GROUP_STATE_FINISHED)
    expect(() =>
      addGroupTask(finished, { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, TEST_LATER),
    ).toThrow("cannot add a task to a finished task group")
  })

  test("moves a pending task to verifying only from a locked group", () => {
    expect(() => requestGroupTaskFinish(buildDraftGroup(), TEST_TODO_ID_1, TEST_LATER)).toThrow(
      `cannot request task finish in group state ${GROUP_STATE_DRAFT}`,
    )
    const verifying = createVerifyingGroup()
    expect(verifying.tasks[0]?.state).toBe(GROUP_TASK_STATE_VERIFYING)
    expect(() => requestGroupTaskFinish(verifying, TEST_TODO_ID_1, TEST_LATER)).toThrow(
      `group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_VERIFYING}`,
    )
    expect(() => requestGroupTaskFinish(verifying, TEST_UNKNOWN_GROUP_TASK_ID, TEST_LATER)).toThrow(
      `unknown group task ID: ${TEST_UNKNOWN_GROUP_TASK_ID}`,
    )
  })

  test("closes a verifying task only for an independent reviewer and finishes the group when all tasks close", () => {
    const verifying = createVerifyingGroup()
    expect(() => applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_B, TEST_LATER)).toThrow(
      `reviewer family '${TEST_FAMILY_B}' matches implementer family '${TEST_FAMILY_B}'`,
    )
    expect(() => applyGroupTaskReview(buildLockedGroup(), TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)).toThrow(
      `group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_PENDING}`,
    )
    const oneClosed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(oneClosed.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
    expect(oneClosed.state).toBe(GROUP_STATE_LOCKED)
    const verifyingSecond = requestGroupTaskFinish(oneClosed, TEST_TODO_ID_2, TEST_LATER)
    const finished = applyGroupTaskReview(verifyingSecond, TEST_TODO_ID_2, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(finished.state).toBe(GROUP_STATE_FINISHED)
    expect(finished.tasks.every((task) => task.state === GROUP_TASK_STATE_CLOSED)).toBe(true)
  })

  test("rejects finish by an incomplete or same-family reviewer", () => {
    const verifying = createVerifyingGroup()
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, { agentID: " ", family: TEST_FAMILY_B, role: SUBAGENT_ROLE_REVIEWER, verdict: VERDICT_APPROVE }, TEST_FAMILY_A, TEST_LATER),
    ).toThrow("reviewer identity is incomplete")
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_CHANGES, TEST_FAMILY_A), TEST_FAMILY_A, TEST_LATER),
    ).toThrow(`reviewer family '${TEST_FAMILY_A}' matches implementer family '${TEST_FAMILY_A}'`)
  })

  test("rejects an unknown verdict", () => {
    const verifying = createVerifyingGroup()
    expect(() =>
      applyGroupTaskReview(
        verifying,
        TEST_TODO_ID_1,
        { agentID: TEST_REVIEWER_AGENT, family: TEST_FAMILY_B, role: SUBAGENT_ROLE_REVIEWER, verdict: "maybe" as never },
        TEST_FAMILY_A,
        TEST_LATER,
      ),
    ).toThrow("unknown group task verdict: maybe")
  })

  test("sends a verifying task back to pending when the reviewer rejects its finish", () => {
    const verifying = createVerifyingGroup()
    const rejected = applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_CHANGES), TEST_FAMILY_A, TEST_LATER)
    expect(rejected.tasks[0]?.state).toBe(GROUP_TASK_STATE_PENDING)
    expect(rejected.state).toBe(GROUP_STATE_LOCKED)
    expect(() => applyGroupTaskReview(rejected, TEST_TODO_ID_1, buildReviewerReview(VERDICT_CHANGES), TEST_FAMILY_A, TEST_LATER)).toThrow(
      `group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_PENDING}`,
    )
  })

  test("denies adjudication by a non-reviewer role and by unknown families", () => {
    const verifying = createVerifyingGroup()
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE, TEST_FAMILY_B, SUBAGENT_ROLE_WORKER), TEST_FAMILY_A, TEST_LATER),
    ).toThrow(`with role '${SUBAGENT_ROLE_WORKER}' cannot adjudicate group tasks`)
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), " ", TEST_LATER),
    ).toThrow("cannot verify reviewer independence: implementer family is 'unknown'")
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE, " "), TEST_FAMILY_A, TEST_LATER),
    ).toThrow("cannot verify reviewer independence")
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE, TEST_FAMILY_B.toUpperCase()), TEST_FAMILY_A, TEST_LATER),
    ).not.toThrow()
  })

  test("snapshots share no mutable tasks with prior groups", () => {
    const draft = buildDraftGroup()
    const locked = startTaskGroup(draft, TEST_LATER)
    const mutableDraftTask = draft.tasks[0] as { definitionOfDone: string }
    mutableDraftTask.definitionOfDone = "mutated definition"
    expect(locked.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)

    const appended = addGroupTask(
      locked,
      { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE },
      TEST_LATER,
    )
    const mutableAppended = appended as unknown as { tasks: GroupTask[] }
    mutableAppended.tasks.push({ ...mutableAppended.tasks[0]!, id: TEST_UNKNOWN_GROUP_TASK_ID })
    expect(locked.tasks).toHaveLength(2)
    expect(appended.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)
  })

  test("closing a task does not alias the verifying snapshot", () => {
    const verifying = createVerifyingGroup()
    const closed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    const mutableClosedTask = closed.tasks[0] as { definitionOfDone: string }
    mutableClosedTask.definitionOfDone = "mutated definition"
    expect(verifying.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)
    expect(verifying.tasks[0]?.state).toBe(GROUP_TASK_STATE_VERIFYING)
  })
})

/** Builds a locked group whose only task delivers through a pull request. */
function buildLockedPrGroup(prRef?: string): TaskGroup {
  return buildLockedPrDeliveryGroup(prRef)
}

describe("task delivery kinds", () => {
  test("defaults tasks to operation delivery and rejects PR references and unknown kinds there", () => {
    expect(buildDraftGroup().tasks[0]?.kind).toBe(GROUP_TASK_KIND_OPERATION)
    expect(() =>
      createTaskGroup(
        {
          title: TEST_GROUP_TITLE,
          tasks: [
            {
              title: TEST_GROUP_TASK_TITLE,
              definitionOfDone: TEST_DEFINITION_OF_DONE,
              kind: GROUP_TASK_KIND_OPERATION,
              prRef: TEST_PR_REFERENCE,
            },
          ],
        },
        TEST_NOW,
      ),
    ).toThrow("cannot carry a PR reference")
    expect(() =>
      createTaskGroup(
        {
          title: TEST_GROUP_TITLE,
          tasks: [
            {
              title: TEST_GROUP_TASK_TITLE,
              definitionOfDone: TEST_DEFINITION_OF_DONE,
              kind: "magic" as never,
            },
          ],
        },
        TEST_NOW,
      ),
    ).toThrow("has unknown kind 'magic'")
  })

  test("refuses finish requests and approvals for a pr-delivery task until its PR merged", () => {
    const locked = buildLockedPrGroup(TEST_PR_REFERENCE)
    expect(locked.tasks[0]?.prMerged).toBe(false)
    expect(() => requestGroupTaskFinish(locked, TEST_TODO_ID_1, TEST_LATER)).toThrow(
      `delivers PR ${TEST_PR_REFERENCE} which has not merged`,
    )
    const merged = markGroupTaskPrMerged(locked, TEST_TODO_ID_1, {}, TEST_LATER)
    expect(merged.tasks[0]?.prMerged).toBe(true)
    expect(merged.tasks[0]?.delivery).toBe(DELIVERY_MERGED)
    expect(merged.tasks[0]?.prRef).toBe(TEST_PR_REFERENCE)
    const verifying = requestGroupTaskFinish(merged, TEST_TODO_ID_1, TEST_LATER)
    const unmergedVerifying: TaskGroup = {
      ...verifying,
      tasks: verifying.tasks.map((task) => ({ ...task, prMerged: false })),
    }
    expect(() =>
      applyGroupTaskReview(unmergedVerifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER),
    ).toThrow("has not merged")
    const closed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(closed.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
    expect(closed.state).toBe(GROUP_STATE_FINISHED)
  })

  test("records the merged PR reference once and refuses changes or operation tasks", () => {
    const locked = buildLockedPrGroup()
    const merged = markGroupTaskPrMerged(locked, TEST_TODO_ID_1, { prRef: TEST_PR_REFERENCE }, TEST_LATER)
    expect(merged.tasks[0]?.prRef).toBe(TEST_PR_REFERENCE)
    expect(markGroupTaskPrMerged(merged, TEST_TODO_ID_1, { prRef: TEST_PR_REFERENCE }, TEST_LATER).tasks[0]?.prMerged).toBe(true)
    expect(() => markGroupTaskPrMerged(merged, TEST_TODO_ID_1, { prRef: TEST_PR_REFERENCE.replace("#7", "#8") }, TEST_LATER)).toThrow(
      "already records PR",
    )
    expect(() => markGroupTaskPrMerged(buildLockedGroup(), TEST_TODO_ID_1, {}, TEST_LATER)).toThrow(
      "only pr-delivery tasks track a merged PR",
    )
    expect(() => assertGroupInvariants({ ...merged, tasks: merged.tasks.map((task) => ({ ...task, prMerged: false, state: GROUP_TASK_STATE_VERIFYING })) })).toThrow(
      "but its PR has not merged",
    )
    expect(() =>
      assertGroupInvariants({
        ...merged,
        tasks: merged.tasks.map((task) => ({ ...task, delivery: DELIVERY_READY_FOR_REVIEW })),
      }),
    ).toThrow("but its PR has already merged")
  })

  test("clears a stop request when the group finishes by completion or owner replan closure", () => {
    const stopRequest = { reason: TEST_STOP_REASON, requestedAt: TEST_NOW }
    const verifying = { ...createVerifyingGroup(), stopRequest }
    const firstClosed = applyGroupTaskReview(
      verifying,
      TEST_TODO_ID_1,
      buildReviewerReview(VERDICT_APPROVE),
      TEST_FAMILY_A,
      TEST_LATER,
    )
    expect(firstClosed.state).not.toBe(GROUP_STATE_FINISHED)
    const secondVerifying = requestGroupTaskFinish(firstClosed, TEST_TODO_ID_2, TEST_LATER)
    const finished = applyGroupTaskReview(
      secondVerifying,
      TEST_TODO_ID_2,
      buildReviewerReview(VERDICT_APPROVE),
      TEST_FAMILY_A,
      TEST_LATER,
    )
    expect(finished.state).toBe(GROUP_STATE_FINISHED)
    expect(finished.stopRequest).toBeUndefined()
    expect(() => assertGroupInvariants(finished)).not.toThrow()

    const replanned = requestGroupReplan(buildLockedGroup(), TEST_REPLAN_REASON, TEST_NOW)
    const closedViaReplan = decideGroupReplan(
      { ...replanned, stopRequest },
      GROUP_REPLAN_DECISION_CLOSE_GROUP,
      TEST_LATER,
    )
    expect(closedViaReplan.state).toBe(GROUP_STATE_FINISHED)
    expect(closedViaReplan.stopRequest).toBeUndefined()
    expect(() => assertGroupInvariants(closedViaReplan)).not.toThrow()
  })
})

describe("owner-gated replan and manual merge", () => {
  test("blocks progress while a replan awaits the owner, then resumes on deny", () => {
    const locked = buildLockedGroup()
    expect(() => requestGroupReplan(buildDraftGroup(), TEST_REPLAN_REASON, TEST_LATER)).toThrow("expected locked")
    const requested = requestGroupReplan(locked, TEST_REPLAN_REASON, TEST_LATER)
    expect(requested.replanRequest).toEqual({ reason: TEST_REPLAN_REASON, requestedAt: TEST_LATER })
    expect(() => requestGroupReplan(requested, TEST_REPLAN_REASON, TEST_LATER)).toThrow("already awaits")
    expect(() => requestGroupTaskFinish(requested, TEST_TODO_ID_1, TEST_LATER)).toThrow("awaits the owner's replan decision")
    expect(() =>
      addGroupTask(requested, { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, TEST_LATER),
    ).toThrow("awaits the owner's replan decision")
    expect(() => decideGroupReplan(requested, "maybe" as never, TEST_LATER)).toThrow("unknown replan decision: maybe")
    const denied = decideGroupReplan(requested, GROUP_REPLAN_DECISION_DENY, TEST_LATER)
    expect(denied.state).toBe(GROUP_STATE_LOCKED)
    expect(denied.replanRequest).toBeUndefined()
    expect(requestGroupTaskFinish(denied, TEST_TODO_ID_1, TEST_LATER).tasks[0]?.state).toBe(GROUP_TASK_STATE_VERIFYING)
    expect(() => decideGroupReplan(denied, GROUP_REPLAN_DECISION_DENY, TEST_LATER)).toThrow("has no replan request")
  })

  test("closes the group with open tasks only on the owner's close-group permit", () => {
    const requested = requestGroupReplan(buildLockedGroup(), TEST_REPLAN_REASON, TEST_LATER)
    const closed = decideGroupReplan(requested, GROUP_REPLAN_DECISION_CLOSE_GROUP, TEST_LATER)
    expect(closed.state).toBe(GROUP_STATE_FINISHED)
    expect(closed.closedViaOwnerReplan).toBe(true)
    expect(closed.replanRequest).toBeUndefined()
    expect(closed.tasks.every((task) => task.state === GROUP_TASK_STATE_PENDING)).toBe(true)
    expect(() => assertGroupInvariants(closed)).not.toThrow()
    expect(() => assertGroupInvariants({ ...closed, closedViaOwnerReplan: false })).toThrow("expected closed")
    expect(() => addGroupTask(closed, { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, TEST_LATER)).toThrow(
      "cannot add a task to a finished task group",
    )
  })

  test("toggles manual merge on draft and locked groups only", () => {
    const locked = buildLockedGroup()
    expect(setGroupManualMerge(locked, true, TEST_LATER).manualMerge).toBe(true)
    expect(setGroupManualMerge(buildDraftGroup(), true, TEST_LATER).manualMerge).toBe(true)
    const requested = requestGroupReplan(locked, TEST_REPLAN_REASON, TEST_LATER)
    const closed = decideGroupReplan(requested, GROUP_REPLAN_DECISION_CLOSE_GROUP, TEST_LATER)
    expect(() => setGroupManualMerge(closed, true, TEST_LATER)).toThrow("cannot change manual merge on a finished task group")
  })
})
