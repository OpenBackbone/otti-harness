import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  CODING_RULES_PROMPT_RELATIVE_PATH,
  CODING_RULES_RUST_RELATIVE_PATH,
  ERRAND_RUNNER_BRIEF_RELATIVE_PATH,
  FILE_ENCODING,
  LINE_SEPARATOR,
  LOG_PREFIX,
  LIST_BULLET_PREFIX,
  NOTE_SEPARATOR,
  REVIEWER_BRIEF_RELATIVE_PATH,
  STAGE_APPROVED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  TODO_KIND_STUB,
  TOOL_NAMES,
  WORKER_BRIEF_RELATIVE_PATH,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import { getPluginRoot } from "../plugin-root"
import { getNextStep, hasPendingStubTodos, type TaskState } from "./workflow"

export { getPluginRoot } from "../plugin-root"

const TRUNCATION_HEADING = "Deterministic task-state compaction (harness-generated; no model summary)."
const STUB_TODO_BADGE = "[stub]"

/** Recognized subagent roles that receive harness-injected briefs. */
export type SubagentRole =
  | typeof SUBAGENT_ROLE_REVIEWER
  | typeof SUBAGENT_ROLE_WORKER
  | typeof SUBAGENT_ROLE_ERRAND_RUNNER

/** One reviewer agent available for cross-family pull request review. */
export interface ReviewerCandidate {
  id: string
  family: string
}

/** Inputs needed to build mode- and stage-aware root session instructions. */
export interface InstructionContext {
  state?: TaskState
  agent: string
  isDiscussionMode: boolean
  manualMode: boolean
  reviewers?: readonly ReviewerCandidate[]
}

const TASK_LINE_PLACEHOLDER = "{taskLine}"
const STATUS_TOOL_PLACEHOLDER = "{statusTool}"
const REVIEW_TOOL_PLACEHOLDER = "{reviewTool}"
const BRIEF_ASSETS: Record<SubagentRole, string> = {
  [SUBAGENT_ROLE_REVIEWER]: REVIEWER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_WORKER]: WORKER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_ERRAND_RUNNER]: ERRAND_RUNNER_BRIEF_RELATIVE_PATH,
}

/** Formats the stub-gate warning and one status line per todo. */
function formatTodoStatusLines(state: TaskState): string[] {
  const lines: string[] = []
  if (hasPendingStubTodos(state)) {
    lines.push("Stub gate: pending stub todos must merge before any implementation PR opens.")
  }
  for (const todo of state.todos ?? []) {
    const badge = todo.kind === TODO_KIND_STUB ? ` ${STUB_TODO_BADGE}` : ""
    lines.push(`${LIST_BULLET_PREFIX} [${todo.status}] ${todo.id} ${todo.title}${badge}`)
  }
  return lines
}

/** Formats cross-family reviewer availability, marking stages that must stop without one. */
function formatReviewerLines(
  state: TaskState,
  reviewers: readonly ReviewerCandidate[],
): { lines: string[]; unavailable: boolean } {
  const crossFamily = findCrossFamilyReviewers(state.implementerFamily, reviewers)
  if (crossFamily.length > 0) {
    return {
      lines: [`Cross-family reviewers available: ${crossFamily.map((reviewer) => reviewer.id).join(", ")}`],
      unavailable: false,
    }
  }
  const needsReviewer =
    state.stage === STAGE_PLANNED || state.stage === STAGE_REVIEWING || state.stage === STAGE_APPROVED
  if (!needsReviewer) return { lines: [], unavailable: false }
  return {
    lines: [
      `No cross-family reviewer is available for implementer family ${state.implementerFamily ?? "unknown"}; stop and tell the owner before review or merge.`,
    ],
    unavailable: true,
  }
}

/** Formats mode- and stage-aware instructions injected into the root session. */
export function formatRootInstruction(context: InstructionContext): string {
  const lines: string[] = []
  if (!context.state) {
    if (context.isDiscussionMode) {
      lines.push(
        "Discussion mode: read-only. Research and discuss with the owner; do not edit, commit, push, open PRs, review, merge, or finish.",
        `Open or locate the task issue with ${fullToolName(TOOL_NAMES.taskStart)} when needed; worktrees, planning, and execution wait for build mode.`,
        "Propose scope, prior art, reuse, and a stub-first PR breakdown here for the owner to approve.",
      )
      return lines.join(LINE_SEPARATOR)
    }
    lines.push(
      "No active task. For work that changes a repo or server, open or locate the task issue first, then call " +
        `${fullToolName(TOOL_NAMES.taskStart)} (with "create" when no issue exists yet, or "issues" to link several).`,
      `Survey the code yourself, then call ${fullToolName(TOOL_NAMES.taskPlan)} before editing; plan mode is read-only discussion.`,
      "Merge stub PRs before implementation PRs. Every PR head needs a reviewer from another model family. " +
        `Merge approved PRs autonomously with ${fullToolName(TOOL_NAMES.taskMerge)} unless manual mode, a protected path, or a needs-human label applies.`,
      "Never silently drop, shrink, or defer in-scope work; record scope changes on the task issue.",
    )
    return lines.join(LINE_SEPARATOR)
  }

  const state = context.state
  const manualMode = context.manualMode || state.manualMode === true
  lines.push(
    `Active task ${state.taskRef} (stage ${state.stage}, branch ${state.branch}, manual mode ${manualMode ? "on" : "off"})`,
  )
  lines.push(
    context.isDiscussionMode
      ? "Discussion mode: read-only. Research and discuss with the owner; do not edit, commit, push, open PRs, review, merge, or finish. Propose the plan here; build mode records and executes it."
      : "Build mode: execute the task. Work only inside the task worktrees.",
  )
  const reviewerLines =
    !context.isDiscussionMode && context.reviewers !== undefined
      ? formatReviewerLines(state, context.reviewers)
      : undefined
  // Without a cross-family reviewer the next step must not instruct review or merge.
  if (!context.isDiscussionMode && reviewerLines?.unavailable !== true) {
    const effectiveState = manualMode === state.manualMode ? state : { ...state, manualMode }
    lines.push(`Next: ${getNextStep(effectiveState)}`)
  }
  lines.push(...formatTodoStatusLines(state))
  if (state.plan) lines.push(`Recorded plan: ${state.plan}`)
  // Discussion mode carries state for context only; execution guidance is build-mode-only.
  if (context.isDiscussionMode) return lines.join(LINE_SEPARATOR)
  if (reviewerLines !== undefined) {
    lines.push(...reviewerLines.lines)
    if (reviewerLines.unavailable) return lines.join(LINE_SEPARATOR)
  }
  lines.push(
    manualMode
      ? "Manual mode is active: do not merge autonomously. Hand approved PRs to the owner; the owner toggles with /manual off."
      : `Manual mode is off: merge approved PRs autonomously with ${fullToolName(TOOL_NAMES.taskMerge)} (browser UI fallback when the CLI merge is refused by identity policy).`,
  )
  lines.push(
    `Record durable progress with ${fullToolName(TOOL_NAMES.taskNote)} / ${fullToolName(TOOL_NAMES.taskCheckpoint)} before long runs; never silently delete todos.`,
  )
  return lines.join(LINE_SEPARATOR)
}

/** Formats a role-specific brief injected into a reviewer, worker, or errand-runner subagent. */
export function formatSubagentBrief(role: SubagentRole, state?: TaskState, overrides?: { taskLine?: string; statusTool?: string; reviewTool?: string; template?: string }): string {
  const stateLine = state ? `Task: ${state.taskRef} (branch ${state.branch}); worktrees: ${state.worktrees.map((worktree) => `${worktree.repo} at ${worktree.path}`).join(", ") || "none"}.` : "Task: (none recorded)."
  const taskLine = overrides?.taskLine ?? stateLine
  const template = (overrides?.template ?? readPromptAsset(getPluginRoot(), BRIEF_ASSETS[role])).trimEnd()
  return template
    .replaceAll(TASK_LINE_PLACEHOLDER, taskLine)
    .replaceAll(STATUS_TOOL_PLACEHOLDER, overrides?.statusTool ?? fullToolName(TOOL_NAMES.taskStatus))
    .replaceAll(REVIEW_TOOL_PLACEHOLDER, overrides?.reviewTool ?? fullToolName(TOOL_NAMES.taskReview))
}

/** Formats the deterministic replacement summary returned by the compaction hook for active tasks. */
export function formatTruncationContext(
  state: TaskState,
  liveIssue?: { title: string; body: string },
): string {
  const lines: string[] = [
    TRUNCATION_HEADING,
    `Task: ${state.taskRef} | stage: ${state.stage} | branch: ${state.branch} | manual: ${state.manualMode ? "on" : "off"} | implementer family: ${state.implementerFamily ?? "unknown"}`,
  ]
  if ((state.relatedIssues ?? []).length > 0) {
    lines.push(
      `Related issues: ${(state.relatedIssues ?? []).map((issue) => `${issue.issueForge}:${issue.taskRef}`).join(", ")}`,
    )
  }
  if (state.issueSnapshot) {
    lines.push(
      `Issue snapshot: ${state.issueSnapshot.title} (hash ${state.issueSnapshot.hash}, captured ${state.issueSnapshot.capturedAt})`,
      state.issueSnapshot.body,
    )
  }
  if (liveIssue && state.issueSnapshot && (liveIssue.title !== state.issueSnapshot.title || liveIssue.body !== state.issueSnapshot.body)) {
    lines.push("Live issue differs from the initial snapshot (spec drift). Live issue:", liveIssue.title, liveIssue.body)
  }
  if (state.plan) lines.push("Plan:", state.plan)
  lines.push("Todos:")
  for (const todo of state.todos ?? []) {
    const badge = todo.kind === TODO_KIND_STUB ? ` ${STUB_TODO_BADGE}` : ""
    const evidence = todo.evidence ? ` evidence: ${todo.evidence}` : ""
    const blockedBy = todo.blockedBy ? ` blockedBy: ${todo.blockedBy}` : ""
    lines.push(`${LIST_BULLET_PREFIX} [${todo.status}] ${todo.id} ${todo.title}${badge}${evidence}${blockedBy}`)
  }
  if ((state.notes ?? []).length > 0) {
    lines.push("Notes:")
    for (const note of state.notes ?? []) lines.push(`${LIST_BULLET_PREFIX} ${note.at}: ${note.text}`)
  }
  lines.push("Pull requests:")
  if (state.pullRequests.length === 0) lines.push(`${LIST_BULLET_PREFIX} none`)
  for (const pr of state.pullRequests) {
    const review = pr.review
      ? `${pr.review.verdict} by ${pr.review.reviewer} at ${pr.review.sha}`
      : "no review"
    lines.push(
      `${LIST_BULLET_PREFIX} ${pr.repo}#${pr.number} [${pr.forge}, ${pr.state}] head ${pr.headSHA} (${review}) ${pr.url}`,
    )
  }
  lines.push("Worktrees:")
  if (state.worktrees.length === 0) lines.push(`${LIST_BULLET_PREFIX} none`)
  for (const worktree of state.worktrees) {
    lines.push(`${LIST_BULLET_PREFIX} ${worktree.repo} at ${worktree.path} (from ${worktree.sourceRepo})`)
  }
  lines.push(`Next: ${getNextStep(state)}`, "Resume from this state; reread the task issue after compaction.")
  return lines.join(LINE_SEPARATOR)
}

/** Resolves an agent identifier to a known subagent role, if any. */
export function resolveSubagentRole(
  agent: string,
  configuredReviewerAgents: Readonly<Record<string, string>>,
): SubagentRole | undefined {
  switch (agent) {
    case SUBAGENT_ROLE_WORKER:
      return SUBAGENT_ROLE_WORKER
    case SUBAGENT_ROLE_ERRAND_RUNNER:
      return SUBAGENT_ROLE_ERRAND_RUNNER
    case SUBAGENT_ROLE_REVIEWER:
      return SUBAGENT_ROLE_REVIEWER
  }
  return Object.prototype.hasOwnProperty.call(configuredReviewerAgents, agent)
    ? SUBAGENT_ROLE_REVIEWER
    : undefined
}

/** Filters reviewer candidates to those from a different model family than the implementer. */
export function findCrossFamilyReviewers(
  implementerFamily: string | undefined,
  candidates: readonly ReviewerCandidate[],
): ReviewerCandidate[] {
  const implementer = implementerFamily?.trim() ?? ""
  if (implementer.length === 0) return []
  const seen = new Set<string>()
  const reviewers: ReviewerCandidate[] = []
  for (const candidate of candidates) {
    if (candidate.id.trim().length === 0 || candidate.family.trim().length === 0) continue
    if (candidate.family.trim() === implementer) continue
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    reviewers.push(candidate)
  }
  return reviewers
}

/** Reads one bundled prompt asset from the plugin package, naming the file on failure. */
export function readPromptAsset(pluginRoot: string, relativePath: string): string {
  const path = resolve(pluginRoot, relativePath)
  try {
    return readFileSync(path, FILE_ENCODING)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new HarnessError(`cannot load bundled prompt asset ${relativePath} (${detail})`)
  }
}

/** Loads the bundled coding-rules prompt assets injected into build and review sessions. */
export function loadCodingRulesInstructions(pluginRoot?: string): string {
  const root = pluginRoot ?? getPluginRoot()
  const codingRules = readPromptAsset(root, CODING_RULES_PROMPT_RELATIVE_PATH)
  const rustRules = readPromptAsset(root, CODING_RULES_RUST_RELATIVE_PATH)
  return `${codingRules.trimEnd()}${NOTE_SEPARATOR}${rustRules.trimEnd()}${LINE_SEPARATOR}`
}

/** Creates a warn-once cached loader for a bundled text asset; failures warn once and yield empty text. */
export function createCachedAssetLoader(load: () => string, assetLabel: string): () => string {
  let cache: string | undefined
  let unavailable = false
  return () => {
    if (cache !== undefined) return cache
    if (unavailable) return ""
    try {
      cache = load()
    } catch (error) {
      // Bundled assets ship with the package; warn once and continue without the injected
      // text instead of failing every prompt in the session.
      unavailable = true
      console.warn(
        `${LOG_PREFIX} bundled ${assetLabel} unavailable (${error instanceof Error ? error.message : String(error)}); continuing without them`,
      )
      return ""
    }
    return cache
  }
}

/** Creates a warn-once cached loader for the bundled coding-rules assets. */
export function createCodingRulesLoader(): () => string {
  return createCachedAssetLoader(loadCodingRulesInstructions, "coding rules")
}
