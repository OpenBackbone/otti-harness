import {
  DELIVERY_MERGED,
  DELIVERY_READY_FOR_REVIEW,
  DELIVERY_STATES,
  GROUP_REPLAN_DECISION_CLOSE_GROUP,
  GROUP_REPLAN_DECISION_DENY,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_KIND_OPERATION,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_KINDS,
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

/** How a group task is delivered: through a merged pull request, or as a direct operation result. */
export type GroupTaskKind = (typeof GROUP_TASK_KINDS)[number]

/** Verified delivery progress of a pr-delivery task, in lifecycle order. */
export type DeliveryState = (typeof DELIVERY_STATES)[number]

/** One task in a group, carrying the definition of done fixed when it was created or appended. */
export interface GroupTask {
  readonly id: string
  readonly title: string
  readonly definitionOfDone: string
  readonly state: GroupTaskState
  /** Delivery kind fixed at creation; pr-delivery tasks can close only after their PR merged. */
  readonly kind: GroupTaskKind
  /** Forge reference of the delivery pull request, recorded when it opens or merges. */
  readonly prRef?: string
  /** Whether the delivery pull request has merged; always false for operation tasks. */
  readonly prMerged: boolean
  /** Verified delivery progress; merged and later states require the pull request to have merged. */
  readonly delivery?: DeliveryState
  /** Model family recorded when this task's finish was requested; reviewer independence is judged against it. */
  readonly implementerFamily?: string
}

/** An owner's stop report awaiting acknowledgement; present only on a locked group. */
export interface GroupStopRequest {
  readonly reason: string
  readonly requestedAt: string
}

/** A root agent's replan report awaiting the owner's permit to close or revise the group. */
export interface GroupReplanRequest {
  readonly reason: string
  readonly requestedAt: string
}

/** Owner decisions on a replan request, relayed verbatim by the root agent. */
export type GroupReplanDecision = typeof GROUP_REPLAN_DECISION_CLOSE_GROUP | typeof GROUP_REPLAN_DECISION_DENY

/** A locked collection of tasks defined as a whole when the group starts. */
export interface TaskGroup {
  readonly title: string
  readonly state: GroupState
  readonly tasks: readonly GroupTask[]
  /** Owner manual-merge relay: when true the human merges pull requests and the root agent must not. */
  readonly manualMerge: boolean
  /** Replan report awaiting the owner's permit; present only on a locked group. */
  readonly replanRequest?: GroupReplanRequest
  /** Owner stop report awaiting acknowledgement; present only on a locked group. */
  readonly stopRequest?: GroupStopRequest
  /** True when the owner permitted closing this group with open tasks abandoned. */
  readonly closedViaOwnerReplan: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

/** Inputs for one task at group creation or append; the ID is assigned by the machine. */
export interface CreateGroupTaskInput {
  title: string
  definitionOfDone: string
  /** Delivery kind; defaults to operation, which needs no pull request to close. */
  kind?: GroupTaskKind
  /** Delivery pull request reference; pr-delivery tasks only, may be recorded later at merge time. */
  prRef?: string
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
  const kind = input.kind ?? GROUP_TASK_KIND_OPERATION
  if (!(GROUP_TASK_KINDS as readonly string[]).includes(kind)) {
    throw new HarnessError(`group task ${title} has unknown kind '${kind}'`)
  }
  const prRef = input.prRef?.trim() || undefined
  if (kind === GROUP_TASK_KIND_OPERATION && prRef !== undefined) {
    throw new HarnessError(`operation group task ${title} cannot carry a PR reference`)
  }
  return {
    id: getNextSequentialId(
      existing.map((task) => task.id),
      TODO_ID_PREFIX,
    ),
    title,
    definitionOfDone,
    state: GROUP_TASK_STATE_PENDING,
    kind,
    prMerged: false,
    ...(prRef !== undefined ? { prRef } : {}),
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

/** Copies a group with fresh task objects so stored snapshots never alias the caller's group. */
export function copyTaskGroup(group: TaskGroup): TaskGroup {
  return {
    ...group,
    tasks: copyGroupTasks(group.tasks),
    ...(group.replanRequest ? { replanRequest: { ...group.replanRequest } } : {}),
    ...(group.stopRequest ? { stopRequest: { ...group.stopRequest } } : {}),
  }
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
    manualMerge: false,
    closedViaOwnerReplan: false,
    createdAt: now,
    updatedAt: now,
  }
}

/** Fails when a group's stored shape breaks the lifecycle invariants every transition maintains. */
export function assertGroupInvariants(group: TaskGroup): void {
  if (group.title.trim().length === 0) throw new HarnessError("task group title must not be blank")
  if (group.tasks.length === 0) throw new HarnessError("task group must contain at least one task")
  const seenIds = new Set<string>()
  for (const [index, task] of group.tasks.entries()) {
    if (task.id.trim().length === 0) throw new HarnessError(`group task at index ${index} has a blank id`)
    if (task.title.trim().length === 0) {
      throw new HarnessError(`group task ${task.id} title must not be blank`)
    }
    if (task.definitionOfDone.trim().length === 0) {
      throw new HarnessError(`group task ${task.id} definition of done must not be blank`)
    }
    if (task.implementerFamily !== undefined && task.implementerFamily.trim().length === 0) {
      throw new HarnessError(`group task ${task.id} implementer family must not be blank`)
    }
    if (!(GROUP_TASK_KINDS as readonly string[]).includes(task.kind)) {
      throw new HarnessError(`group task ${task.id} has unknown kind '${task.kind}'`)
    }
    if (task.prRef !== undefined && task.prRef.trim().length === 0) {
      throw new HarnessError(`group task ${task.id} PR reference must not be blank`)
    }
    if (task.kind === GROUP_TASK_KIND_OPERATION && task.prRef !== undefined) {
      throw new HarnessError(`operation group task ${task.id} cannot carry a PR reference`)
    }
    if (task.prMerged && task.kind !== GROUP_TASK_KIND_PR_DELIVERY) {
      throw new HarnessError(`operation group task ${task.id} cannot record a merged PR`)
    }
    if (task.delivery !== undefined) {
      if (!(DELIVERY_STATES as readonly string[]).includes(task.delivery)) {
        throw new HarnessError(`group task ${task.id} has unknown delivery state '${task.delivery}'`)
      }
      if (task.kind !== GROUP_TASK_KIND_PR_DELIVERY) {
        throw new HarnessError(`operation group task ${task.id} cannot record a delivery state`)
      }
      if (
        DELIVERY_STATES.indexOf(task.delivery) >= DELIVERY_STATES.indexOf(DELIVERY_MERGED) &&
        !task.prMerged
      ) {
        throw new HarnessError(`group task ${task.id} is ${task.delivery} but its PR has not merged`)
      }
      if (task.delivery === DELIVERY_READY_FOR_REVIEW && task.prMerged) {
        throw new HarnessError(
          `group task ${task.id} is ${DELIVERY_READY_FOR_REVIEW} but its PR has already merged`,
        )
      }
    }
    if (
      task.kind === GROUP_TASK_KIND_PR_DELIVERY &&
      !task.prMerged &&
      (task.state === GROUP_TASK_STATE_VERIFYING || task.state === GROUP_TASK_STATE_CLOSED)
    ) {
      throw new HarnessError(`group task ${task.id} is ${task.state} but its PR has not merged`)
    }
    if (seenIds.has(task.id)) throw new HarnessError(`duplicate group task id ${task.id}`)
    seenIds.add(task.id)
    if (group.state === GROUP_STATE_DRAFT && task.state !== GROUP_TASK_STATE_PENDING) {
      throw new HarnessError(
        `draft group task ${task.id} is ${task.state}; expected ${GROUP_TASK_STATE_PENDING}`,
      )
    }
    if (
      group.state === GROUP_STATE_FINISHED &&
      !group.closedViaOwnerReplan &&
      task.state !== GROUP_TASK_STATE_CLOSED
    ) {
      throw new HarnessError(
        `finished group task ${task.id} is ${task.state}; expected ${GROUP_TASK_STATE_CLOSED}`,
      )
    }
  }
  const allClosed = group.tasks.every((task) => task.state === GROUP_TASK_STATE_CLOSED)
  if (group.state === GROUP_STATE_LOCKED && allClosed) {
    throw new HarnessError(`group in state ${GROUP_STATE_LOCKED} has all tasks closed; expected ${GROUP_STATE_FINISHED}`)
  }
  if (typeof group.manualMerge !== "boolean") {
    throw new HarnessError("task group manualMerge must be a boolean")
  }
  if (group.replanRequest !== undefined) {
    if (group.state !== GROUP_STATE_LOCKED) {
      throw new HarnessError(`replan request is only valid on a locked group; group is ${group.state}`)
    }
    if (group.replanRequest.reason.trim().length === 0) {
      throw new HarnessError("replan request reason must not be blank")
    }
    if (group.replanRequest.requestedAt.trim().length === 0) {
      throw new HarnessError("replan request time must not be blank")
    }
  }
  if (group.stopRequest !== undefined) {
    if (group.state !== GROUP_STATE_LOCKED) {
      throw new HarnessError(`stop request is only valid on a locked group; group is ${group.state}`)
    }
    if (group.stopRequest.reason.trim().length === 0) {
      throw new HarnessError("stop request reason must not be blank")
    }
    if (group.stopRequest.requestedAt.trim().length === 0) {
      throw new HarnessError("stop request time must not be blank")
    }
  }
  if (group.closedViaOwnerReplan && group.state !== GROUP_STATE_FINISHED) {
    throw new HarnessError(`group closed via owner replan must be ${GROUP_STATE_FINISHED}; got ${group.state}`)
  }
}

/** Fails when one task's state move is not a legal group-machine transition. */
function assertGroupTaskProgress(previous: GroupTask, next: GroupTask): void {
  if (previous.state === next.state) return
  if (previous.state === GROUP_TASK_STATE_PENDING && next.state === GROUP_TASK_STATE_VERIFYING) return
  if (
    previous.state === GROUP_TASK_STATE_VERIFYING &&
    (next.state === GROUP_TASK_STATE_PENDING || next.state === GROUP_TASK_STATE_CLOSED)
  ) {
    return
  }
  throw new HarnessError(`group task ${previous.id} cannot move from ${previous.state} to ${next.state}`)
}

/** Fails when a stored group is replaced by anything but a legal successor snapshot. */
export function assertGroupSuccessor(previous: TaskGroup, next: TaskGroup): void {
  if (next.title !== previous.title) {
    throw new HarnessError("task group title cannot change once stored")
  }
  if (next.tasks.length < previous.tasks.length) {
    throw new HarnessError("tasks cannot be removed from a stored group")
  }
  for (const [index, previousTask] of previous.tasks.entries()) {
    const nextTask = next.tasks[index]!
    if (nextTask.id !== previousTask.id) {
      throw new HarnessError(
        `stored group tasks are append-only: task at index ${index} changed from ${previousTask.id} to ${nextTask.id}`,
      )
    }
    if (nextTask.title !== previousTask.title) {
      throw new HarnessError(`group task ${previousTask.id} title cannot change once stored`)
    }
    if (nextTask.definitionOfDone !== previousTask.definitionOfDone) {
      throw new HarnessError(`group task ${previousTask.id} definition of done cannot change once stored`)
    }
    if (nextTask.kind !== previousTask.kind) {
      throw new HarnessError(`group task ${previousTask.id} kind cannot change once stored`)
    }
    if (previousTask.prRef !== undefined && nextTask.prRef !== previousTask.prRef) {
      throw new HarnessError(`group task ${previousTask.id} PR reference cannot change once recorded`)
    }
    if (previousTask.prMerged && !nextTask.prMerged) {
      throw new HarnessError(`group task ${previousTask.id} merged PR cannot become unmerged`)
    }
    if (previousTask.delivery !== undefined && nextTask.delivery === undefined) {
      throw new HarnessError(`group task ${previousTask.id} delivery state cannot be lost once recorded`)
    }
    if (
      previousTask.delivery !== undefined &&
      nextTask.delivery !== undefined &&
      DELIVERY_STATES.indexOf(nextTask.delivery) < DELIVERY_STATES.indexOf(previousTask.delivery)
    ) {
      throw new HarnessError(
        `group task ${previousTask.id} delivery cannot regress from ${previousTask.delivery} to ${nextTask.delivery}`,
      )
    }
    if (nextTask.state === GROUP_TASK_STATE_PENDING && nextTask.implementerFamily !== undefined) {
      throw new HarnessError(`group task ${previousTask.id} implementer family must clear when it returns to pending`)
    }
    if (
      nextTask.state !== GROUP_TASK_STATE_PENDING &&
      previousTask.implementerFamily !== undefined &&
      nextTask.implementerFamily !== previousTask.implementerFamily
    ) {
      throw new HarnessError(`group task ${previousTask.id} implementer family cannot change once recorded`)
    }
    assertGroupTaskProgress(previousTask, nextTask)
  }
  if (previous.state === GROUP_STATE_FINISHED && next.tasks.length > previous.tasks.length) {
    throw new HarnessError("tasks cannot be appended to a finished group")
  }
  for (const appendedTask of next.tasks.slice(previous.tasks.length)) {
    if (appendedTask.state !== GROUP_TASK_STATE_PENDING) {
      throw new HarnessError(
        `appended group task ${appendedTask.id} must start ${GROUP_TASK_STATE_PENDING}; got ${appendedTask.state}`,
      )
    }
  }
  if (previous.state === GROUP_STATE_FINISHED && next.state !== GROUP_STATE_FINISHED) {
    throw new HarnessError(`finished group cannot move to ${next.state}`)
  }
  if (previous.state === GROUP_STATE_LOCKED && next.state === GROUP_STATE_DRAFT) {
    throw new HarnessError(`locked group cannot move back to ${GROUP_STATE_DRAFT}`)
  }
  if (previous.closedViaOwnerReplan && !next.closedViaOwnerReplan) {
    throw new HarnessError("group closed via owner replan cannot lose that record")
  }
  if (
    previous.replanRequest !== undefined &&
    next.replanRequest !== undefined &&
    (next.replanRequest.reason !== previous.replanRequest.reason ||
      next.replanRequest.requestedAt !== previous.replanRequest.requestedAt)
  ) {
    throw new HarnessError("recorded replan request cannot change before the owner decides it")
  }
  if (
    previous.stopRequest !== undefined &&
    next.stopRequest !== undefined &&
    (next.stopRequest.reason !== previous.stopRequest.reason ||
      next.stopRequest.requestedAt !== previous.stopRequest.requestedAt)
  ) {
    throw new HarnessError("recorded stop request cannot change before the owner acknowledges it")
  }
  assertGroupInvariants(next)
}

/** Locks a drafted group for build mode; a locked group accepts only appended tasks and finish requests. */
export function startTaskGroup(group: TaskGroup, now: string): TaskGroup {
  if (group.state !== GROUP_STATE_DRAFT) {
    throw new HarnessError(`cannot start a task group in state ${group.state}; expected ${GROUP_STATE_DRAFT}`)
  }
  return { ...group, state: GROUP_STATE_LOCKED, tasks: copyGroupTasks(group.tasks), updatedAt: now }
}

/** Fails while a replan report awaits the owner's permit, so progress cannot bypass the decision. */
function assertNoReplanAwaiting(group: TaskGroup, action: string): void {
  if (group.replanRequest !== undefined) {
    throw new HarnessError(
      `${action} is blocked while task group '${group.title}' awaits the owner's replan decision; record the decision first`,
    )
  }
}

/** Fails when a pr-delivery task's pull request has not merged, so its work is not done. */
function assertPrMergedForFinish(task: GroupTask): void {
  if (task.kind === GROUP_TASK_KIND_PR_DELIVERY && !task.prMerged) {
    throw new HarnessError(
      `group task ${task.id} delivers PR ${task.prRef ?? "(not opened)"} which has not merged; it is not done until the PR merges`,
    )
  }
}

/** Appends one pending task with its own definition of done to a draft or locked group. */
export function addGroupTask(group: TaskGroup, input: CreateGroupTaskInput, now: string): TaskGroup {
  if (group.state === GROUP_STATE_FINISHED) {
    throw new HarnessError("cannot add a task to a finished task group")
  }
  assertNoReplanAwaiting(group, "adding a task")
  const task = buildGroupTask(group.tasks, input)
  return { ...group, tasks: [...copyGroupTasks(group.tasks), task], updatedAt: now }
}

/** Requests reviewer verification of one pending task in a locked group. */
export function requestGroupTaskFinish(
  group: TaskGroup,
  taskID: string,
  now: string,
  implementerFamily?: string,
): TaskGroup {
  if (group.state !== GROUP_STATE_LOCKED) {
    throw new HarnessError(
      `cannot request task finish in group state ${group.state}; expected ${GROUP_STATE_LOCKED}`,
    )
  }
  const task = requireGroupTask(group, taskID)
  if (task.state !== GROUP_TASK_STATE_PENDING) {
    throw new HarnessError(`group task ${task.id} is ${task.state}; expected ${GROUP_TASK_STATE_PENDING}`)
  }
  assertNoReplanAwaiting(group, "requesting task finish")
  assertPrMergedForFinish(task)
  const verifying = withGroupTaskState(group, taskID, GROUP_TASK_STATE_VERIFYING, now)
  if (implementerFamily === undefined) return verifying
  return {
    ...verifying,
    tasks: verifying.tasks.map((candidate) =>
      candidate.id === taskID ? { ...candidate, implementerFamily } : candidate,
    ),
  }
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
  const task = requireVerifyingGroupTaskForReviewer(group, taskID, review, implementerFamily)
  assertNoReplanAwaiting(group, "recording a reviewer verdict")
  if (review.verdict === VERDICT_APPROVE) assertPrMergedForFinish(task)
  if (review.verdict === VERDICT_CHANGES) {
    const returned = withGroupTaskState(group, taskID, GROUP_TASK_STATE_PENDING, now)
    return {
      ...returned,
      tasks: returned.tasks.map((candidate) =>
        candidate.id === taskID ? { ...candidate, implementerFamily: undefined } : candidate,
      ),
    }
  }
  const closed = withGroupTaskState(group, taskID, GROUP_TASK_STATE_CLOSED, now)
  const allClosed = closed.tasks.every((candidate) => candidate.state === GROUP_TASK_STATE_CLOSED)
  return allClosed ? { ...closed, state: GROUP_STATE_FINISHED, stopRequest: undefined } : closed
}

/** Records a pr-delivery task's pull request as merged, optionally recording its reference for the first time. */
export function markGroupTaskPrMerged(
  group: TaskGroup,
  taskID: string,
  input: { prRef?: string },
  now: string,
): TaskGroup {
  const task = requireGroupTask(group, taskID)
  if (task.kind !== GROUP_TASK_KIND_PR_DELIVERY) {
    throw new HarnessError(`group task ${task.id} is an operation task; only pr-delivery tasks track a merged PR`)
  }
  const prRef = input.prRef?.trim() || undefined
  if (task.prRef !== undefined && prRef !== undefined && prRef !== task.prRef) {
    throw new HarnessError(`group task ${task.id} already records PR ${task.prRef}; cannot change it to ${prRef}`)
  }
  return {
    ...group,
    updatedAt: now,
    tasks: copyGroupTasks(group.tasks).map((candidate) =>
      candidate.id === taskID
        ? {
            ...candidate,
            prMerged: true,
            prRef: prRef ?? candidate.prRef,
            delivery:
              candidate.delivery !== undefined &&
              DELIVERY_STATES.indexOf(candidate.delivery) >
                DELIVERY_STATES.indexOf(DELIVERY_MERGED)
                ? candidate.delivery
                : DELIVERY_MERGED,
          }
        : candidate,
    ),
  }
}

/** Reports that a locked group needs a replan; progress stays blocked until the owner decides. */
export function requestGroupReplan(group: TaskGroup, reason: string, now: string): TaskGroup {
  if (group.state !== GROUP_STATE_LOCKED) {
    throw new HarnessError(`cannot request a replan in group state ${group.state}; expected ${GROUP_STATE_LOCKED}`)
  }
  if (group.replanRequest !== undefined) {
    throw new HarnessError(`task group '${group.title}' already awaits the owner's replan decision`)
  }
  const trimmed = reason.trim()
  if (trimmed.length === 0) throw new HarnessError("replan reason must not be empty")
  return { ...group, replanRequest: { reason: trimmed, requestedAt: now }, updatedAt: now }
}

/** Applies the owner's replan decision: close abandons open tasks, deny clears the request and work continues. */
export function decideGroupReplan(group: TaskGroup, decision: GroupReplanDecision, now: string): TaskGroup {
  if (decision !== GROUP_REPLAN_DECISION_CLOSE_GROUP && decision !== GROUP_REPLAN_DECISION_DENY) {
    throw new HarnessError(`unknown replan decision: ${decision}`)
  }
  if (group.replanRequest === undefined) {
    throw new HarnessError(`task group '${group.title}' has no replan request awaiting a decision`)
  }
  if (decision === GROUP_REPLAN_DECISION_DENY) {
    return { ...group, replanRequest: undefined, updatedAt: now }
  }
  return {
    ...group,
    state: GROUP_STATE_FINISHED,
    closedViaOwnerReplan: true,
    replanRequest: undefined,
    stopRequest: undefined,
    updatedAt: now,
  }
}

/** Relays the owner's manual-merge instruction: while enabled the human merges pull requests, not the root agent. */
export function setGroupManualMerge(group: TaskGroup, enabled: boolean, now: string): TaskGroup {
  if (group.state === GROUP_STATE_FINISHED) {
    throw new HarnessError("cannot change manual merge on a finished task group")
  }
  return { ...group, manualMerge: enabled, updatedAt: now }
}
