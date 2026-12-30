import {
  EDITABLE_STAGES,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TODO_ID_PREFIX,
  TODO_KIND_IMPL,
  TODO_KIND_STUB,
  TODO_KINDS,
  TODO_SOURCE_FOLLOWUP,
  TODO_SOURCE_ISSUE,
  TODO_SOURCE_PLAN,
  TODO_SOURCE_REVIEW,
  TODO_SOURCES,
  TODO_STATUS_BLOCKED,
  TODO_STATUS_DONE,
  TODO_STATUS_IN_PROGRESS,
  TODO_STATUS_PENDING,
  TODO_STATUS_REVIEWING,
  TODO_STATUSES,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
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

/** Additional issue linked to the same task alongside the primary `taskRef`. */
export interface RelatedIssueState {
  taskRef: string
  issueForge: string
  issueCwd: string
  issueUrl?: string
  issueSnapshot?: IssueSnapshot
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
  plannedRepos?: string[]
  plan?: string
  issueSnapshot?: IssueSnapshot
  relatedIssues?: RelatedIssueState[]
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
  plannedRepos?: string[]
  requirePlan: boolean
  issueSnapshot?: IssueSnapshot
  relatedIssues?: RelatedIssueState[]
  implementerFamily?: string
  todos?: TaskTodo[]
  notes?: TaskNote[]
  manualMode?: boolean
  now: string
}

function normalizeTodoTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ")
}

function getNextTodoId(todos: readonly TaskTodo[]): string {
  let maxNumber = 0
  for (const todo of todos) {
    if (!todo.id.startsWith(TODO_ID_PREFIX)) continue
    const suffix = Number.parseInt(todo.id.slice(TODO_ID_PREFIX.length), 10)
    if (Number.isInteger(suffix) && suffix > maxNumber) maxNumber = suffix
  }
  return `${TODO_ID_PREFIX}${maxNumber + 1}`
}

function formatTodoList(todos: readonly TaskTodo[]): string {
  return todos.map((todo) => `${todo.id} (${todo.title})`).join(", ")
}

function assertNotFinished(state: TaskState, action: string): void {
  if (state.stage === STAGE_FINISHED) {
    throw new HarnessError(`cannot ${action} on a finished task`)
  }
}

function buildNewTodo(existing: readonly TaskTodo[], input: AddTodoInput): TaskTodo {
  const title = input.title.trim()
  if (title.length === 0) throw new HarnessError("todo title must not be empty")
  const source = input.source ?? TODO_SOURCE_FOLLOWUP
  if (!(TODO_SOURCES as readonly string[]).includes(source)) {
    throw new HarnessError(`unknown todo source: ${source}`)
  }
  const kind = input.kind ?? TODO_KIND_IMPL
  if (!(TODO_KINDS as readonly string[]).includes(kind)) {
    throw new HarnessError(`unknown todo kind: ${kind}`)
  }
  const status = input.status ?? TODO_STATUS_PENDING
  if (!(TODO_STATUSES as readonly string[]).includes(status)) {
    throw new HarnessError(`unknown todo status: ${status}`)
  }
  if (status === TODO_STATUS_DONE || status === TODO_STATUS_REVIEWING) {
    throw new HarnessError(`new todos cannot start in status ${status}`)
  }
  const blockedBy = input.blockedBy?.trim()
  if (status === TODO_STATUS_BLOCKED && !blockedBy) {
    throw new HarnessError("blocked todos require a blockedBy reason")
  }
  const todo: TaskTodo = {
    id: getNextTodoId(existing),
    title,
    status,
    source,
    kind,
  }
  if (status === TODO_STATUS_BLOCKED && blockedBy) todo.blockedBy = blockedBy
  return todo
}

function getPendingStubTodos(todos: readonly TaskTodo[]): TaskTodo[] {
  return todos.filter((todo) => todo.kind === TODO_KIND_STUB && todo.status !== TODO_STATUS_DONE)
}

function assertNoBlockedImplTodo(todo: TaskTodo, pendingStubs: readonly TaskTodo[]): void {
  if (pendingStubs.length === 0 || todo.kind === TODO_KIND_STUB) return
  if (
    todo.status === TODO_STATUS_IN_PROGRESS ||
    todo.status === TODO_STATUS_REVIEWING ||
    todo.status === TODO_STATUS_DONE
  ) {
    throw new HarnessError(
      `cannot advance implementation todo ${todo.id} while stub todos remain unmerged: ${formatTodoList(pendingStubs)}`,
    )
  }
}

function assertNoActiveImplWithPendingStubs(todos: readonly TaskTodo[]): void {
  const pendingStubs = getPendingStubTodos(todos)
  if (pendingStubs.length === 0) return
  for (const todo of todos) {
    if (todo.status === TODO_STATUS_IN_PROGRESS || todo.status === TODO_STATUS_REVIEWING) {
      assertNoBlockedImplTodo(todo, pendingStubs)
    }
  }
}

function mergeWorktrees(
  existing: readonly WorktreeState[],
  incoming: readonly WorktreeState[],
): WorktreeState[] {
  const merged = [...existing]
  const paths = new Set(existing.map((worktree) => worktree.path))
  for (const worktree of incoming) {
    if (paths.has(worktree.path)) continue
    paths.add(worktree.path)
    merged.push(worktree)
  }
  return merged
}

/** Builds a new task; it needs a plan first unless the workflow disables plans. */
export function createTaskState(input: CreateTaskInput): TaskState {
  const state: TaskState = {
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
  if (input.plannedRepos !== undefined && input.plannedRepos.length > 0) {
    state.plannedRepos = [...input.plannedRepos]
  }
  if (input.relatedIssues !== undefined && input.relatedIssues.length > 0) {
    state.relatedIssues = [...input.relatedIssues]
  }
  if (input.todos !== undefined) state.todos = [...input.todos]
  if (input.notes !== undefined) state.notes = [...input.notes]
  if (input.manualMode !== undefined) state.manualMode = input.manualMode
  return state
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

/** Opens a pull request and moves the task into review, enforcing stub-PR ordering when stub todos exist. */
export function applyOpenedPullRequest(
  state: TaskState,
  pullRequest: PullRequestState,
  now: string,
): TaskState {
  assertCanOpenPullRequest(state)
  const existingTodos = state.todos ?? []
  const todoIds = pullRequest.todoIds
  const linkedTodos: TaskTodo[] = []
  if (todoIds !== undefined) {
    const byId = new Map(existingTodos.map((todo) => [todo.id, todo]))
    for (const id of todoIds) {
      const todo = byId.get(id)
      if (!todo) throw new HarnessError(`unknown todo ID on pull request: ${id}`)
      if (todo.status === TODO_STATUS_DONE) {
        throw new HarnessError(`todo ${id} is already done and cannot be linked to a new pull request`)
      }
      linkedTodos.push(todo)
    }
  }
  const pendingStubs = existingTodos.filter(
    (todo) => todo.kind === TODO_KIND_STUB && todo.status !== TODO_STATUS_DONE,
  )
  if (pendingStubs.length > 0) {
    if (linkedTodos.length === 0) {
      throw new HarnessError(
        `stub PR must merge first; link pending stub todo IDs on this pull request: ${formatTodoList(pendingStubs)}`,
      )
    }
    const nonStub = linkedTodos.filter((todo) => todo.kind !== TODO_KIND_STUB)
    if (nonStub.length > 0) {
      throw new HarnessError(
        `cannot open an implementation pull request while stub todos remain unmerged: ${formatTodoList(pendingStubs)}`,
      )
    }
  }
  const linkedSet = new Set(todoIds ?? [])
  const nextTodos =
    state.todos === undefined
      ? undefined
      : state.todos.map((todo) =>
          linkedSet.has(todo.id)
            ? { ...todo, status: TODO_STATUS_REVIEWING as TodoStatus, prKey: pullRequest.key, blockedBy: undefined }
            : todo,
        )
  return {
    ...state,
    stage: STAGE_REVIEWING,
    pullRequests: [...state.pullRequests, pullRequest],
    activePullRequestKey: pullRequest.key,
    ...(nextTodos !== undefined ? { todos: nextTodos } : {}),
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

/** Marks a pull request merged, completes linked todos, and returns to planned for the next pull request. */
export function applyMerged(state: TaskState, key: string, now: string): TaskState {
  const pullRequest = state.pullRequests.find((pr) => pr.key === key)
  if (!pullRequest || pullRequest.state !== "open") throw new HarnessError("no open pull request to merge")
  const linkedIds = new Set(pullRequest.todoIds ?? [])
  const mergeTarget = pullRequest.url || pullRequest.key
  const mergeEvidence = `Merged ${mergeTarget} at ${pullRequest.headSHA}`
  const nextTodos =
    state.todos === undefined
      ? undefined
      : state.todos.map((todo) =>
          todo.prKey === key || linkedIds.has(todo.id)
            ? { ...todo, status: TODO_STATUS_DONE as TodoStatus, prKey: key, evidence: mergeEvidence, blockedBy: undefined }
            : todo,
        )
  return {
    ...state,
    stage: STAGE_PLANNED,
    pullRequests: state.pullRequests.map((pr) => (pr.key === key ? { ...pr, state: "merged" } : pr)),
    activePullRequestKey: undefined,
    ...(nextTodos !== undefined ? { todos: nextTodos } : {}),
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

/** Throws unless the task is planned, has no open pull request, and has no open todos. */
export function assertCanFinish(state: TaskState): void {
  if (state.stage !== STAGE_PLANNED) {
    throw new HarnessError(
      `cannot finish a task in stage ${state.stage}; expected ${STAGE_PLANNED}`,
    )
  }
  if (state.pullRequests.some((pr) => pr.state === "open")) {
    throw new HarnessError("cannot finish a task with an open pull request")
  }
  const openTodos = getOpenTodos(state)
  if (openTodos.length > 0) {
    throw new HarnessError(`cannot finish a task with open todos: ${formatTodoList(openTodos)}`)
  }
}

/** Marks the task finished once no pull request or todo remains open. */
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
export function applyTodoAdd(state: TaskState, input: AddTodoInput, now: string): TaskState {
  assertNotFinished(state, "add a todo")
  const existing = state.todos ?? []
  const todo = buildNewTodo(existing, input)
  const nextTodos = [...existing, todo]
  assertNoActiveImplWithPendingStubs(nextTodos)
  return {
    ...state,
    todos: nextTodos,
    updatedAt: now,
  }
}

/** Updates an existing todo item's status while enforcing completion evidence and stub-first ordering. */
export function applyTodoUpdate(state: TaskState, input: UpdateTodoInput, now: string): TaskState {
  assertNotFinished(state, "update a todo")
  if (!(TODO_STATUSES as readonly string[]).includes(input.status)) {
    throw new HarnessError(`unknown todo status: ${input.status}`)
  }
  const existing = state.todos ?? []
  const target = existing.find((todo) => todo.id === input.id)
  if (!target) throw new HarnessError(`unknown todo ID: ${input.id}`)

  assertNoBlockedImplTodo({ ...target, status: input.status }, getPendingStubTodos(existing))
  if (target.kind === TODO_KIND_STUB && input.status === TODO_STATUS_DONE) {
    const hasMergedStubPr =
      target.prKey !== undefined &&
      state.pullRequests.some((pr) => pr.key === target.prKey && pr.state === "merged")
    if (!hasMergedStubPr) {
      throw new HarnessError(`stub todo ${target.id} can only be completed by merging its pull request`)
    }
  }

  const evidence = input.evidence?.trim()
  if (input.status === TODO_STATUS_DONE && !evidence) {
    throw new HarnessError(`marking todo ${target.id} done requires verification evidence`)
  }
  const blockedBy = input.blockedBy?.trim()
  if (input.status === TODO_STATUS_BLOCKED && !blockedBy) {
    throw new HarnessError(`marking todo ${target.id} blocked requires a blockedBy reason`)
  }

  const updatedTodos = existing.map((todo) => {
    if (todo.id !== target.id) return todo
    return {
      ...todo,
      status: input.status,
      evidence: input.status === TODO_STATUS_DONE ? evidence : todo.evidence,
      blockedBy: input.status === TODO_STATUS_BLOCKED ? blockedBy : undefined,
    }
  })
  return {
    ...state,
    todos: updatedTodos,
    updatedAt: now,
  }
}

/** Appends a durable agent note to task state for persistence across truncations. */
export function applyNote(state: TaskState, text: string, now: string): TaskState {
  assertNotFinished(state, "add a note")
  const trimmed = text.trim()
  if (trimmed.length === 0) throw new HarnessError("note must not be empty")
  return {
    ...state,
    notes: [...(state.notes ?? []), { at: now, text: trimmed }],
    updatedAt: now,
  }
}

/** Sets whether the task requires manual owner oversight instead of autonomous merge. */
export function applyManualMode(state: TaskState, enabled: boolean, now: string): TaskState {
  assertNotFinished(state, "change manual mode")
  return { ...state, manualMode: enabled, updatedAt: now }
}

/** Records an initial or updated plan, merges worktrees, and appends new todos without dropping existing ones. */
export function applyReplan(
  state: TaskState,
  plan: string,
  worktrees: WorktreeState[],
  todos: readonly AddTodoInput[],
  now: string,
): TaskState {
  if (state.stage !== STAGE_STARTED && state.stage !== STAGE_PLANNED) {
    throw new HarnessError(
      `cannot record a plan in stage ${state.stage}; expected ${STAGE_STARTED} or ${STAGE_PLANNED}`,
    )
  }
  const trimmedPlan = plan.trim()
  if (trimmedPlan.length === 0) throw new HarnessError("plan must not be empty")
  const mergedWorktrees = mergeWorktrees(state.worktrees, worktrees)
  if (mergedWorktrees.length === 0) {
    throw new HarnessError("task plan requires at least one worktree")
  }
  const nextTodos = [...(state.todos ?? [])]
  const indexByTitle = new Map<string, number>()
  for (let index = 0; index < nextTodos.length; index += 1) {
    indexByTitle.set(normalizeTodoTitle(nextTodos[index].title), index)
  }
  for (const item of todos) {
    const normalized = normalizeTodoTitle(item.title)
    const existingIndex = normalized.length > 0 ? indexByTitle.get(normalized) : undefined
    if (existingIndex !== undefined) {
      const existing = nextTodos[existingIndex]
      if (item.kind === TODO_KIND_STUB && existing.status !== TODO_STATUS_DONE && existing.kind !== TODO_KIND_STUB) {
        nextTodos[existingIndex] = { ...existing, kind: TODO_KIND_STUB }
      }
      continue
    }
    const built = buildNewTodo(nextTodos, { source: TODO_SOURCE_PLAN, ...item })
    indexByTitle.set(normalizeTodoTitle(built.title), nextTodos.length)
    nextTodos.push(built)
  }
  assertNoActiveImplWithPendingStubs(nextTodos)
  const { plannedRepos: _cleared, ...rest } = state
  return {
    ...rest,
    stage: STAGE_PLANNED,
    plan: trimmedPlan,
    worktrees: mergedWorktrees,
    ...(state.todos !== undefined || nextTodos.length > 0 ? { todos: nextTodos } : {}),
    updatedAt: now,
  }
}

/** Returns all task todos that are not yet marked done. */
export function getOpenTodos(state: TaskState): TaskTodo[] {
  return (state.todos ?? []).filter((todo) => todo.status !== TODO_STATUS_DONE)
}

/** Reports whether any task todo is blocked waiting on human action. */
export function hasBlockedTodos(state: TaskState): boolean {
  return (state.todos ?? []).some((todo) => todo.status === TODO_STATUS_BLOCKED)
}

/** Reports whether any stub todo remains unmerged, gating implementation PRs behind merged stubs. */
export function hasPendingStubTodos(state: TaskState): boolean {
  return (state.todos ?? []).some(
    (todo) => todo.kind === TODO_KIND_STUB && todo.status !== TODO_STATUS_DONE,
  )
}

/** Returns the single next action for the task's current stage. */
export function getNextStep(state: TaskState): string {
  switch (state.stage) {
    case STAGE_STARTED:
      return `call ${fullToolName(TOOL_NAMES.taskPlan)} with the implementation plan`
    case STAGE_PLANNED:
      if (hasPendingStubTodos(state)) {
        return `implement and merge the pending stub pull request first with ${fullToolName(TOOL_NAMES.taskOpenPr)}`
      }
      return state.pullRequests.some((pr) => pr.state === "merged")
        ? `commit the next change, then call ${fullToolName(TOOL_NAMES.taskOpenPr)}, or call ${fullToolName(TOOL_NAMES.taskFinish)}`
        : `implement inside the task worktree, commit, then call ${fullToolName(TOOL_NAMES.taskOpenPr)}`
    case STAGE_REVIEWING:
      return `call ${fullToolName(TOOL_NAMES.taskReview)} from a reviewer from another model family`
    case STAGE_APPROVED:
      return state.manualMode
        ? "manual mode is active (/manual); hand off approved pull request to the owner for review and merge"
        : `merge with ${fullToolName(TOOL_NAMES.taskMerge)}`
    case STAGE_FINISHED:
      return `start the next task with ${fullToolName(TOOL_NAMES.taskStart)}`
  }
}
