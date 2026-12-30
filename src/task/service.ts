import { existsSync } from "node:fs"
import { basename, resolve } from "node:path"
import type { CommandRunner } from "../command"
import {
  FORGE_API,
  FORGE_API_USER_ENDPOINT,
  FORGE_AUTO,
  FORGE_GITEA,
  FORGE_GITHUB,
  FORGE_LOCAL,
  GITHUB_HOSTNAME,
  LOG_PREFIX,
  SHA_PATTERN,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_STARTED,
  TASK_STATE_COMMENT_MARKER,
  TODO_ACTION_ADD,
  TODO_ACTION_UPDATE,
  TODO_ID_PREFIX,
  TODO_KIND_IMPL,
  TODO_KIND_STUB,
  TODO_SOURCE_ISSUE,
  TODO_SOURCE_PLAN,
  TODO_SOURCE_REVIEW,
  TODO_STATUS_DONE,
  TODO_STATUS_PENDING,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import type { HarnessOptions } from "../options"
import {
  createForge,
  normalizeIssueAuthor,
  parseTaskRef,
  type CreateIssueInput,
  type Forge,
  type ForgeCallOptions,
  type ForgeIssue,
  type ForgePullRequest,
} from "./forge"
import {
  createWorktree,
  deleteLocalBranch,
  doesLocalBranchExist,
  fetchOrigin,
  getBaseRef,
  getCurrentBranch,
  getDiffOutput,
  getHeadSha,
  getLocalBranchSha,
  getRemoteUrl,
  getRepositoryRoot,
  isAncestor,
  isWorktreeClean,
  mergeFastForward,
  pushBranch,
  removeWorktree,
} from "./git"
import {
  checkPullRequestBody,
  checkSkipMarkers,
  computeSpecHash,
  deriveBranchName,
  detectForge,
  evaluateMergePolicy,
  formatIssueSnapshotSection,
  formatPlanComment,
  formatPullRequestBody,
  formatReviewComment,
  getIssueSpecDrift,
  getProtectedPathsForRepo,
  getUncheckedChecklistItems,
  hasBlockingLabel,
  isValidBranchName,
  parseNameStatus,
  parseNumstat,
  parseRemoteRepo,
} from "./policy"
import { findLatestStateComment, formatStateComment, isStateCommentBody } from "./state-comment"
import type { ResolvedTask, TaskStore } from "./store"
import {
  applyEdit,
  applyFinished,
  applyManualMode,
  applyMerged,
  applyNote,
  applyOpenedPullRequest,
  applyPullRequestHead,
  applyReplan,
  applyReview,
  applyTodoAdd,
  applyTodoUpdate,
  assertCanFinish,
  assertCanOpenPullRequest,
  createTaskState,
  getActivePullRequest,
  getApprovalBlocker,
  getNextStep,
  getOpenTodos,
  getReviewablePullRequest,
  hasPendingStubTodos,
  type AddTodoInput,
  type IssueSnapshot,
  type PullRequestState,
  type RelatedIssueState,
  type ReviewState,
  type TaskState,
  type TaskTodo,
  type TodoKind,
  type TodoSource,
  type TodoStatus,
  type Verdict,
  type WorktreeState,
} from "./workflow"

/** Everything the task service needs from the plugin host and the user's config. */
export interface TaskServiceDeps {
  options: HarnessOptions
  runner: CommandRunner
  store: TaskStore
  workspaceRoot: string
  getSessionFamily?: (sessionID: string) => string | undefined | Promise<string | undefined>
  getParentSessionID?: (sessionID: string) => Promise<string | undefined>
  getForgeAuthor?: (forge: string, cwd: string) => string | undefined | Promise<string | undefined>
  compactSession?: (sessionID: string) => Promise<void>
  now?: () => string
}

/** A repository checkout selected for the task. */
interface RepoSpec {
  sourceRepo: string
  remoteUrl?: string
  repoLabel: string
  forge: string
}

/** The resolved task issue and how to talk to its forge. */
interface IssueTarget {
  taskRef: string
  issueForge: string
  issueCwd: string
  issueUrl?: string
  issueNumber?: number
  issueTitle: string
  issueSnapshot?: IssueSnapshot
}

interface StartInputs {
  input: StartInput
  context: StartContext
  specs: RepoSpec[]
  issue: IssueTarget
  related: RelatedIssueState[]
  created: boolean
  family: string | undefined
  sessionManualMode: boolean | undefined
  discussion: boolean
  now: string
}

/** What the merge preflight verified, ready for the merge itself to execute. */
interface MergePreflight {
  state: TaskState
  pr: PullRequestState
  worktree: WorktreeState
  forge: Forge
  callOptions: ForgeCallOptions
  headSHA: string
  baseBranch: string
  now: string
}

export interface TaskCallContext {
  sessionID?: string
  agent?: string
}

export interface StartInput {
  issue?: string
  issues?: string[]
  create?: CreateIssueInput
  branch?: string
  repos?: string[]
}

export interface StartContext {
  sessionID: string
  agent: string
}

export interface PlanInput {
  plan: string
  repos?: string[]
  todos?: ReadonlyArray<string | AddTodoInput>
}

/** Input for adding or updating a first-class task todo item. */
export interface TodoInput {
  action: string
  id?: string
  title?: string
  source?: string
  kind?: string
  status?: string
  evidence?: string
  blockedBy?: string
}

/** Input for saving a durable note into task state. */
export interface NoteInput {
  note: string
}

/** Input for saving an optional note and triggering deterministic truncation. */
export interface CheckpointInput {
  note?: string
}

export interface OpenPullRequestInput {
  title: string
  body: string
  repo?: string
  todoIds?: string[]
}

export interface ReviewInput {
  verdict: string
  findings?: string
  followups?: string[]
}

/** Input for finishing a task and closing its issue. */
export interface FinishInput {
  report?: string
}

export interface ReviewContext {
  sessionID: string
  agent: string
}

function resolveIssueForge(options: HarnessOptions, host: string): string {
  if (host === GITHUB_HOSTNAME) return FORGE_GITHUB
  const giteaHosts = options.task.giteaHosts.map((value) => value.toLowerCase())
  if (giteaHosts.includes(host)) return FORGE_GITEA
  if (options.task.forge !== FORGE_AUTO && options.task.forge !== FORGE_LOCAL) {
    return options.task.forge
  }
  throw new HarnessError(`cannot determine the forge for host ${host}; add it to task.giteaHosts`)
}

async function resolveRepoSpecs(
  options: HarnessOptions,
  runner: CommandRunner,
  workspaceRoot: string,
  repoPaths: readonly string[],
): Promise<RepoSpec[]> {
  const specs: RepoSpec[] = []
  const seen = new Set<string>()
  for (const repoPath of repoPaths) {
    const directory = resolve(workspaceRoot, repoPath)
    const sourceRepo = await getRepositoryRoot(runner, options.binaries, directory)
    if (seen.has(sourceRepo)) continue
    seen.add(sourceRepo)
    const remoteUrl = await getRemoteUrl(runner, options.binaries, sourceRepo)
    const forge =
      options.task.forge === FORGE_AUTO
        ? detectForge(remoteUrl, options.task.giteaHosts)
        : options.task.forge
    const parsed = remoteUrl === undefined ? undefined : parseRemoteRepo(remoteUrl)
    if (forge !== FORGE_LOCAL && !parsed) {
      throw new HarnessError(
        `repository ${sourceRepo} has no origin remote recognised for forge ${forge}; add an origin remote or set task.forge to "local"`,
      )
    }
    specs.push({ sourceRepo, remoteUrl, repoLabel: parsed?.label ?? basename(sourceRepo), forge })
  }
  if (specs.length === 0) throw new HarnessError("task needs at least one repository")
  return specs
}

async function resolveIssueTarget(
  options: HarnessOptions,
  runner: CommandRunner,
  workspaceRoot: string,
  specs: readonly RepoSpec[],
  inputIssue: string | undefined,
  now: string,
): Promise<IssueTarget> {
  const issueInput = inputIssue?.trim()
  const parsed = issueInput ? parseTaskRef(issueInput) : undefined
  const matchedSpec = parsed ? specs.find((spec) => spec.repoLabel === parsed.repo) : undefined
  const primary = specs[0]
  const issueForge = parsed?.host
    ? resolveIssueForge(options, parsed.host)
    : (matchedSpec?.forge ?? primary.forge)
  if (issueForge === FORGE_LOCAL) {
    if (parsed && issueInput) {
      return {
        taskRef: `${parsed.repo}#${parsed.number}`,
        issueForge,
        issueCwd: (matchedSpec ?? primary).sourceRepo,
        issueNumber: parsed.number,
        issueTitle: "",
      }
    }
    return {
      taskRef: issueInput && issueInput.length > 0 ? issueInput : "local",
      issueForge,
      issueCwd: primary.sourceRepo,
      issueTitle: "",
    }
  }
  if (!issueInput) {
    throw new HarnessError(`task issue is required for forge ${issueForge}; pass owner/repo#N or an issue URL`)
  }
  if (!parsed) throw new HarnessError(`invalid task reference: ${issueInput}; expected owner/repo#N or an issue URL`)
  const sameForgeSpec = specs.find((spec) => spec.forge === issueForge)
  const issueCwd = (matchedSpec?.forge === issueForge ? matchedSpec : sameForgeSpec)?.sourceRepo ?? workspaceRoot
  const taskRef = `${parsed.repo}#${parsed.number}`
  const forge = createForge(issueForge, runner)
  const issue = await forge.viewIssue(issueInput, {
    cwd: issueCwd,
    binaries: options.binaries,
  })
  if (issue.state !== "open") {
    throw new HarnessError(`task issue ${taskRef} is ${issue.state || "unknown"}; expected an open issue`)
  }
  const issueUrl =
    parsed.url ?? (issueForge === FORGE_GITHUB ? `https://${GITHUB_HOSTNAME}/${parsed.repo}/issues/${parsed.number}` : undefined)
  return {
    taskRef,
    issueForge,
    issueCwd,
    ...(issueUrl ? { issueUrl } : {}),
    issueNumber: parsed.number,
    issueTitle: issue.title,
    issueSnapshot: buildIssueSnapshot(issue.title, issue.body, issue.author, now),
  }
}

function resolveBranch(inputBranch: string | undefined, issue: IssueTarget): string {
  if (inputBranch !== undefined) {
    if (!isValidBranchName(inputBranch)) throw new HarnessError(`invalid branch name: ${inputBranch}`)
    return inputBranch
  }
  if (issue.issueNumber === undefined) {
    throw new HarnessError("branch is required when the task has no issue number")
  }
  const branch = deriveBranchName(issue.issueNumber, issue.issueTitle)
  if (!isValidBranchName(branch)) throw new HarnessError(`derived branch name is invalid: ${branch}`)
  return branch
}

/** Reports whether an agent name is a discussion (read-only) agent, ignoring case and padding. */
export function isDiscussionAgent(agent: string | undefined, discussionAgents: readonly string[]): boolean {
  if (!agent) return false
  const normalized = agent.trim().toLowerCase()
  return discussionAgents.some((candidate) => candidate.trim().toLowerCase() === normalized)
}

function issueIdentityKey(issueForge: string, taskRef: string): string {
  return `${issueForge}:${taskRef}`
}

function normalizeChecklistKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ")
}

function formatCreateRecoveryError(
  ref: string,
  url: string | undefined,
  error: unknown,
): HarnessError {
  const detail = error instanceof Error ? error.message : String(error)
  const location = url ? `${ref} (${url})` : ref
  return new HarnessError(
    `created issue ${location}, but task setup failed (${detail}); resume with issue "${ref}" instead of create to avoid duplicate issues`,
  )
}

function buildIssueSnapshot(title: string, body: string, author: string, now: string): IssueSnapshot {
  return { title, body, author, hash: computeSpecHash(title, body), capturedAt: now }
}

function collectMissingChecklistItems(
  existingTodos: readonly TaskTodo[] | undefined,
  snapshots: ReadonlyArray<IssueSnapshot | undefined>,
): string[] {
  const seen = new Set((existingTodos ?? []).map((todo) => normalizeChecklistKey(todo.title)))
  const items: string[] = []
  for (const snapshot of snapshots) {
    if (!snapshot) continue
    for (const item of getUncheckedChecklistItems(snapshot.body)) {
      const normalized = normalizeChecklistKey(item)
      if (normalized.length === 0 || seen.has(normalized)) continue
      seen.add(normalized)
      items.push(item.trim())
    }
  }
  return items
}

function seedTodosFromSnapshots(snapshots: ReadonlyArray<IssueSnapshot | undefined>): TaskTodo[] {
  return collectMissingChecklistItems(undefined, snapshots).map((title, index) => ({
    id: `${TODO_ID_PREFIX}${index + 1}`,
    title,
    status: TODO_STATUS_PENDING,
    source: TODO_SOURCE_ISSUE,
    kind: TODO_KIND_IMPL,
  }))
}

function appendMissingSnapshotTodos(
  state: TaskState,
  snapshots: ReadonlyArray<IssueSnapshot | undefined>,
  now: string,
): TaskState {
  let next = state
  for (const title of collectMissingChecklistItems(state.todos, snapshots)) {
    next = applyTodoAdd(next, { title, source: TODO_SOURCE_ISSUE, kind: TODO_KIND_IMPL }, now)
  }
  return next
}

function mergeRelatedIssues(
  existing: readonly RelatedIssueState[] | undefined,
  incoming: readonly RelatedIssueState[],
  primaryForge: string,
  primaryTaskRef: string,
): { merged: RelatedIssueState[] | undefined; added: RelatedIssueState[] } {
  const merged: RelatedIssueState[] = []
  const added: RelatedIssueState[] = []
  const seen = new Set<string>([issueIdentityKey(primaryForge, primaryTaskRef)])
  for (const issue of existing ?? []) {
    const key = issueIdentityKey(issue.issueForge, issue.taskRef)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(issue)
  }
  for (const issue of incoming) {
    const key = issueIdentityKey(issue.issueForge, issue.taskRef)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(issue)
    added.push(issue)
  }
  return { merged: merged.length > 0 ? merged : undefined, added }
}

function normalizePlanTodos(todos: PlanInput["todos"]): AddTodoInput[] {
  if (!todos) return []
  return todos.map((item) =>
    typeof item === "string"
      ? { title: item, source: TODO_SOURCE_PLAN, kind: TODO_KIND_IMPL }
      : { ...item, source: item.source ?? TODO_SOURCE_PLAN },
  )
}

function toWorktreeStates(created: ReadonlyArray<{ spec: RepoSpec; path: string }>): WorktreeState[] {
  return created.map(({ spec, path }) => ({
    repo: spec.repoLabel,
    path,
    sourceRepo: spec.sourceRepo,
    forge: spec.forge,
  }))
}

function formatFinishReport(state: TaskState): string {
  const lines = [`Completed task ${state.taskRef} on branch \`${state.branch}\`.`]
  if (state.relatedIssues && state.relatedIssues.length > 0) {
    lines.push(`Related issues: ${state.relatedIssues.map((issue) => issue.taskRef).join(", ")}`)
  }
  const mergedPrs = state.pullRequests.filter((pr) => pr.state === "merged")
  if (mergedPrs.length > 0) {
    lines.push("", "### Merged Pull Requests")
    for (const pr of mergedPrs) {
      lines.push(`- ${pr.key}${pr.url ? ` (${pr.url})` : ""} at \`${pr.headSHA.slice(0, 12)}\``)
    }
  }
  const todos = state.todos ?? []
  if (todos.length > 0) {
    lines.push("", "### Completed Todos")
    for (const todo of todos) {
      lines.push(`- [x] ${todo.id}: ${todo.title}${todo.evidence ? ` — ${todo.evidence}` : ""}`)
    }
  }
  return lines.join("\n")
}

function formatTaskSummary(state: TaskState): string {
  const lines = [
    `Task: ${state.taskRef} (issue forge: ${state.issueForge})`,
    `Stage: ${state.stage}`,
    `Branch: ${state.branch}`,
    `Manual oversight: ${state.manualMode ? "on" : "off"}`,
  ]
  if (state.relatedIssues && state.relatedIssues.length > 0) {
    lines.push(`Related issues: ${state.relatedIssues.map((issue) => issue.taskRef).join(", ")}`)
  }
  if (state.worktrees.length === 0) {
    lines.push("Worktrees: none (created at plan)")
  } else {
    for (const worktree of state.worktrees) {
      lines.push(`Worktree: ${worktree.repo} [${worktree.forge}] ${worktree.path}`)
    }
  }
  lines.push(`Plan: ${state.plan === undefined ? "missing" : "recorded"}`)
  const todos = state.todos ?? []
  if (todos.length > 0) {
    const open = getOpenTodos(state)
    const stubHint = hasPendingStubTodos(state) ? " [stub PR pending]" : ""
    lines.push(`Todos: ${todos.length - open.length}/${todos.length} done${stubHint}`)
    for (const todo of todos) {
      const kindTag = todo.kind === TODO_KIND_STUB ? " [stub]" : ""
      lines.push(`  - ${todo.id}${kindTag} [${todo.status}] ${todo.title}`)
    }
  }
  if (state.notes && state.notes.length > 0) {
    lines.push(`Notes: ${state.notes.length} recorded`)
  }
  if (state.pullRequests.length === 0) {
    lines.push("Pull requests: none")
  } else {
    for (const pr of state.pullRequests) {
      const review = pr.review
        ? `${pr.review.verdict} by ${pr.review.reviewer}${pr.review.family ? ` (${pr.review.family})` : ""} at ${pr.review.sha.slice(0, 12)}`
        : "no review"
      lines.push(
        `Pull request: ${pr.repo}#${pr.number} [${pr.forge}, ${pr.state}] head ${pr.headSHA.slice(0, 12)} (${review}) ${pr.url}`.trim(),
      )
    }
  }
  lines.push(`Next: ${getNextStep(state)}`)
  return lines.join("\n")
}

function findTargetWorktree(state: TaskState, repo: string | undefined, workspaceRoot: string): WorktreeState {
  if (state.worktrees.length === 0) {
    throw new HarnessError(
      `task ${state.taskRef} has no worktrees; call ${fullToolName(TOOL_NAMES.taskPlan)} first`,
    )
  }
  if (repo === undefined) return state.worktrees[0]
  const resolved = resolve(workspaceRoot, repo)
  const worktree = state.worktrees.find(
    (candidate) =>
      candidate.repo === repo ||
      candidate.path === resolved ||
      candidate.sourceRepo === resolved ||
      basename(candidate.sourceRepo) === repo,
  )
  if (!worktree) {
    const available = state.worktrees.map((candidate) => `${candidate.repo} (${candidate.path})`).join(", ")
    throw new HarnessError(`no task worktree matches ${repo}; worktrees: ${available}`)
  }
  return worktree
}

function requireWorktreeForPullRequest(state: TaskState, pr: PullRequestState): WorktreeState {
  const worktree = state.worktrees.find((candidate) => candidate.path === pr.worktreePath)
  if (!worktree) {
    throw new HarnessError(`worktree ${pr.worktreePath} is no longer part of task ${state.taskRef}`)
  }
  return worktree
}

/** Rejects a start call whose input is inconsistent or whose session already has an active task. */
function assertCanStart(input: StartInput, existing: TaskState | undefined): void {
  if (input.create !== undefined && (input.issue !== undefined || input.issues !== undefined)) {
    throw new HarnessError("cannot combine create with issue or issues")
  }
  if (input.issues !== undefined && input.issues.length === 0) {
    throw new HarnessError("issues must contain at least one issue reference")
  }
  if (input.branch !== undefined && !isValidBranchName(input.branch)) {
    throw new HarnessError(`invalid branch name: ${input.branch}`)
  }
  if (existing && existing.stage !== STAGE_FINISHED) {
    throw new HarnessError(
      `task ${existing.taskRef} is still active in stage ${existing.stage}; call ${fullToolName(TOOL_NAMES.taskFinish)} before starting another`,
    )
  }
}

/** Rejects a review whose family cannot be proven different from the implementer's. */
function assertReviewerIndependent(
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

/** Issue references for a pull request body: bare refs only for issues on both the task and PR forges. */
function getRelatedIssueReferences(state: TaskState, worktree: WorktreeState): string[] | undefined {
  return state.relatedIssues?.map((issue) =>
    issue.issueForge !== state.issueForge ||
    issue.issueForge !== worktree.forge ||
    issue.taskRef === state.taskRef
      ? (issue.issueUrl ?? `${issue.issueForge}:${issue.taskRef}`)
      : issue.taskRef,
  )
}

/** Deterministic task workflow: stage transitions, worktree management, forge calls, and merge preflight. */
export class TaskService {
  private readonly options: HarnessOptions
  private readonly runner: CommandRunner
  private readonly store: TaskStore
  private readonly workspaceRoot: string
  private readonly getSessionFamily?: (sessionID: string) => string | undefined | Promise<string | undefined>
  private readonly getParentSessionID?: (sessionID: string) => Promise<string | undefined>
  private readonly getForgeAuthor?: (forge: string, cwd: string) => string | undefined | Promise<string | undefined>
  private readonly compactSession?: (sessionID: string) => Promise<void>
  private readonly now: () => string

  constructor(deps: TaskServiceDeps) {
    this.options = deps.options
    this.runner = deps.runner
    this.store = deps.store
    this.workspaceRoot = deps.workspaceRoot
    this.getSessionFamily = deps.getSessionFamily
    this.getParentSessionID = deps.getParentSessionID
    this.getForgeAuthor = deps.getForgeAuthor
    this.compactSession = deps.compactSession
    this.now = deps.now ?? (() => new Date().toISOString())
  }

  async loadState(sessionID?: string): Promise<TaskState | undefined> {
    return (await this.loadResolved(sessionID))?.state
  }

  /** Voids an approval after an edit tool touches the task worktree. */
  async invalidateApprovalOnEdit(sessionID?: string): Promise<void> {
    const resolved = await this.loadResolved(sessionID)
    if (!resolved || resolved.state.stage !== STAGE_APPROVED) return
    const updated = applyEdit(resolved.state, this.now())
    if (updated !== resolved.state) await this.store.save(updated, resolved.sessionID)
  }

  async start(input: StartInput, context: StartContext): Promise<string> {
    const existing = await this.store.load(context.sessionID)
    assertCanStart(input, existing)
    const repoPaths = input.repos ?? ["."]
    if (repoPaths.length === 0) throw new HarnessError("task needs at least one repository")
    const specs = await resolveRepoSpecs(this.options, this.runner, this.workspaceRoot, repoPaths)
    const now = this.now()
    const sessionManualMode = await this.store.loadManualMode(context.sessionID)
    const discussion = isDiscussionAgent(context.agent, this.options.task.discussionAgents)
    const family = discussion ? undefined : await this.resolveFamily(context.agent, context.sessionID)
    const { primary: issue, related, created } = await this.resolveStartIssues(input, specs, now)
    const inputs: StartInputs = {
      input,
      context,
      specs,
      issue,
      related,
      created,
      family,
      sessionManualMode,
      discussion,
      now,
    }
    const hydrated = created ? undefined : await this.hydrateFromIssue(issue)
    if (hydrated) return this.resumeHydratedTask(inputs, hydrated)
    return this.createFreshTask(inputs)
  }

  async plan(input: PlanInput, context?: TaskCallContext): Promise<string> {
    this.assertExecutionMode(context?.agent, "record a plan")
    const resolved = await this.requireResolved(context?.sessionID)
    const state = resolved.state
    if (state.stage !== STAGE_STARTED && state.stage !== STAGE_PLANNED) {
      throw new HarnessError(
        `cannot record a plan in stage ${state.stage}; expected ${STAGE_STARTED} or ${STAGE_PLANNED}`,
      )
    }
    const trimmedPlan = input.plan.trim()
    if (trimmedPlan.length === 0) throw new HarnessError("plan must not be empty")
    if (input.repos !== undefined && input.repos.length === 0) {
      throw new HarnessError("task plan requires at least one repository")
    }
    const planTodos = normalizePlanTodos(input.todos)
    const targetRepoPaths =
      input.repos !== undefined
        ? input.repos
        : state.worktrees.length === 0
          ? (state.plannedRepos ?? [state.issueCwd || "."])
          : []
    const specs =
      targetRepoPaths.length > 0
        ? await resolveRepoSpecs(this.options, this.runner, this.workspaceRoot, targetRepoPaths)
        : []
    const existingSources = new Set(state.worktrees.map((worktree) => worktree.sourceRepo))
    const missingSpecs = specs.filter((spec) => !existingSources.has(spec.sourceRepo))
    const now = this.now()
    const previewWorktrees = toWorktreeStates(
      missingSpecs.map((spec) => ({ spec, path: this.resolveWorktreePath(spec, state.branch) })),
    )
    // Validate plan text, todos, stub-PR gate, and build family before mutating git worktrees.
    applyReplan(state, trimmedPlan, previewWorktrees, planTodos, now)
    const buildFamily =
      state.implementerFamily === undefined && context?.agent && context?.sessionID
        ? await this.resolveFamily(context.agent, context.sessionID)
        : undefined
    const created =
      missingSpecs.length > 0 ? await this.createWorktrees(missingSpecs, state.branch) : []
    let remoteSynced = false
    try {
      const replanned = applyReplan(state, trimmedPlan, toWorktreeStates(created), planTodos, now)
      const updated: TaskState =
        buildFamily !== undefined ? { ...replanned, implementerFamily: buildFamily } : replanned
      remoteSynced = await this.postPlanComment(state, updated, input.plan)
      await this.store.save(updated, resolved.sessionID)
      return formatTaskSummary(updated)
    } catch (error) {
      // Keep worktrees once remote durable state references them so a fresh session hydrates intact paths.
      if (!remoteSynced) await this.rollbackWorktrees(created, state.branch)
      throw error
    }
  }

  async openPullRequest(input: OpenPullRequestInput, context?: TaskCallContext): Promise<string> {
    this.assertExecutionMode(context?.agent, "open a pull request")
    const resolved = await this.requireResolved(context?.sessionID)
    const state = resolved.state
    assertCanOpenPullRequest(state)
    const title = input.title.trim()
    if (title.length === 0) throw new HarnessError("pull request title must not be empty")
    const worktree = findTargetWorktree(state, input.repo, this.workspaceRoot)
    const now = this.now()
    const { headSHA: localHead, todoIds } = await this.loadPullRequestPreview(
      state,
      title,
      worktree,
      input.todoIds,
      now,
    )

    const relatedRefs = getRelatedIssueReferences(state, worktree)
    const body = formatPullRequestBody(input.body, state.taskRef, relatedRefs)
    const { number, url, headSHA } = await this.createRemotePullRequest(state, worktree, title, body, localHead)
    const key = `${worktree.repo}#${number}`
    const pullRequest: PullRequestState = {
      key,
      number,
      url,
      forge: worktree.forge,
      repo: worktree.repo,
      worktreePath: worktree.path,
      title,
      headSHA,
      state: "open",
      ...(todoIds !== undefined ? { todoIds } : {}),
    }
    const updated = applyOpenedPullRequest(state, pullRequest, now)
    await this.store.save(updated, resolved.sessionID)
    await this.syncStateComment(updated)
    return formatTaskSummary(updated)
  }

  async review(input: ReviewInput, context: ReviewContext): Promise<string> {
    this.assertExecutionMode(context.agent, "review a pull request")
    const resolved = await this.requireResolved(context.sessionID)
    const state = resolved.state
    const pr = getReviewablePullRequest(state)
    if (input.verdict !== VERDICT_APPROVE && input.verdict !== VERDICT_CHANGES) {
      throw new HarnessError(`unknown review verdict: ${input.verdict}; expected ${VERDICT_APPROVE} or ${VERDICT_CHANGES}`)
    }
    const findings = (input.findings ?? "").trim()
    if (input.verdict === VERDICT_CHANGES && findings.length === 0) {
      throw new HarnessError("a changes verdict needs findings")
    }
    const followups = (input.followups ?? []).map((item) => {
      const trimmed = item.trim()
      if (trimmed.length === 0) throw new HarnessError("review followup must not be empty")
      return trimmed
    })
    const worktree = requireWorktreeForPullRequest(state, pr)
    const binaries = this.options.binaries
    const forge = createForge(pr.forge, this.runner)
    const { headSHA } = await this.loadOpenPullRequest(pr, forge, worktree)
    const family = await this.resolveFamily(context.agent, context.sessionID)
    const implementerFamily = state.implementerFamily
    assertReviewerIndependent(this.options.task.requireReview, implementerFamily, family)
    const liveIssue = state.issueSnapshot ? await this.loadLiveIssue(state) : undefined
    const liveRelated = await this.loadLiveRelatedIssues(state)
    const now = this.now()
    const synced = applyPullRequestHead(state, pr.key, headSHA, now)
    const review: ReviewState = {
      sha: headSHA,
      reviewer: context.agent,
      family,
      verdict: input.verdict as Verdict,
      findings: findings.length > 0 ? findings : undefined,
    }
    let updated = applyReview(synced, review, now)
    for (const followup of followups) {
      updated = applyTodoAdd(updated, { title: followup, source: TODO_SOURCE_REVIEW }, now)
    }
    const comment = formatReviewComment({
      sha: headSHA,
      verdict: input.verdict,
      findings: findings.length > 0 ? findings : undefined,
    })
    if (pr.forge !== FORGE_LOCAL) {
      await forge.commentPullRequest(pr.number, comment, {
        cwd: pr.worktreePath,
        binaries,
      })
    }
    await this.store.save(updated, resolved.sessionID)
    await this.syncStateComment(updated)
    return this.formatTaskWithSnapshot(updated, liveIssue, liveRelated)
  }

  async merge(context?: TaskCallContext): Promise<string> {
    this.assertExecutionMode(context?.agent, "merge a pull request")
    const resolved = await this.requireResolved(context?.sessionID)
    const { state, pr, worktree, forge, callOptions, headSHA, baseBranch, now } = await this.runMergePreflight(
      resolved,
      context,
    )
    if (pr.forge === FORGE_LOCAL) {
      await this.mergeLocalBranch(worktree, headSHA, baseBranch)
    } else {
      await forge.mergePullRequest(
        {
          number: pr.number,
          sha: headSHA,
          method: this.options.task.mergeMethod,
          deleteBranch: this.options.task.deleteBranchOnMerge,
        },
        callOptions,
      )
      const merged = await forge.viewPullRequest(pr.number, callOptions)
      if (merged.state !== "merged") {
        throw new HarnessError(
          `merge not complete: pull request ${pr.repo}#${pr.number} is ${merged.state}`,
        )
      }
    }
    const updated = applyMerged(state, pr.key, now)
    await this.store.save(updated, resolved.sessionID)
    await this.syncStateComment(updated)
    if (
      (this.options.task.autoCompact || this.options.task.deterministicTruncation) &&
      context?.sessionID &&
      this.compactSession
    ) {
      await this.compactSession(context.sessionID)
    }
    return formatTaskSummary(updated)
  }

  async finish(context?: TaskCallContext, input?: FinishInput): Promise<string> {
    this.assertExecutionMode(context?.agent, "finish a task")
    const resolved = await this.requireResolved(context?.sessionID)
    const state = resolved.state
    assertCanFinish(state)
    const explicitReport = input?.report?.trim()
    if (input?.report !== undefined && !explicitReport) {
      throw new HarnessError("finish report must not be empty")
    }
    const liveIssues = await this.checkIssueForFinish(state)
    const { leftovers, preservedBranches } = await this.removeFinishedWorktrees(state)
    const updated = applyFinished(state, this.now())
    // Close related issues first and primary last before marking remote state finished,
    // so any secondary close failure leaves the primary issue open for fresh-session recovery.
    if (this.options.task.closeIssueOnFinish) {
      await this.closeFinishedIssues(updated, liveIssues, explicitReport ?? formatFinishReport(updated))
    }
    await this.syncStateComment(updated)
    await this.store.save(updated, resolved.sessionID)
    const lines = [formatTaskSummary(updated)]
    if (leftovers.length > 0) lines.push(`Left behind dirty worktrees: ${leftovers.join(", ")}`)
    if (preservedBranches.length > 0) {
      lines.push(`Preserved local branches with unmerged commits: ${preservedBranches.join(", ")}`)
    }
    return lines.join("\n")
  }

  async status(context?: TaskCallContext): Promise<string> {
    const state = await this.loadState(context?.sessionID)
    if (!state) return `No active task. Start one with ${fullToolName(TOOL_NAMES.taskStart)}.`
    const hasRelatedSnapshot =
      state.relatedIssues?.some((issue) => issue.issueSnapshot !== undefined) ?? false
    if ((!state.issueSnapshot && !hasRelatedSnapshot) || state.stage === STAGE_FINISHED) {
      return formatTaskSummary(state)
    }
    const liveIssue = state.issueSnapshot ? await this.loadLiveIssue(state) : undefined
    const liveRelated = await this.loadLiveRelatedIssues(state)
    return this.formatTaskWithSnapshot(state, liveIssue, liveRelated)
  }

  /** Adds a new todo or advances an existing todo's status. */
  async todo(input: TodoInput, context?: TaskCallContext): Promise<string> {
    const resolved = await this.requireResolved(context?.sessionID)
    const now = this.now()
    let updated: TaskState
    if (input.action === TODO_ACTION_ADD) {
      if (input.title === undefined) throw new HarnessError("todo title is required for add")
      updated = applyTodoAdd(
        resolved.state,
        {
          title: input.title,
          source: input.source as TodoSource | undefined,
          kind: input.kind as TodoKind | undefined,
          status: input.status as TodoStatus | undefined,
          blockedBy: input.blockedBy,
        },
        now,
      )
    } else if (input.action === TODO_ACTION_UPDATE) {
      if (input.id === undefined) throw new HarnessError("todo id is required for update")
      if (input.status === undefined) throw new HarnessError("todo status is required for update")
      updated = applyTodoUpdate(
        resolved.state,
        {
          id: input.id,
          status: input.status as TodoStatus,
          evidence: input.evidence,
          blockedBy: input.blockedBy,
        },
        now,
      )
    } else {
      throw new HarnessError(
        `unknown todo action: ${input.action}; expected ${TODO_ACTION_ADD} or ${TODO_ACTION_UPDATE}`,
      )
    }
    await this.store.save(updated, resolved.sessionID)
    await this.syncStateComment(updated)
    return formatTaskSummary(updated)
  }

  /** Appends a durable agent note to task state and syncs the issue state comment. */
  async note(input: NoteInput, context?: TaskCallContext): Promise<string> {
    const resolved = await this.requireResolved(context?.sessionID)
    const updated = applyNote(resolved.state, input.note, this.now())
    await this.store.save(updated, resolved.sessionID)
    await this.syncStateComment(updated)
    return formatTaskSummary(updated)
  }

  /** Persists an optional note and triggers deterministic context truncation. */
  async checkpoint(input: CheckpointInput, context?: TaskCallContext): Promise<string> {
    const resolved = await this.requireResolved(context?.sessionID)
    let state = resolved.state
    if (input.note !== undefined) {
      state = applyNote(state, input.note, this.now())
      await this.store.save(state, resolved.sessionID)
    }
    await this.syncStateComment(state)
    if (context?.sessionID && this.compactSession) {
      await this.compactSession(context.sessionID)
    }
    return formatTaskSummary(state)
  }

  /** Sets manual oversight mode on the active session and task state. */
  async setManualMode(enabled: boolean, sessionID: string): Promise<string> {
    await this.store.saveManualMode(sessionID, enabled)
    const resolved = await this.loadResolved(sessionID)
    if (resolved && resolved.state.stage !== STAGE_FINISHED) {
      const updated = applyManualMode(resolved.state, enabled, this.now())
      await this.store.save(updated, resolved.sessionID)
      await this.syncStateComment(updated)
      return `Manual oversight mode is now ${enabled ? "on" : "off"}.\n${formatTaskSummary(updated)}`
    }
    return `Manual oversight mode is now ${enabled ? "on" : "off"}.`
  }

  /** Reports whether manual oversight mode is active for the given session. */
  async isManualMode(sessionID: string): Promise<boolean> {
    const stored = await this.store.loadManualMode(sessionID)
    if (stored !== undefined) return stored
    return (await this.loadState(sessionID))?.manualMode ?? false
  }

  private formatTaskWithSnapshot(
    state: TaskState,
    liveIssue?: ForgeIssue,
    liveRelated?: ReadonlyMap<string, ForgeIssue>,
  ): string {
    const sections = [formatTaskSummary(state)]
    if (state.issueSnapshot) {
      sections.push(formatIssueSnapshotSection(state.issueSnapshot, liveIssue))
    }
    for (const related of state.relatedIssues ?? []) {
      if (!related.issueSnapshot) continue
      const live = liveRelated?.get(issueIdentityKey(related.issueForge, related.taskRef))
      sections.push(
        `### Related Issue: ${related.taskRef}\n${formatIssueSnapshotSection(related.issueSnapshot, live)}`,
      )
    }
    return sections.join("\n\n")
  }

  private async resolveStartIssues(
    input: StartInput,
    specs: readonly RepoSpec[],
    now: string,
  ): Promise<{ primary: IssueTarget; related: RelatedIssueState[]; created: boolean }> {
    if (input.create !== undefined) {
      return { primary: await this.createPrimaryIssue(input.create, specs[0], input.branch, now), related: [], created: true }
    }
    const rawInputs: Array<string | undefined> = []
    if (input.issue !== undefined) rawInputs.push(input.issue)
    for (const ref of input.issues ?? []) {
      if (ref.trim().length === 0) throw new HarnessError("issue reference must not be empty")
      rawInputs.push(ref)
    }
    if (rawInputs.length === 0) rawInputs.push(undefined)
    const targets: IssueTarget[] = []
    const seen = new Set<string>()
    for (const raw of rawInputs) {
      const target = await resolveIssueTarget(this.options, this.runner, this.workspaceRoot, specs, raw, now)
      const key = issueIdentityKey(target.issueForge, target.taskRef)
      if (seen.has(key)) continue
      seen.add(key)
      targets.push(target)
    }
    const [primary, ...rest] = targets
    const related: RelatedIssueState[] = rest.map((target) => ({
      taskRef: target.taskRef,
      issueForge: target.issueForge,
      issueCwd: target.issueCwd,
      ...(target.issueUrl ? { issueUrl: target.issueUrl } : {}),
      ...(target.issueSnapshot ? { issueSnapshot: target.issueSnapshot } : {}),
    }))
    return { primary, related, created: false }
  }

  private async createPrimaryIssue(
    input: CreateIssueInput,
    primarySpec: RepoSpec,
    branch: string | undefined,
    now: string,
  ): Promise<IssueTarget> {
    const title = input.title.trim()
    if (title.length === 0) throw new HarnessError("issue title must not be empty")
    if (input.body.trim().length === 0) throw new HarnessError("issue body must not be empty")
    if (primarySpec.forge === FORGE_LOCAL && branch === undefined) {
      throw new HarnessError("branch is required when the task has no issue number")
    }
    const forge = createForge(primarySpec.forge, this.runner)
    const callOptions: ForgeCallOptions = {
      cwd: primarySpec.sourceRepo,
      binaries: this.options.binaries,
    }
    const created = await forge.createIssue(
      { title, body: input.body, labels: input.labels },
      callOptions,
    )
    if (primarySpec.forge === FORGE_LOCAL) {
      return {
        taskRef: created.ref,
        issueForge: primarySpec.forge,
        issueCwd: primarySpec.sourceRepo,
        issueTitle: title,
        issueSnapshot: buildIssueSnapshot(title, input.body, "", now),
      }
    }
    let viewed: ForgeIssue
    try {
      viewed = await forge.viewIssue(created.ref, callOptions)
    } catch (error) {
      throw formatCreateRecoveryError(created.ref, created.url, error)
    }
    return {
      taskRef: created.ref,
      issueForge: primarySpec.forge,
      issueCwd: primarySpec.sourceRepo,
      issueNumber: created.number,
      issueTitle: viewed.title,
      issueUrl: created.url,
      issueSnapshot: buildIssueSnapshot(viewed.title, viewed.body, viewed.author, now),
    }
  }

  private async loadOpenPullRequest(
    pr: PullRequestState,
    forge: Forge,
    worktree: WorktreeState,
  ): Promise<{ headSHA: string; pull?: ForgePullRequest }> {
    let headSHA: string
    let pull: ForgePullRequest | undefined
    if (pr.forge === FORGE_LOCAL) {
      headSHA = await getHeadSha(this.runner, this.options.binaries, worktree.path)
    } else {
      pull = await forge.viewPullRequest(pr.number, {
        cwd: pr.worktreePath,
        binaries: this.options.binaries,
      })
      if (pull.state !== "open") {
        throw new HarnessError(`pull request ${pr.repo}#${pr.number} is ${pull.state}; expected open`)
      }
      headSHA = pull.headSHA
    }
    if (!SHA_PATTERN.test(headSHA)) {
      throw new HarnessError(`pull request ${pr.repo}#${pr.number} has no full head commit: ${headSHA}`)
    }
    return { headSHA, pull }
  }

  private resolveBaseBranch(pr: PullRequestState, pull: ForgePullRequest | undefined): string {
    const baseBranch = pull?.baseBranch ?? this.options.task.baseBranch
    if (!isValidBranchName(baseBranch)) {
      throw new HarnessError(
        `pull request ${pr.repo}#${pr.number} has invalid base branch: ${baseBranch || "missing"}`,
      )
    }
    return baseBranch
  }

  private async mergeLocalBranch(
    worktree: WorktreeState,
    headSHA: string,
    baseBranch: string,
  ): Promise<void> {
    const binaries = this.options.binaries
    if (!(await isWorktreeClean(this.runner, binaries, worktree.sourceRepo))) {
      throw new HarnessError(
        `merge refused: source repository ${worktree.sourceRepo} has uncommitted changes`,
      )
    }
    const current = await getCurrentBranch(this.runner, binaries, worktree.sourceRepo)
    if (current !== baseBranch) {
      throw new HarnessError(
        `merge refused: source repository ${worktree.sourceRepo} is on ${current || "a detached HEAD"}; checkout ${baseBranch} first`,
      )
    }
    await mergeFastForward(this.runner, binaries, worktree.sourceRepo, headSHA)
    if (!(await isAncestor(this.runner, binaries, worktree.sourceRepo, headSHA, baseBranch))) {
      throw new HarnessError(
        `merge not complete: ${headSHA} is not reachable from ${baseBranch} in ${worktree.sourceRepo}`,
      )
    }
  }

  private async isBranchMerged(
    state: TaskState,
    worktree: WorktreeState,
    branchSha: string,
  ): Promise<boolean> {
    const mergedRemote = state.pullRequests.some(
      (candidate) =>
        candidate.forge !== FORGE_LOCAL &&
        candidate.worktreePath === worktree.path &&
        candidate.state === "merged" &&
        candidate.headSHA === branchSha,
    )
    if (mergedRemote) return true
    const binaries = this.options.binaries
    const hasOrigin =
      worktree.forge !== FORGE_LOCAL &&
      (await getRemoteUrl(this.runner, binaries, worktree.sourceRepo)) !== undefined
    const baseRef = getBaseRef(hasOrigin, this.options.task.baseBranch)
    return isAncestor(this.runner, binaries, worktree.sourceRepo, branchSha, baseRef)
  }

  private async resolveFamily(agent: string, sessionID: string): Promise<string | undefined> {
    const live = await this.getSessionFamily?.(sessionID)
    const configured = this.options.reviewers.agents[agent]
    const family = live ?? configured
    const normalized = family?.trim().toLowerCase()
    return normalized && normalized.length > 0 ? normalized : undefined
  }

  private async loadResolved(sessionID?: string): Promise<ResolvedTask | undefined> {
    if (sessionID !== undefined) {
      return this.store.resolve(sessionID, this.getParentSessionID)
    }
    const state = await this.store.load()
    return state ? { state } : undefined
  }

  private async requireResolved(sessionID?: string): Promise<ResolvedTask> {
    const resolved = await this.loadResolved(sessionID)
    if (!resolved) {
      throw new HarnessError(`no active task: call ${fullToolName(TOOL_NAMES.taskStart)} first`)
    }
    return resolved
  }

  private assertExecutionMode(agent: string | undefined, action: string): void {
    if (isDiscussionAgent(agent, this.options.task.discussionAgents)) {
      throw new HarnessError(
        `cannot ${action} in discussion mode (${agent}); switch to a build agent to execute`,
      )
    }
  }

  private resolveWorktreePath(spec: RepoSpec, branch: string): string {
    return resolve(
      this.workspaceRoot,
      this.options.task.worktreeRoot,
      branch,
      basename(spec.sourceRepo),
    )
  }

  private async resolveTrustedForgeAuthor(
    issueForge: string,
    issueCwd: string,
  ): Promise<string | undefined> {
    const configured = (await this.getForgeAuthor?.(issueForge, issueCwd))?.trim().toLowerCase()
    if (configured) return configured
    if (issueForge === FORGE_LOCAL) return undefined
    const binary = issueForge === FORGE_GITEA ? this.options.binaries.gt : this.options.binaries.gh
    const result = await this.runner(binary, [FORGE_API, FORGE_API_USER_ENDPOINT], { cwd: issueCwd })
    if (result.exitCode !== 0) return undefined
    try {
      const login = normalizeIssueAuthor(JSON.parse(result.stdout)).toLowerCase()
      return login.length > 0 ? login : undefined
    } catch {
      return undefined
    }
  }

  private async hydrateFromIssue(issue: IssueTarget): Promise<TaskState | undefined> {
    if (issue.issueForge === FORGE_LOCAL) return undefined
    const forge = createForge(issue.issueForge, this.runner)
    const comments = await forge.listIssueComments(issue.taskRef, {
      cwd: issue.issueCwd,
      binaries: this.options.binaries,
    })
    const managed = comments.filter((comment) =>
      isStateCommentBody(comment.body, TASK_STATE_COMMENT_MARKER),
    )
    if (managed.length === 0) return undefined
    const owner = await this.resolveTrustedForgeAuthor(issue.issueForge, issue.issueCwd)
    if (!owner) {
      throw new HarnessError(
        `cannot verify managed state comment ownership on ${issue.issueForge}; refusing to hydrate unverified state`,
      )
    }
    const owned = managed.filter((comment) => comment.author.toLowerCase() === owner)
    const parsed = findLatestStateComment(owned)
    if (!parsed || parsed.state.stage === STAGE_FINISHED) return undefined
    if (parsed.state.taskRef !== issue.taskRef) return undefined
    return parsed.state
  }

  private async syncStateComment(state: TaskState): Promise<void> {
    if (state.issueForge === FORGE_LOCAL) return
    const forge = createForge(state.issueForge, this.runner)
    const expectedAuthor = await this.getForgeAuthor?.(state.issueForge, state.issueCwd)
    await forge.upsertStateComment(
      state.taskRef,
      TASK_STATE_COMMENT_MARKER,
      formatStateComment(state),
      {
        cwd: state.issueCwd,
        binaries: this.options.binaries,
        expectedAuthor,
      },
    )
  }

  private async loadLiveIssueForRef(
    issueForge: string,
    taskRef: string,
    issueCwd: string,
  ): Promise<ForgeIssue | undefined> {
    if (issueForge === FORGE_LOCAL) return undefined
    const forge = createForge(issueForge, this.runner)
    return forge.viewIssue(taskRef, {
      cwd: issueCwd,
      binaries: this.options.binaries,
    })
  }

  private async loadLiveIssue(state: TaskState): Promise<ForgeIssue | undefined> {
    return this.loadLiveIssueForRef(state.issueForge, state.taskRef, state.issueCwd)
  }

  private async loadLiveRelatedIssues(state: TaskState): Promise<Map<string, ForgeIssue>> {
    const live = new Map<string, ForgeIssue>()
    for (const related of state.relatedIssues ?? []) {
      if (!related.issueSnapshot || related.issueForge === FORGE_LOCAL) continue
      const issue = await this.loadLiveIssueForRef(
        related.issueForge,
        related.taskRef,
        related.issueCwd,
      )
      if (issue) live.set(issueIdentityKey(related.issueForge, related.taskRef), issue)
    }
    return live
  }

  private assertIssueChecklistForFinish(
    taskRef: string,
    liveIssue: ForgeIssue,
    snapshot: IssueSnapshot | undefined,
  ): void {
    const unchecked = getUncheckedChecklistItems(liveIssue.body)
    if (unchecked.length > 0) {
      throw new HarnessError(
        `cannot finish: task issue ${taskRef} has unchecked checklist items: ${unchecked.join("; ")}`,
      )
    }
    if (snapshot) {
      const drift = getIssueSpecDrift(snapshot, liveIssue)
      if (drift.removedChecklistItems.length > 0) {
        throw new HarnessError(
          `cannot finish: task issue ${taskRef} dropped checklist items from the initial snapshot: ${drift.removedChecklistItems.join("; ")}`,
        )
      }
    }
  }

  private async checkIssueForFinish(
    state: TaskState,
  ): Promise<{ primary?: ForgeIssue; related: Map<string, ForgeIssue> }> {
    const primary = await this.loadLiveIssue(state)
    if (primary) this.assertIssueChecklistForFinish(state.taskRef, primary, state.issueSnapshot)
    const related = new Map<string, ForgeIssue>()
    for (const entry of state.relatedIssues ?? []) {
      const live = await this.loadLiveIssueForRef(entry.issueForge, entry.taskRef, entry.issueCwd)
      if (!live) continue
      this.assertIssueChecklistForFinish(entry.taskRef, live, entry.issueSnapshot)
      related.set(issueIdentityKey(entry.issueForge, entry.taskRef), live)
    }
    return { primary, related }
  }

  private async rollbackWorktrees(
    created: ReadonlyArray<{ spec: RepoSpec; path: string }>,
    branch: string,
  ): Promise<void> {
    const binaries = this.options.binaries
    for (const item of [...created].reverse()) {
      try {
        if (existsSync(item.path)) {
          await removeWorktree(this.runner, binaries, item.spec.sourceRepo, item.path)
        }
        if (await doesLocalBranchExist(this.runner, binaries, item.spec.sourceRepo, branch)) {
          await deleteLocalBranch(this.runner, binaries, item.spec.sourceRepo, branch)
        }
      } catch (rollbackError) {
        console.warn(
          `${LOG_PREFIX} rollback of ${item.path} failed: ${(rollbackError as Error).message}`,
        )
      }
    }
  }

  private async createWorktrees(
    specs: readonly RepoSpec[],
    branch: string,
  ): Promise<Array<{ spec: RepoSpec; path: string }>> {
    const created: Array<{ spec: RepoSpec; path: string }> = []
    const binaries = this.options.binaries
    try {
      for (const spec of specs) {
        const worktreePath = this.resolveWorktreePath(spec, branch)
        const hasOrigin = spec.forge !== FORGE_LOCAL && spec.remoteUrl !== undefined
        if (hasOrigin) await fetchOrigin(this.runner, binaries, spec.sourceRepo)
        const baseRef = getBaseRef(hasOrigin, this.options.task.baseBranch)
        await createWorktree(this.runner, binaries, spec.sourceRepo, worktreePath, branch, baseRef)
        created.push({ spec, path: worktreePath })
      }
      return created
    } catch (error) {
      await this.rollbackWorktrees(created, branch)
      throw error
    }
  }

  private async checkIssueForMerge(state: TaskState): Promise<void> {
    const targets = [
      { kind: "task issue", forge: state.issueForge, ref: state.taskRef, cwd: state.issueCwd, includeRefOnLabel: false },
      ...(state.relatedIssues ?? []).map((related) => ({
        kind: "related issue",
        forge: related.issueForge,
        ref: related.taskRef,
        cwd: related.issueCwd,
        includeRefOnLabel: true,
      })),
    ]
    for (const target of targets) {
      const live = await this.loadLiveIssueForRef(target.forge, target.ref, target.cwd)
      if (!live) continue
      if (live.state !== "open") {
        throw new HarnessError(`merge refused: ${target.kind} ${target.ref} is ${live.state || "unknown"}; expected open`)
      }
      const label = hasBlockingLabel(live.labels, this.options.task.needsHumanLabels)
      if (label) {
        const subject = target.includeRefOnLabel ? `${target.kind} ${target.ref}` : target.kind
        throw new HarnessError(`merge refused: ${subject} has label ${label}`)
      }
    }
  }

  private async checkDiffPolicy(
    pr: PullRequestState,
    worktree: WorktreeState,
    baseBranch: string,
  ): Promise<void> {
    const binaries = this.options.binaries
    const hasOrigin =
      pr.forge !== FORGE_LOCAL &&
      (await getRemoteUrl(this.runner, binaries, worktree.sourceRepo)) !== undefined
    if (hasOrigin) await fetchOrigin(this.runner, binaries, worktree.path)
    const diff = await getDiffOutput(
      this.runner,
      binaries,
      worktree.path,
      getBaseRef(hasOrigin, baseBranch),
    )
    const violations = [
      ...evaluateMergePolicy({
        files: parseNameStatus(diff.nameStatus),
        numstat: parseNumstat(diff.numstat),
        protectedPaths: getProtectedPathsForRepo(
          this.options.task.protectedPaths,
          this.options.task.repositoryProtectedPaths,
          pr.repo,
        ),
        generatedPaths: this.options.task.generatedPaths,
        maxChangedLines: this.options.task.maxChangedLines,
        protectTests: this.options.task.protectTests,
      }),
      ...checkSkipMarkers(diff.unified, this.options.task.generatedPaths),
    ]
    if (violations.length > 0) throw new HarnessError(`merge refused: ${violations.join("; ")}`)
  }

  /** Resumes a hydrated task: merges the fresh start inputs into the stored state. */
  private async resumeHydratedTask(inputs: StartInputs, hydrated: TaskState): Promise<string> {
    const { input, context, specs, issue, related, family, sessionManualMode, now } = inputs
    if (input.branch !== undefined && input.branch !== hydrated.branch) {
      throw new HarnessError(
        `branch ${input.branch} conflicts with hydrated task branch ${hydrated.branch}`,
      )
    }
    const nextManualMode =
      hydrated.manualMode === true || sessionManualMode === true
        ? true
        : (sessionManualMode ?? hydrated.manualMode)
    if (nextManualMode === true && sessionManualMode !== true) {
      await this.store.saveManualMode(context.sessionID, true)
    }
    const nextPlannedRepos =
      hydrated.worktrees.length === 0 && input.repos !== undefined
        ? specs.map((spec) => spec.sourceRepo)
        : hydrated.plannedRepos
    const { merged: nextRelatedIssues, added: addedRelated } = mergeRelatedIssues(
      hydrated.relatedIssues,
      related,
      hydrated.issueForge,
      hydrated.taskRef,
    )
    const baseState: TaskState = {
      ...hydrated,
      issueSnapshot: hydrated.issueSnapshot ?? issue.issueSnapshot,
      // Preserve recorded implementer family across hydration so the original author cannot review their own PR.
      implementerFamily: hydrated.implementerFamily ?? family,
      manualMode: nextManualMode,
      ...(nextPlannedRepos !== undefined ? { plannedRepos: nextPlannedRepos } : {}),
      ...(nextRelatedIssues !== undefined ? { relatedIssues: nextRelatedIssues } : {}),
      updatedAt: now,
    }
    const state =
      addedRelated.length > 0
        ? appendMissingSnapshotTodos(
            baseState,
            addedRelated.map((entry) => entry.issueSnapshot),
            now,
          )
        : baseState
    const reposChanged = JSON.stringify(nextPlannedRepos) !== JSON.stringify(hydrated.plannedRepos)
    const relatedChanged =
      JSON.stringify(nextRelatedIssues) !== JSON.stringify(hydrated.relatedIssues)
    const todosChanged = (state.todos?.length ?? 0) !== (hydrated.todos?.length ?? 0)
    if (nextManualMode !== hydrated.manualMode || reposChanged || relatedChanged || todosChanged) {
      await this.syncStateComment(state)
    }
    await this.store.save(state, context.sessionID)
    return formatTaskSummary(state)
  }

  /** Creates a fresh task: resolves the branch, creates or defers worktrees, and persists state. */
  private async createFreshTask(inputs: StartInputs): Promise<string> {
    const { input, context, specs, issue, related, created, family, sessionManualMode, discussion, now } = inputs
    const branch = (() => {
      try {
        return resolveBranch(input.branch, issue)
      } catch (error) {
        throw created ? formatCreateRecoveryError(issue.taskRef, issue.issueUrl, error) : error
      }
    })()
    const deferWorktrees = this.options.task.requirePlan || discussion
    let createdWorktrees: Array<{ spec: RepoSpec; path: string }> = []
    try {
      createdWorktrees = deferWorktrees ? [] : await this.createWorktrees(specs, branch)
    } catch (error) {
      throw created ? formatCreateRecoveryError(issue.taskRef, issue.issueUrl, error) : error
    }
    const worktrees = toWorktreeStates(createdWorktrees)
    const plannedRepos =
      deferWorktrees && input.repos !== undefined ? specs.map((spec) => spec.sourceRepo) : undefined
    const seededTodos = seedTodosFromSnapshots([
      issue.issueSnapshot,
      ...related.map((entry) => entry.issueSnapshot),
    ])
    const state = createTaskState({
      taskRef: issue.taskRef,
      issueForge: issue.issueForge,
      issueCwd: issue.issueCwd,
      branch,
      worktrees,
      plannedRepos,
      relatedIssues: related.length > 0 ? related : undefined,
      requirePlan: deferWorktrees,
      issueSnapshot: issue.issueSnapshot,
      implementerFamily: family,
      todos: seededTodos.length > 0 ? seededTodos : undefined,
      manualMode: sessionManualMode,
      now,
    })
    let remoteSynced = false
    try {
      if (state.issueForge !== FORGE_LOCAL) {
        await this.syncStateComment(state)
        remoteSynced = true
      }
      await this.store.save(state, context.sessionID)
      return formatTaskSummary(state)
    } catch (error) {
      if (!remoteSynced && createdWorktrees.length > 0) {
        await this.rollbackWorktrees(createdWorktrees, branch)
      }
      throw created ? formatCreateRecoveryError(issue.taskRef, issue.issueUrl, error) : error
    }
  }

  /** Checks the target worktree is ready and validates the todo gate, without pushing. */
  private async loadPullRequestPreview(
    state: TaskState,
    title: string,
    worktree: WorktreeState,
    inputTodoIds: string[] | undefined,
    now: string,
  ): Promise<{ headSHA: string; todoIds: string[] | undefined }> {
    const binaries = this.options.binaries
    if (!(await isWorktreeClean(this.runner, binaries, worktree.path))) {
      throw new HarnessError("worktree has uncommitted changes; commit them before opening a pull request")
    }
    const hasOrigin =
      worktree.forge !== FORGE_LOCAL &&
      (await getRemoteUrl(this.runner, binaries, worktree.sourceRepo)) !== undefined
    if (worktree.forge !== FORGE_LOCAL && !hasOrigin) {
      throw new HarnessError(`worktree ${worktree.path} has no origin remote`)
    }
    if (hasOrigin) await fetchOrigin(this.runner, binaries, worktree.path)
    const localHead = await getHeadSha(this.runner, binaries, worktree.path)
    const baseRef = getBaseRef(hasOrigin, this.options.task.baseBranch)
    const diff = await getDiffOutput(this.runner, binaries, worktree.path, baseRef)
    if (parseNameStatus(diff.nameStatus).length === 0) {
      throw new HarnessError("no changes between base and HEAD; commit before opening a pull request")
    }
    const todoIds = inputTodoIds !== undefined ? [...inputTodoIds] : undefined
    const previewKey = `${worktree.repo}#${state.pullRequests.length + 1}`
    // Enforce todo ID validation and stub-PR merge gate before pushing or opening a remote PR.
    applyOpenedPullRequest(
      state,
      {
        key: previewKey,
        number: state.pullRequests.length + 1,
        url: "",
        forge: worktree.forge,
        repo: worktree.repo,
        worktreePath: worktree.path,
        title,
        headSHA: localHead,
        state: "open",
        ...(todoIds !== undefined ? { todoIds } : {}),
      },
      now,
    )
    return { headSHA: localHead, todoIds }
  }

  /** Pushes the branch and opens the remote pull request; a local forge just records the preview. */
  private async createRemotePullRequest(
    state: TaskState,
    worktree: WorktreeState,
    title: string,
    body: string,
    localHead: string,
  ): Promise<{ number: number; url: string; headSHA: string }> {
    const binaries = this.options.binaries
    const forge = createForge(worktree.forge, this.runner)
    const callOptions: ForgeCallOptions = { cwd: worktree.path, binaries }
    let number = state.pullRequests.length + 1
    let url = ""
    let headSHA = localHead
    if (worktree.forge !== FORGE_LOCAL) {
      await pushBranch(this.runner, binaries, worktree.path)
      const pull = await forge.createPullRequest(
        { title, body, base: this.options.task.baseBranch, head: state.branch },
        callOptions,
      )
      if (pull.state !== "open") {
        throw new HarnessError(`pull request ${worktree.repo}#${pull.number} is ${pull.state}; expected open`)
      }
      if (pull.headSHA && pull.headSHA !== localHead) {
        throw new HarnessError(
          `pull request head ${pull.headSHA} does not match pushed commit ${localHead}`,
        )
      }
      number = pull.number
      url = pull.url
      headSHA = pull.headSHA || localHead
    }
    return { number, url, headSHA }
  }

  /** Posts the plan and state comments to the issue forge; false for the local forge. */
  private async postPlanComment(state: TaskState, updated: TaskState, planText: string): Promise<boolean> {
    if (state.issueForge === FORGE_LOCAL) return false
    const forge = createForge(state.issueForge, this.runner)
    await forge.commentIssue(state.taskRef, formatPlanComment(planText), {
      cwd: state.issueCwd,
      binaries: this.options.binaries,
    })
    await this.syncStateComment(updated)
    return true
  }

  /** Runs every merge refusal check and syncs the pull request head; returns what the merge needs. */
  private async runMergePreflight(resolved: ResolvedTask, context?: TaskCallContext): Promise<MergePreflight> {
    let state = resolved.state
    const ownerSessionID = resolved.sessionID ?? context?.sessionID
    const storedManual = ownerSessionID ? await this.store.loadManualMode(ownerSessionID) : undefined
    const manual = state.manualMode ?? storedManual ?? false
    if (manual) {
      throw new HarnessError(
        "merge refused: manual oversight mode is active (/manual); hand off the approved pull request to the owner or disable manual mode",
      )
    }
    const pr = getActivePullRequest(state)
    if (!pr || pr.state !== "open") throw new HarnessError("no open pull request to merge")
    const worktree = requireWorktreeForPullRequest(state, pr)
    const binaries = this.options.binaries
    const forge = createForge(pr.forge, this.runner)
    const callOptions: ForgeCallOptions = { cwd: pr.worktreePath, binaries }
    const now = this.now()
    const { headSHA, pull: remotePull } = await this.loadOpenPullRequest(pr, forge, worktree)
    const labels = remotePull?.labels ?? []
    const body = remotePull?.body ?? ""
    const baseBranch = this.resolveBaseBranch(pr, remotePull)
    const synced = applyPullRequestHead(state, pr.key, headSHA, now)
    if (synced !== state) {
      state = synced
      await this.store.save(state, resolved.sessionID)
      await this.syncStateComment(state)
    }
    const blocker = getApprovalBlocker(state, headSHA, this.options.task.requireReview)
    if (blocker) throw new HarnessError(`merge refused: ${blocker}`)
    const localHead = await getHeadSha(this.runner, binaries, worktree.path)
    if (localHead !== headSHA) {
      throw new HarnessError(
        `merge refused: local HEAD ${localHead} differs from pull request head ${headSHA}; push and review the current head`,
      )
    }
    if (pr.forge !== FORGE_LOCAL) {
      const bodyProblem = checkPullRequestBody(body, state.taskRef)
      if (bodyProblem) throw new HarnessError(`merge refused: ${bodyProblem}`)
    }
    const label = hasBlockingLabel(labels, this.options.task.needsHumanLabels)
    if (label) throw new HarnessError(`merge refused: pull request has label ${label}`)
    await this.checkIssueForMerge(state)
    if (this.options.task.requireCi) {
      const checks = await forge.getChecks(pr.number, callOptions)
      if (!checks.green) throw new HarnessError(`merge refused: CI not green: ${checks.detail}`)
    }
    await this.checkDiffPolicy(pr, worktree, baseBranch)
    return { state, pr, worktree, forge, callOptions, headSHA, baseBranch, now }
  }

  /** Removes clean task worktrees and deletes merged local branches, reporting what was left behind. */
  private async removeFinishedWorktrees(
    state: TaskState,
  ): Promise<{ leftovers: string[]; preservedBranches: string[] }> {
    const binaries = this.options.binaries
    const leftovers: string[] = []
    const preservedBranches: string[] = []
    for (const worktree of state.worktrees) {
      if (existsSync(worktree.path)) {
        const clean = await isWorktreeClean(this.runner, binaries, worktree.path)
        if (!clean) {
          if (this.options.task.requireCleanFinish) {
            throw new HarnessError(
              `cannot finish: worktree ${worktree.path} has uncommitted changes`,
            )
          }
          leftovers.push(worktree.path)
          continue
        }
        await removeWorktree(this.runner, binaries, worktree.sourceRepo, worktree.path)
      }
      if (this.options.task.deleteLocalBranchOnFinish) {
        const branchSha = await getLocalBranchSha(
          this.runner,
          binaries,
          worktree.sourceRepo,
          state.branch,
        )
        if (branchSha === undefined) continue
        if (await this.isBranchMerged(state, worktree, branchSha)) {
          await deleteLocalBranch(this.runner, binaries, worktree.sourceRepo, state.branch)
        } else {
          preservedBranches.push(`${state.branch} (${worktree.sourceRepo})`)
        }
      }
    }
    return { leftovers, preservedBranches }
  }

  /** Closes related issues first and the primary last, so a failure leaves the primary open for recovery. */
  private async closeFinishedIssues(
    updated: TaskState,
    liveIssues: { primary?: ForgeIssue; related: Map<string, ForgeIssue> },
    report: string,
  ): Promise<void> {
    for (const related of updated.relatedIssues ?? []) {
      if (related.issueForge === FORGE_LOCAL) continue
      if (
        liveIssues.related.get(issueIdentityKey(related.issueForge, related.taskRef))?.state ===
        "closed"
      ) {
        continue
      }
      const forge = createForge(related.issueForge, this.runner)
      await forge.closeIssue(related.taskRef, report, {
        cwd: related.issueCwd,
        binaries: this.options.binaries,
      })
    }
    if (updated.issueForge !== FORGE_LOCAL && liveIssues.primary?.state !== "closed") {
      const forge = createForge(updated.issueForge, this.runner)
      await forge.closeIssue(updated.taskRef, report, {
        cwd: updated.issueCwd,
        binaries: this.options.binaries,
      })
    }
  }
}
