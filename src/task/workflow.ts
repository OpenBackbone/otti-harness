import {
  EDITABLE_STAGES,
  NOT_IMPLEMENTED_MESSAGE,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TODO_KIND_IMPL,
  TODO_KIND_STUB,
  TODO_SOURCE_FOLLOWUP,
  TODO_SOURCE_ISSUE,
  TODO_SOURCE_PLAN,
  TODO_SOURCE_REVIEW,
  TODO_STATUS_BLOCKED,
  TODO_STATUS_DONE,
  TODO_STATUS_IN_PROGRESS,
  TODO_STATUS_PENDING,
  TODO_STATUS_REVIEWING,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
  TOOL_NAMES,
} from "../constants"
import { HarnessError } from "../errors"

export type Stage =
  | typeof STAGE_STARTED
  | typeof STAGE_PLANNED
  | typeof STAGE_REVIEWING
  | typeof STAGE_APPROVED
  | typeof STAGE_FINISHED

export type Verdict = typeof VERDICT_APPROVE | typeof VERDICT_CHANGES

/** Lifecycle status of a first-class task todo item. */
export type TodoStatus =
  | typeof TODO_STATUS_PENDING
  | typeof TODO_STATUS_IN_PROGRESS
  | typeof TODO_STATUS_REVIEWING
  | typeof TODO_STATUS_BLOCKED
  | typeof TODO_STATUS_DONE

/** Origin of a task todo item for scope and anti-deferral tracking. */
export type TodoSource =
  | typeof TODO_SOURCE_ISSUE
  | typeof TODO_SOURCE_PLAN
  | typeof TODO_SOURCE_FOLLOWUP
  | typeof TODO_SOURCE_REVIEW

/** Deliverable kind used to enforce merging stub PRs before implementation PRs. */
export type TodoKind = typeof TODO_KIND_STUB | typeof TODO_KIND_IMPL

/** One first-class tracked deliverable or follow-up item on a task. */
export interface TaskTodo {
  id: string
  title: string
  status: TodoStatus
  source: TodoSource
  kind?: TodoKind
  prKey?: string
  evidence?: string
  blockedBy?: string
}

/** One durable agent note saved into task state ahead of context truncation. */
export interface TaskNote {
  at: string
  text: string
}

/** Input for adding a new todo item to task state. */
export interface AddTodoInput {
  title: string
  source?: TodoSource
  kind?: TodoKind
  status?: TodoStatus
  blockedBy?: string
}

/** Input for advancing an existing todo item's status. */
export interface UpdateTodoInput {
  id: string
  status: TodoStatus
  evidence?: string
  blockedBy?: string
}

/** One repository checkout branched for the task. */
export interface WorktreeState {
  /** `owner/name` from the remote, or the directory name for a local repository. */
  repo: string
  /** Absolute path of the linked worktree. */
  path: string
  /** Absolute path of the canonical checkout the worktree was created from. */
  sourceRepo: string
  /** Forge that owns the worktree's remote: github, gitea, or local. */
  forge: string
}

/** A reviewer's verdict, bound to the commit it reviewed. */
export interface ReviewState {
  sha: string
  reviewer: string
  family?: string
  verdict: Verdict
  findings?: string
}

/** One pull request (or the local branch when no forge is configured). */
export interface PullRequestState {
  key: string
  /** Forge number; 0 for the local forge. */
  number: number
  url: string
  /** Forge that owns the pull request. */
  forge: string
  /** Repository label `owner/name`, or the local repository directory name. */
  repo: string
  /** Worktree path the pull request was opened from. */
  worktreePath: string
  title: string
  headSHA: string
  state: "open" | "merged"
  todoIds?: string[]
  review?: ReviewState
}

/** Snapshot of the task issue captured when the task starts. */
export interface IssueSnapshot {
  title: string
  body: string
  author: string
  hash: string
  capturedAt: string
}

/** Durable state of the task active in this session. */
export interface TaskState {
  taskRef: string
  /** Forge that owns the task issue: github, gitea, or local. */
  issueForge: string
  /** Directory of a git checkout on the issue forge, used for issue commands. */
  issueCwd: string
  branch: string
  stage: Stage
  worktrees: WorktreeState[]
  plan?: string
  issueSnapshot?: IssueSnapshot
  pullRequests: PullRequestState[]
  activePullRequestKey?: string
  implementerFamily?: string
  todos?: TaskTodo[]
  notes?: TaskNote[]
  manualMode?: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateTaskInput {
  taskRef: string
  issueForge: string
  issueCwd: string
  branch: string
  worktrees: WorktreeState[]
  requirePlan: boolean
  issueSnapshot?: IssueSnapshot
  implementerFamily?: string
  now: string
}

/** Builds a new task; it needs a plan first unless the workflow disables plans. */
export function createTaskState(input: CreateTaskInput): TaskState {
  return {
    taskRef: input.taskRef,
    issueForge: input.issueForge,
    issueCwd: input.issueCwd,
    branch: input.branch,
    stage: input.requirePlan ? STAGE_STARTED : STAGE_PLANNED,
    worktrees: input.worktrees,
    issueSnapshot: input.issueSnapshot,
    pullRequests: [],
    implementerFamily: input.implementerFamily,
    createdAt: input.now,
    updatedAt: input.now,
  }
}

/** Returns the pull request selected for review and merge, if any. */
export function getActivePullRequest(state: TaskState): PullRequestState | undefined {
  if (state.activePullRequestKey === undefined) return undefined
  return state.pullRequests.find((pr) => pr.key === state.activePullRequestKey)
}

/** Reports whether files may be edited in this stage. */
export function isEditableStage(stage: Stage): boolean {
  return EDITABLE_STAGES.has(stage)
}

/** Records the plan on the task issue and unlocks edits. */
export function applyPlan(state: TaskState, plan: string, now: string): TaskState {
  if (state.stage !== STAGE_STARTED) {
    throw new HarnessError(`cannot record a plan in stage ${state.stage}; expected ${STAGE_STARTED}`)
  }
  if (plan.trim().length === 0) throw new HarnessError("plan must not be empty")
  return { ...state, stage: STAGE_PLANNED, plan, updatedAt: now }
}

/** Throws unless the task is planned and has no open pull request. */
export function assertCanOpenPullRequest(state: TaskState): void {
  if (state.stage !== STAGE_PLANNED) {
    throw new HarnessError(
      `cannot open a pull request in stage ${state.stage}; expected ${STAGE_PLANNED}`,
    )
  }
  if (state.pullRequests.some((pr) => pr.state === "open")) {
    throw new HarnessError("a pull request is already open; review and merge it before opening another")
  }
}

/** Opens a pull request and moves the task into review. */
export function applyOpenedPullRequest(
  state: TaskState,
  pullRequest: PullRequestState,
  now: string,
): TaskState {
  assertCanOpenPullRequest(state)
  return {
    ...state,
    stage: STAGE_REVIEWING,
    pullRequests: [...state.pullRequests, pullRequest],
    activePullRequestKey: pullRequest.key,
    updatedAt: now,
  }
}

/** Updates the active pull request head; a changed head voids any approval bound to the old head. */
export function applyPullRequestHead(
  state: TaskState,
  key: string,
  headSHA: string,
  now: string,
): TaskState {
  const pullRequest = state.pullRequests.find((pr) => pr.key === key)
  if (!pullRequest || pullRequest.state !== "open") throw new HarnessError("no open pull request")
  if (pullRequest.headSHA === headSHA) return state
  return {
    ...state,
    stage: STAGE_REVIEWING,
    pullRequests: state.pullRequests.map((pr) =>
      pr.key === key ? { ...pr, headSHA, review: undefined } : pr,
    ),
    updatedAt: now,
  }
}

/** Returns the open pull request awaiting review, or throws when the task is not reviewable. */
export function getReviewablePullRequest(state: TaskState): PullRequestState {
  if (state.stage !== STAGE_REVIEWING && state.stage !== STAGE_APPROVED) {
    throw new HarnessError(
      `cannot record a review in stage ${state.stage}; expected ${STAGE_REVIEWING} or ${STAGE_APPROVED}`,
    )
  }
  const active = getActivePullRequest(state)
  if (!active || active.state !== "open") throw new HarnessError("no open pull request to review")
  return active
}

/** Records a reviewer verdict on the active pull request and updates the stage. */
export function applyReview(state: TaskState, review: ReviewState, now: string): TaskState {
  const active = getReviewablePullRequest(state)
  if (review.sha !== active.headSHA) {
    throw new HarnessError(
      `review is for ${review.sha}, pull request head is ${active.headSHA}; review the current head`,
    )
  }
  return {
    ...state,
    stage: review.verdict === VERDICT_APPROVE ? STAGE_APPROVED : STAGE_REVIEWING,
    pullRequests: state.pullRequests.map((pr) => (pr.key === active.key ? { ...pr, review } : pr)),
    updatedAt: now,
  }
}

/** Marks a pull request merged and returns to planned for the next pull request. */
export function applyMerged(state: TaskState, key: string, now: string): TaskState {
  const pullRequest = state.pullRequests.find((pr) => pr.key === key)
  if (!pullRequest || pullRequest.state !== "open") throw new HarnessError("no open pull request to merge")
  return {
    ...state,
    stage: STAGE_PLANNED,
    pullRequests: state.pullRequests.map((pr) => (pr.key === key ? { ...pr, state: "merged" } : pr)),
    activePullRequestKey: undefined,
    updatedAt: now,
  }
}

/** Editing an approved pull request voids its approval, so it must be reviewed again. */
export function applyEdit(state: TaskState, now: string): TaskState {
  if (state.stage !== STAGE_APPROVED) return state
  if (!getActivePullRequest(state)) return state
  return {
    ...state,
    stage: STAGE_REVIEWING,
    pullRequests: state.pullRequests.map((pr) =>
      pr.key === state.activePullRequestKey ? { ...pr, review: undefined } : pr,
    ),
    updatedAt: now,
  }
}

/** Throws unless the task is planned and has no open pull request. */
export function assertCanFinish(state: TaskState): void {
  if (state.stage !== STAGE_PLANNED) {
    throw new HarnessError(
      `cannot finish a task in stage ${state.stage}; expected ${STAGE_PLANNED}`,
    )
  }
  if (state.pullRequests.some((pr) => pr.state === "open")) {
    throw new HarnessError("cannot finish a task with an open pull request")
  }
}

/** Marks the task finished once no pull request is open. */
export function applyFinished(state: TaskState, now: string): TaskState {
  assertCanFinish(state)
  return { ...state, stage: STAGE_FINISHED, updatedAt: now }
}

/**
 * Checks that the active pull request may be merged at the given head commit.
 * Returns the blocking reason, or undefined when the merge may proceed.
 */
export function getApprovalBlocker(
  state: TaskState,
  headSHA: string,
  requireReview = true,
): string | undefined {
  const active = getActivePullRequest(state)
  if (!active || active.state !== "open") return "no open pull request"
  if (state.stage === STAGE_STARTED) return "task has no plan yet"
  if (state.stage === STAGE_FINISHED) return "task is finished"
  if (!requireReview) {
    return active.headSHA === headSHA
      ? undefined
      : `pull request head ${active.headSHA} no longer matches current head ${headSHA}; push and review again`
  }
  if (state.stage !== STAGE_APPROVED) {
    return `stage is ${state.stage}; an approved review is required`
  }
  if (active.headSHA !== headSHA) {
    return `pull request head ${active.headSHA} no longer matches current head ${headSHA}; push and review again`
  }
  if (!active.review) return "pull request has no review"
  if (active.review.verdict !== VERDICT_APPROVE) return "latest review is not an approval"
  if (active.review.sha !== headSHA) {
    return `approval is for ${active.review.sha}, current head is ${headSHA}; review the current head`
  }
  return undefined
}

/** Appends a new first-class todo item to the task state. */
export function applyTodoAdd(_state: TaskState, _input: AddTodoInput, _now: string): TaskState {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Updates an existing todo item's status while enforcing completion evidence. */
export function applyTodoUpdate(_state: TaskState, _input: UpdateTodoInput, _now: string): TaskState {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Appends a durable agent note to task state for persistence across truncations. */
export function applyNote(_state: TaskState, _text: string, _now: string): TaskState {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Sets whether the task requires manual owner oversight instead of autonomous merge. */
export function applyManualMode(_state: TaskState, _enabled: boolean, _now: string): TaskState {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Records an initial or updated plan, merges worktrees, and appends new todos without dropping existing ones. */
export function applyReplan(
  _state: TaskState,
  _plan: string,
  _worktrees: WorktreeState[],
  _todos: readonly AddTodoInput[],
  _now: string,
): TaskState {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Returns all task todos that are not yet marked done. */
export function getOpenTodos(_state: TaskState): TaskTodo[] {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Reports whether any task todo is blocked waiting on human action. */
export function hasBlockedTodos(_state: TaskState): boolean {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Reports whether any stub todo remains unmerged, gating implementation PRs behind merged stubs. */
export function hasPendingStubTodos(_state: TaskState): boolean {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Returns the single next action for the task's current stage. */
export function getNextStep(state: TaskState): string {
  switch (state.stage) {
    case STAGE_STARTED:
      return `call ${fullToolName(TOOL_NAMES.taskPlan)} with the implementation plan`
    case STAGE_PLANNED:
      return state.pullRequests.some((pr) => pr.state === "merged")
        ? `commit the next change, then call ${fullToolName(TOOL_NAMES.taskOpenPr)}, or call ${fullToolName(TOOL_NAMES.taskFinish)}`
        : `implement inside the task worktree, commit, then call ${fullToolName(TOOL_NAMES.taskOpenPr)}`
    case STAGE_REVIEWING:
      return `call ${fullToolName(TOOL_NAMES.taskReview)} from a reviewer from another model family`
    case STAGE_APPROVED:
      return `merge with ${fullToolName(TOOL_NAMES.taskMerge)}`
    case STAGE_FINISHED:
      return `start the next task with ${fullToolName(TOOL_NAMES.taskStart)}`
  }
}
