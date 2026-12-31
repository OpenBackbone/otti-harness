import {
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  SUBAGENT_ROLE_REVIEWER,
  TODO_ID_PREFIX,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
} from "../constants"
import { HarnessError } from "../errors"
import { getNextSequentialId } from "../sequential-id"

/** Lifecycle state of a task group: drafted in plan mode, locked in build mode, finished when every task is closed. */
export type GroupState =
  | typeof GROUP_STATE_DRAFT
  | typeof GROUP_STATE_LOCKED
  | typeof GROUP_STATE_FINISHED

/** Lifecycle state of one task inside a task group. */
export type GroupTaskState =
  | typeof GROUP_TASK_STATE_PENDING
  | typeof GROUP_TASK_STATE_VERIFYING
  | typeof GROUP_TASK_STATE_CLOSED

/** One task in a group, carrying the definition of done fixed when it was created or appended. */
export interface GroupTask {
  readonly id: string
  readonly title: string
  readonly definitionOfDone: string
  readonly state: GroupTaskState
}

/** A locked collection of tasks defined as a whole when the group starts. */
export interface TaskGroup {
  readonly title: string
  readonly state: GroupState
  readonly tasks: readonly GroupTask[]
  readonly createdAt: string
  readonly updatedAt: string
}

/** Inputs for one task at group creation or append; the ID is assigned by the machine. */
export interface CreateGroupTaskInput {
  title: string
  definitionOfDone: string
}

/** Inputs for drafting a new task group. */
export interface CreateTaskGroupInput {
  title: string
  tasks: readonly CreateGroupTaskInput[]
}

/** Verdicts a reviewer records on a requested task finish. */
export type GroupTaskVerdict = typeof VERDICT_APPROVE | typeof VERDICT_CHANGES

/** One reviewer's adjudication of a task finish; must be independent of the implementer. */
export interface GroupTaskReview {
  agentID: string
  family: string
  /** The caller's resolved subagent role for the reviewing agent; only a reviewer may adjudicate. */
  role: string
  verdict: GroupTaskVerdict
}

/** Builds one pending group task, requiring a title and a definition of done. */
function buildGroupTask(existing: readonly GroupTask[], input: CreateGroupTaskInput): GroupTask {
  const title = input.title.trim()
  if (title.length === 0) throw new HarnessError("group task title must not be empty")
  const definitionOfDone = input.definitionOfDone.trim()
  if (definitionOfDone.length === 0) {
    throw new HarnessError(`group task ${title} must define its definition of done`)
  }
  return {
    id: getNextSequentialId(
      existing.map((task) => task.id),
      TODO_ID_PREFIX,
    ),
    title,
    definitionOfDone,
    state: GROUP_TASK_STATE_PENDING,
  }
}

/** Returns the group task with the given ID, or fails when the group has no such task. */
function requireGroupTask(group: TaskGroup, taskID: string): GroupTask {
  const task = group.tasks.find((candidate) => candidate.id === taskID)
  if (!task) throw new HarnessError(`unknown group task ID: ${taskID}`)
  return task
}

/** Rejects a review whose family cannot be proven different from the implementer's. */
export function assertReviewerIndependent(
  requireReview: boolean,
  implementerFamily: string | undefined,
  reviewerFamily: string | undefined,
): void {
  if (requireReview && (reviewerFamily === undefined || implementerFamily === undefined)) {
    throw new HarnessError(
      `cannot verify reviewer independence: implementer family is '${implementerFamily ?? "unknown"}' and reviewer family is '${reviewerFamily ?? "unknown"}'`,
    )
  }
  if (
    reviewerFamily !== undefined &&
    implementerFamily !== undefined &&
    reviewerFamily === implementerFamily
  ) {
    throw new HarnessError(
      `reviewer family '${reviewerFamily}' matches implementer family '${implementerFamily}'; use a reviewer from another model family`,
    )
  }
}

/** Normalizes a model family for comparison; blank families stay unknown. */
function normalizeModelFamily(family: string): string | undefined {
  const normalized = family.trim().toLowerCase()
  return normalized.length === 0 ? undefined : normalized
}

/** Fails unless the reviewing agent resolved to the reviewer role and an independent family. */
function assertReviewerMayAdjudicate(review: GroupTaskReview, implementerFamily: string): void {
  if (review.agentID.trim().length === 0) {
    throw new HarnessError("reviewer identity is incomplete: agentID is required")
  }
  if (review.role !== SUBAGENT_ROLE_REVIEWER) {
    throw new HarnessError(
      `agent ${review.agentID} with role '${review.role}' cannot adjudicate group tasks; a ${SUBAGENT_ROLE_REVIEWER} is required`,
    )
  }
  assertReviewerIndependent(true, normalizeModelFamily(implementerFamily), normalizeModelFamily(review.family))
}

/** Returns the verifying task and fails unless the reviewer may adjudicate its finish. */
function requireVerifyingGroupTaskForReviewer(
  group: TaskGroup,
  taskID: string,
  review: GroupTaskReview,
  implementerFamily: string,
): GroupTask {
  const task = requireGroupTask(group, taskID)
  if (task.state !== GROUP_TASK_STATE_VERIFYING) {
    throw new HarnessError(`group task ${task.id} is ${task.state}; expected ${GROUP_TASK_STATE_VERIFYING}`)
  }
  assertReviewerMayAdjudicate(review, implementerFamily)
  return task
}

/** Copies every task so a returned group shares no mutable task objects with its predecessor. */
function copyGroupTasks(tasks: readonly GroupTask[]): GroupTask[] {
  return tasks.map((task) => ({ ...task }))
}

/** Returns a copy of the group with one task moved to the given state. */
function withGroupTaskState(group: TaskGroup, taskID: string, state: GroupTaskState, now: string): TaskGroup {
  requireGroupTask(group, taskID)
  return {
    ...group,
    tasks: copyGroupTasks(group.tasks).map((task) => (task.id === taskID ? { ...task, state } : task)),
    updatedAt: now,
  }
}

/** Drafts a task group from its full initial task list, each task pending with its definition of done. */
export function createTaskGroup(input: CreateTaskGroupInput, now: string): TaskGroup {
  const title = input.title.trim()
  if (title.length === 0) throw new HarnessError("task group title must not be empty")
  if (input.tasks.length === 0) throw new HarnessError("task group must contain at least one task")
  const tasks: GroupTask[] = []
  for (const taskInput of input.tasks) tasks.push(buildGroupTask(tasks, taskInput))
  return {
    title,
    state: GROUP_STATE_DRAFT,
    tasks,
    createdAt: now,
    updatedAt: now,
  }
}

/** Locks a drafted group for build mode; a locked group accepts only appended tasks and finish requests. */
export function startTaskGroup(group: TaskGroup, now: string): TaskGroup {
  if (group.state !== GROUP_STATE_DRAFT) {
    throw new HarnessError(`cannot start a task group in state ${group.state}; expected ${GROUP_STATE_DRAFT}`)
  }
  return { ...group, state: GROUP_STATE_LOCKED, tasks: copyGroupTasks(group.tasks), updatedAt: now }
}

/** Appends one pending task with its own definition of done to a draft or locked group. */
export function addGroupTask(group: TaskGroup, input: CreateGroupTaskInput, now: string): TaskGroup {
  if (group.state === GROUP_STATE_FINISHED) {
    throw new HarnessError("cannot add a task to a finished task group")
  }
  const task = buildGroupTask(group.tasks, input)
  return { ...group, tasks: [...copyGroupTasks(group.tasks), task], updatedAt: now }
}

/** Requests reviewer verification of one pending task in a locked group. */
export function requestGroupTaskFinish(group: TaskGroup, taskID: string, now: string): TaskGroup {
  if (group.state !== GROUP_STATE_LOCKED) {
    throw new HarnessError(
      `cannot request task finish in group state ${group.state}; expected ${GROUP_STATE_LOCKED}`,
    )
  }
  const task = requireGroupTask(group, taskID)
  if (task.state !== GROUP_TASK_STATE_PENDING) {
    throw new HarnessError(`group task ${task.id} is ${task.state}; expected ${GROUP_TASK_STATE_PENDING}`)
  }
  return withGroupTaskState(group, taskID, GROUP_TASK_STATE_VERIFYING, now)
}

/**
 * Applies a reviewer's verdict to a verifying task: approve closes it (finishing
 * the group when every task is closed), changes sends it back to pending.
 */
export function applyGroupTaskReview(
  group: TaskGroup,
  taskID: string,
  review: GroupTaskReview,
  implementerFamily: string,
  now: string,
): TaskGroup {
  if (review.verdict !== VERDICT_APPROVE && review.verdict !== VERDICT_CHANGES) {
    throw new HarnessError(`unknown group task verdict: ${review.verdict}`)
  }
  requireVerifyingGroupTaskForReviewer(group, taskID, review, implementerFamily)
  if (review.verdict === VERDICT_CHANGES) {
    return withGroupTaskState(group, taskID, GROUP_TASK_STATE_PENDING, now)
  }
  const closed = withGroupTaskState(group, taskID, GROUP_TASK_STATE_CLOSED, now)
  const allClosed = closed.tasks.every((candidate) => candidate.state === GROUP_TASK_STATE_CLOSED)
  return allClosed ? { ...closed, state: GROUP_STATE_FINISHED } : closed
}
