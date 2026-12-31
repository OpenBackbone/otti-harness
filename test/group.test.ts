import { describe, expect, test } from "bun:test"
import {
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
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
  createTaskGroup,
  requestGroupTaskFinish,
  startTaskGroup,
  type GroupTask,
  type GroupTaskReview,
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
  TEST_REVIEWER_AGENT,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
  TEST_UNKNOWN_GROUP_TASK_ID,
} from "./constants"

/** Builds an independent reviewer verdict for group lifecycle tests. */
function reviewerReview(
  verdict: GroupTaskReview["verdict"],
  family = TEST_FAMILY_B,
  role: string = SUBAGENT_ROLE_REVIEWER,
): GroupTaskReview {
  return { agentID: TEST_REVIEWER_AGENT, family, role, verdict }
}

/** Builds a drafted two-task group for lifecycle tests. */
function createDraftGroup(): TaskGroup {
  return createTaskGroup(
    {
      title: TEST_GROUP_TITLE,
      tasks: [
        { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE },
        { title: TEST_GROUP_TASK_TITLE_B, definitionOfDone: TEST_DEFINITION_OF_DONE },
      ],
    },
    TEST_NOW,
  )
}

/** Builds a locked two-task group for lifecycle tests. */
function createLockedGroup(): TaskGroup {
  return startTaskGroup(createDraftGroup(), TEST_NOW)
}

/** Builds a locked group whose first task awaits reviewer verification. */
function createVerifyingGroup(): TaskGroup {
  return requestGroupTaskFinish(createLockedGroup(), TEST_TODO_ID_1, TEST_LATER)
}

describe("task group state machine", () => {
  test("drafts a group with sequential pending task IDs and fixed definitions of done", () => {
    const group = createDraftGroup()
    expect(group.state).toBe(GROUP_STATE_DRAFT)
    expect(group.tasks).toEqual([
      {
        id: TEST_TODO_ID_1,
        title: TEST_GROUP_TASK_TITLE,
        definitionOfDone: TEST_DEFINITION_OF_DONE,
        state: GROUP_TASK_STATE_PENDING,
      },
      {
        id: TEST_TODO_ID_2,
        title: TEST_GROUP_TASK_TITLE_B,
        definitionOfDone: TEST_DEFINITION_OF_DONE,
        state: GROUP_TASK_STATE_PENDING,
      },
    ])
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
    const draft = createDraftGroup()
    const locked = startTaskGroup(draft, TEST_LATER)
    expect(locked.state).toBe(GROUP_STATE_LOCKED)
    expect(locked.updatedAt).toBe(TEST_LATER)
    expect(draft.state).toBe(GROUP_STATE_DRAFT)
    expect(() => startTaskGroup(locked, TEST_LATER)).toThrow(`cannot start a task group in state ${GROUP_STATE_LOCKED}`)
  })

  test("appends a pending task with its own definition of done to draft and locked groups", () => {
    const appended = addGroupTask(
      createLockedGroup(),
      { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE },
      TEST_LATER,
    )
    expect(appended.tasks).toHaveLength(3)
    expect(appended.tasks[2]).toEqual({
      id: TEST_GROUP_TASK_ID_3,
      title: TEST_GROUP_TASK_TITLE,
      definitionOfDone: TEST_DEFINITION_OF_DONE,
      state: GROUP_TASK_STATE_PENDING,
    })
    expect(() =>
      addGroupTask(appended, { title: TEST_GROUP_TASK_TITLE, definitionOfDone: " " }, TEST_LATER),
    ).toThrow("must define its definition of done")
  })

  test("rejects appends to a finished group", () => {
    const verifying = createVerifyingGroup()
    const oneClosed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    const verifyingSecond = requestGroupTaskFinish(oneClosed, TEST_TODO_ID_2, TEST_LATER)
    const finished = applyGroupTaskReview(verifyingSecond, TEST_TODO_ID_2, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(finished.state).toBe(GROUP_STATE_FINISHED)
    expect(() =>
      addGroupTask(finished, { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, TEST_LATER),
    ).toThrow("cannot add a task to a finished task group")
  })

  test("moves a pending task to verifying only from a locked group", () => {
    expect(() => requestGroupTaskFinish(createDraftGroup(), TEST_TODO_ID_1, TEST_LATER)).toThrow(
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
    expect(() => applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_B, TEST_LATER)).toThrow(
      `reviewer family '${TEST_FAMILY_B}' matches implementer family '${TEST_FAMILY_B}'`,
    )
    expect(() => applyGroupTaskReview(createLockedGroup(), TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)).toThrow(
      `group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_PENDING}`,
    )
    const oneClosed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(oneClosed.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
    expect(oneClosed.state).toBe(GROUP_STATE_LOCKED)
    const verifyingSecond = requestGroupTaskFinish(oneClosed, TEST_TODO_ID_2, TEST_LATER)
    const finished = applyGroupTaskReview(verifyingSecond, TEST_TODO_ID_2, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(finished.state).toBe(GROUP_STATE_FINISHED)
    expect(finished.tasks.every((task) => task.state === GROUP_TASK_STATE_CLOSED)).toBe(true)
  })

  test("rejects finish by an incomplete or same-family reviewer", () => {
    const verifying = createVerifyingGroup()
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, { agentID: " ", family: TEST_FAMILY_B, role: SUBAGENT_ROLE_REVIEWER, verdict: VERDICT_APPROVE }, TEST_FAMILY_A, TEST_LATER),
    ).toThrow("reviewer identity is incomplete")
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_CHANGES, TEST_FAMILY_A), TEST_FAMILY_A, TEST_LATER),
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
    const rejected = applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_CHANGES), TEST_FAMILY_A, TEST_LATER)
    expect(rejected.tasks[0]?.state).toBe(GROUP_TASK_STATE_PENDING)
    expect(rejected.state).toBe(GROUP_STATE_LOCKED)
    expect(() => applyGroupTaskReview(rejected, TEST_TODO_ID_1, reviewerReview(VERDICT_CHANGES), TEST_FAMILY_A, TEST_LATER)).toThrow(
      `group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_PENDING}`,
    )
  })

  test("denies adjudication by a non-reviewer role and by unknown families", () => {
    const verifying = createVerifyingGroup()
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE, TEST_FAMILY_B, SUBAGENT_ROLE_WORKER), TEST_FAMILY_A, TEST_LATER),
    ).toThrow(`with role '${SUBAGENT_ROLE_WORKER}' cannot adjudicate group tasks`)
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE), " ", TEST_LATER),
    ).toThrow("cannot verify reviewer independence: implementer family is 'unknown'")
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE, " "), TEST_FAMILY_A, TEST_LATER),
    ).toThrow("cannot verify reviewer independence")
    expect(() =>
      applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE, TEST_FAMILY_B.toUpperCase()), TEST_FAMILY_A, TEST_LATER),
    ).not.toThrow()
  })

  test("snapshots share no mutable tasks with prior groups", () => {
    const draft = createDraftGroup()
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
    const closed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, reviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    const mutableClosedTask = closed.tasks[0] as { definitionOfDone: string }
    mutableClosedTask.definitionOfDone = "mutated definition"
    expect(verifying.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)
    expect(verifying.tasks[0]?.state).toBe(GROUP_TASK_STATE_VERIFYING)
  })
})
