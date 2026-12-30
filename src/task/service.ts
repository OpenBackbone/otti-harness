import { existsSync } from "node:fs"
import { basename, resolve } from "node:path"
import type { CommandRunner } from "../command"
import {
  FORGE_AUTO,
  FORGE_GITEA,
  FORGE_GITHUB,
  FORGE_LOCAL,
  GITHUB_HOSTNAME,
  LOG_PREFIX,
  NOT_IMPLEMENTED_MESSAGE,
  SHA_PATTERN,
  STAGE_APPROVED,
  STAGE_FINISHED,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import type { HarnessOptions } from "../options"
import {
  createForge,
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
import type { ResolvedTask, TaskStore } from "./store"
import {
  applyEdit,
  applyFinished,
  applyMerged,
  applyOpenedPullRequest,
  applyPlan,
  applyPullRequestHead,
  applyReview,
  assertCanFinish,
  assertCanOpenPullRequest,
  createTaskState,
  getActivePullRequest,
  getApprovalBlocker,
  getNextStep,
  getReviewablePullRequest,
  type IssueSnapshot,
  type PullRequestState,
  type ReviewState,
  type TaskState,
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
  issueNumber?: number
  issueTitle: string
  issueSnapshot?: IssueSnapshot
}

export interface TaskCallContext {
  sessionID?: string
  agent?: string
}

export interface StartInput {
  issue?: string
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
  todos?: string[]
}

/** Input for adding or updating a first-class task todo item. */
export interface TodoInput {
  action: string
  id?: string
  title?: string
  source?: string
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
  const issueSnapshot: IssueSnapshot = {
    title: issue.title,
    body: issue.body,
    author: issue.author,
    hash: computeSpecHash(issue.title, issue.body),
    capturedAt: now,
  }
  return { taskRef, issueForge, issueCwd, issueNumber: parsed.number, issueTitle: issue.title, issueSnapshot }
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

function formatTaskSummary(state: TaskState): string {
  const lines = [
    `Task: ${state.taskRef} (issue forge: ${state.issueForge})`,
    `Stage: ${state.stage}`,
    `Branch: ${state.branch}`,
  ]
  for (const worktree of state.worktrees) {
    lines.push(`Worktree: ${worktree.repo} [${worktree.forge}] ${worktree.path}`)
  }
  lines.push(`Plan: ${state.plan === undefined ? "missing" : "recorded"}`)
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

/** Concise task state injected into session instructions so the model sees the active gates. */
export function formatInstructionEntry(state: TaskState): string {
  const worktrees = state.worktrees.map((worktree) => `${worktree.repo} at ${worktree.path}`).join(", ")
  return `Active task ${state.taskRef} in stage ${state.stage}; branch ${state.branch}; worktrees: ${worktrees}. Next: ${getNextStep(state)}`
}

function findTargetWorktree(state: TaskState, repo: string | undefined, workspaceRoot: string): WorktreeState {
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

/** Deterministic task workflow: stage transitions, worktree management, forge calls, and merge preflight. */
export class TaskService {
  private readonly options: HarnessOptions
  private readonly runner: CommandRunner
  private readonly store: TaskStore
  private readonly workspaceRoot: string
  private readonly getSessionFamily?: (sessionID: string) => string | undefined | Promise<string | undefined>
  private readonly getParentSessionID?: (sessionID: string) => Promise<string | undefined>
  private readonly compactSession?: (sessionID: string) => Promise<void>
  private readonly now: () => string

  constructor(deps: TaskServiceDeps) {
    this.options = deps.options
    this.runner = deps.runner
    this.store = deps.store
    this.workspaceRoot = deps.workspaceRoot
    this.getSessionFamily = deps.getSessionFamily
    this.getParentSessionID = deps.getParentSessionID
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
    if (input.create !== undefined) throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
    const existing = await this.store.load(context.sessionID)
    if (existing && existing.stage !== STAGE_FINISHED) {
      throw new HarnessError(
        `task ${existing.taskRef} is still active in stage ${existing.stage}; call ${fullToolName(TOOL_NAMES.taskFinish)} before starting another`,
      )
    }
    const repoPaths = input.repos ?? ["."]
    if (repoPaths.length === 0) throw new HarnessError("task needs at least one repository")
    const specs = await resolveRepoSpecs(this.options, this.runner, this.workspaceRoot, repoPaths)
    const now = this.now()
    const issue = await resolveIssueTarget(
      this.options,
      this.runner,
      this.workspaceRoot,
      specs,
      input.issue,
      now,
    )
    const branch = resolveBranch(input.branch, issue)
    const created = await this.createWorktrees(specs, branch)
    const worktrees: WorktreeState[] = created.map(({ spec, path }) => ({
      repo: spec.repoLabel,
      path,
      sourceRepo: spec.sourceRepo,
      forge: spec.forge,
    }))
    const state = createTaskState({
      taskRef: issue.taskRef,
      issueForge: issue.issueForge,
      issueCwd: issue.issueCwd,
      branch,
      worktrees,
      requirePlan: this.options.task.requirePlan,
      issueSnapshot: issue.issueSnapshot,
      implementerFamily: await this.resolveFamily(context.agent, context.sessionID),
      now,
    })
    await this.store.save(state, context.sessionID)
    return formatTaskSummary(state)
  }

  async plan(input: PlanInput, context?: TaskCallContext): Promise<string> {
    if (input.repos !== undefined || input.todos !== undefined) {
      throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
    }
    const resolved = await this.requireResolved(context?.sessionID)
    const state = resolved.state
    const updated = applyPlan(state, input.plan.trim(), this.now())
    const comment = formatPlanComment(input.plan)
    if (state.issueForge !== FORGE_LOCAL) {
      const forge = createForge(state.issueForge, this.runner)
      await forge.commentIssue(state.taskRef, comment, {
        cwd: state.issueCwd,
        binaries: this.options.binaries,
      })
    }
    await this.store.save(updated, resolved.sessionID)
    return formatTaskSummary(updated)
  }

  async openPullRequest(input: OpenPullRequestInput, context?: TaskCallContext): Promise<string> {
    if (input.todoIds !== undefined) throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
    const resolved = await this.requireResolved(context?.sessionID)
    const state = resolved.state
    assertCanOpenPullRequest(state)
    const title = input.title.trim()
    if (title.length === 0) throw new HarnessError("pull request title must not be empty")
    const worktree = findTargetWorktree(state, input.repo, this.workspaceRoot)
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
    const body = formatPullRequestBody(input.body, state.taskRef)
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
    }
    const updated = applyOpenedPullRequest(state, pullRequest, this.now())
    await this.store.save(updated, resolved.sessionID)
    return formatTaskSummary(updated)
  }

  async review(input: ReviewInput, context: ReviewContext): Promise<string> {
    if (input.followups !== undefined) throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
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
    const worktree = requireWorktreeForPullRequest(state, pr)
    const binaries = this.options.binaries
    const forge = createForge(pr.forge, this.runner)
    const { headSHA } = await this.loadOpenPullRequest(pr, forge, worktree)
    const family = await this.resolveFamily(context.agent, context.sessionID)
    const implementerFamily = state.implementerFamily
    if (this.options.task.requireReview && (family === undefined || implementerFamily === undefined)) {
      throw new HarnessError(
        `cannot verify reviewer independence: implementer family is '${implementerFamily ?? "unknown"}' and reviewer family is '${family ?? "unknown"}'`,
      )
    }
    if (family !== undefined && implementerFamily !== undefined && family === implementerFamily) {
      throw new HarnessError(
        `reviewer family '${family}' matches implementer family '${implementerFamily}'; use a reviewer from another model family`,
      )
    }
    const liveIssue = state.issueSnapshot ? await this.loadLiveIssue(state) : undefined
    const synced = applyPullRequestHead(state, pr.key, headSHA, this.now())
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
    const review: ReviewState = {
      sha: headSHA,
      reviewer: context.agent,
      family,
      verdict: input.verdict as Verdict,
      findings: findings.length > 0 ? findings : undefined,
    }
    const updated = applyReview(synced, review, this.now())
    await this.store.save(updated, resolved.sessionID)
    return this.formatTaskWithSnapshot(updated, liveIssue)
  }

  async merge(context?: TaskCallContext): Promise<string> {
    const resolved = await this.requireResolved(context?.sessionID)
    let state = resolved.state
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
    if (this.options.task.autoCompact && context?.sessionID && this.compactSession) {
      await this.compactSession(context.sessionID)
    }
    return formatTaskSummary(updated)
  }

  async finish(context?: TaskCallContext, input?: FinishInput): Promise<string> {
    if (input?.report !== undefined) throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
    const resolved = await this.requireResolved(context?.sessionID)
    const state = resolved.state
    assertCanFinish(state)
    await this.checkIssueForFinish(state)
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
    const updated = applyFinished(state, this.now())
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
    if (!state.issueSnapshot || state.stage === STAGE_FINISHED) return formatTaskSummary(state)
    const liveIssue = await this.loadLiveIssue(state)
    return this.formatTaskWithSnapshot(state, liveIssue)
  }

  /** Adds a new todo or advances an existing todo's status. */
  async todo(_input: TodoInput, _context?: TaskCallContext): Promise<string> {
    throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
  }

  /** Appends a durable agent note to task state and syncs the issue state comment. */
  async note(_input: NoteInput, _context?: TaskCallContext): Promise<string> {
    throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
  }

  /** Persists an optional note and triggers deterministic context truncation. */
  async checkpoint(_input: CheckpointInput, _context?: TaskCallContext): Promise<string> {
    throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
  }

  /** Sets manual oversight mode on the active session and task state. */
  async setManualMode(_enabled: boolean, _sessionID: string): Promise<string> {
    throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
  }

  /** Reports whether manual oversight mode is active for the given session. */
  async isManualMode(_sessionID: string): Promise<boolean> {
    throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
  }

  private formatTaskWithSnapshot(state: TaskState, liveIssue?: ForgeIssue): string {
    const summary = formatTaskSummary(state)
    if (!state.issueSnapshot) return summary
    return `${summary}\n\n${formatIssueSnapshotSection(state.issueSnapshot, liveIssue)}`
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

  private async loadLiveIssue(state: TaskState): Promise<ForgeIssue | undefined> {
    if (state.issueForge === FORGE_LOCAL) return undefined
    const forge = createForge(state.issueForge, this.runner)
    return forge.viewIssue(state.taskRef, {
      cwd: state.issueCwd,
      binaries: this.options.binaries,
    })
  }

  private async checkIssueForFinish(state: TaskState): Promise<void> {
    if (state.issueForge === FORGE_LOCAL) return
    const liveIssue = await this.loadLiveIssue(state)
    if (!liveIssue) return
    const unchecked = getUncheckedChecklistItems(liveIssue.body)
    if (unchecked.length > 0) {
      throw new HarnessError(
        `cannot finish: task issue ${state.taskRef} has unchecked checklist items: ${unchecked.join("; ")}`,
      )
    }
    if (!state.issueSnapshot) return
    const drift = getIssueSpecDrift(state.issueSnapshot, liveIssue)
    if (drift.removedChecklistItems.length > 0) {
      throw new HarnessError(
        `cannot finish: task issue ${state.taskRef} dropped checklist items from the initial snapshot: ${drift.removedChecklistItems.join("; ")}`,
      )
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
        const worktreePath = resolve(
          this.workspaceRoot,
          this.options.task.worktreeRoot,
          branch,
          basename(spec.sourceRepo),
        )
        const hasOrigin = spec.forge !== FORGE_LOCAL && spec.remoteUrl !== undefined
        if (hasOrigin) await fetchOrigin(this.runner, binaries, spec.sourceRepo)
        const baseRef = getBaseRef(hasOrigin, this.options.task.baseBranch)
        await createWorktree(this.runner, binaries, spec.sourceRepo, worktreePath, branch, baseRef)
        created.push({ spec, path: worktreePath })
      }
      return created
    } catch (error) {
      for (const item of created.reverse()) {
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
      throw error
    }
  }

  private async checkIssueForMerge(state: TaskState): Promise<void> {
    const issue = await this.loadLiveIssue(state)
    if (!issue) return
    if (issue.state !== "open") {
      throw new HarnessError(
        `merge refused: task issue ${state.taskRef} is ${issue.state || "unknown"}; expected open`,
      )
    }
    const label = hasBlockingLabel(issue.labels, this.options.task.needsHumanLabels)
    if (label) throw new HarnessError(`merge refused: task issue has label ${label}`)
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
}
