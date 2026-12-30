import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  CODING_RULES_RUST_RELATIVE_PATH,
  CODING_RULES_SKILL_RELATIVE_PATH,
  FILE_ENCODING,
  LINE_SEPARATOR,
  NOTE_SEPARATOR,
  STAGE_APPROVED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  TODO_KIND_STUB,
  TOOL_NAMES,
  fullToolName,
} from "../constants"
import { getPluginRoot } from "../coding-rules"
import { HarnessError } from "../errors"
import { getNextStep, hasPendingStubTodos, type TaskState } from "./workflow"

const TRUNCATION_HEADING = "Deterministic task-state compaction (harness-generated; no model summary)."
const TODO_LINE_PREFIX = "-"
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

/** Formats mode- and stage-aware instructions injected into the root session. */
export function formatRootInstruction(context: InstructionContext): string {
  const lines: string[] = []
  if (!context.state) {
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
  lines.push(`Next: ${getNextStep(state)}`)
  if (hasPendingStubTodos(state)) {
    lines.push("Stub gate: pending stub todos must merge before any implementation PR opens.")
  }
  for (const todo of state.todos ?? []) {
    const badge = todo.kind === TODO_KIND_STUB ? ` ${STUB_TODO_BADGE}` : ""
    lines.push(`${TODO_LINE_PREFIX} [${todo.status}] ${todo.id} ${todo.title}${badge}`)
  }
  if (state.plan) lines.push(`Recorded plan: ${state.plan}`)
  if (context.reviewers !== undefined) {
    const crossFamily = findCrossFamilyReviewers(state.implementerFamily, context.reviewers)
    if (crossFamily.length > 0) {
      lines.push(`Cross-family reviewers available: ${crossFamily.map((reviewer) => reviewer.id).join(", ")}`)
    } else if (
      state.stage === STAGE_PLANNED ||
      state.stage === STAGE_REVIEWING ||
      state.stage === STAGE_APPROVED
    ) {
      lines.push(
        `No cross-family reviewer is available for implementer family ${state.implementerFamily ?? "unknown"}; stop and tell the owner before review or merge.`,
      )
    }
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
export function formatSubagentBrief(role: SubagentRole, state?: TaskState): string {
  const taskLine = state
    ? `Task: ${state.taskRef} (branch ${state.branch}); worktrees: ${state.worktrees.map((worktree) => `${worktree.repo} at ${worktree.path}`).join(", ") || "none"}.`
    : "Task: (none recorded)."
  switch (role) {
    case SUBAGENT_ROLE_REVIEWER:
      return [
        `You are the cross-family reviewer. ${taskLine}`,
        `Call ${fullToolName(TOOL_NAMES.taskStatus)} first: inspect the snapshotted initial issue spec, drift, and removed checklist items, and read the original task issue and its Auto-Plan comment directly. Do not rely on the implementer's summary.`,
        "Return CHANGES if any requested or approved requirement was dropped, narrowed, or deferred as a follow-up without explicit owner approval.",
        "Inspect the full diff from start to finish, the tests, scope, reuse, and coding style. Approve when the change clearly improves overall code health even if imperfect; label optional polish as Nit:.",
        "You have full access to the whole repository: inspect any file, search the whole repo, and run checks yourself. Flag duplicates as CHANGES with the file:line to reuse.",
        "Do not edit files, commit, push, or contact servers.",
        `Submit your verdict via ${fullToolName(TOOL_NAMES.taskReview)}, which posts Auto-Review: <full head SHA> ending in VERDICT: APPROVE or VERDICT: CHANGES. Do not post a duplicate manual comment when it succeeds; only if it is unavailable, post that line manually.`,
        "Re-review (same reviewer session): check only the fix range and whether each previous finding is fixed and no requirement was dropped.",
      ].join(LINE_SEPARATOR)
    case SUBAGENT_ROLE_WORKER:
      return [
        `You implement one briefed subtask. ${taskLine}`,
        "Edit only the files named in your brief. Stub-only subtasks: add files, types, and signatures with unimplemented bodies, enough to compile; no logic.",
        "Do not commit, push, run forge commands, contact servers, touch other files, or defer in-scope work. Never shrink scope.",
        "Return: files changed, commands run with results, open questions.",
      ].join(LINE_SEPARATOR)
    case SUBAGENT_ROLE_ERRAND_RUNNER:
      return [
        `You run one read-only shell errand. ${taskLine}`,
        "Run only the briefed commands, one per shell call. If a command fails, report it; do not substitute other commands.",
        "Return only the distilled output: per item the result with its evidence pointer (file:line, command-output excerpt, or URL), and not-found where nothing matched. No raw dumps and no conclusions beyond what the output shows.",
        "Do not edit files or run state-changing commands.",
      ].join(LINE_SEPARATOR)
  }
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
    lines.push(`${TODO_LINE_PREFIX} [${todo.status}] ${todo.id} ${todo.title}${badge}${evidence}${blockedBy}`)
  }
  if ((state.notes ?? []).length > 0) {
    lines.push("Notes:")
    for (const note of state.notes ?? []) lines.push(`${TODO_LINE_PREFIX} ${note.at}: ${note.text}`)
  }
  lines.push("Pull requests:")
  if (state.pullRequests.length === 0) lines.push(`${TODO_LINE_PREFIX} none`)
  for (const pr of state.pullRequests) {
    const review = pr.review
      ? `${pr.review.verdict} by ${pr.review.reviewer} at ${pr.review.sha}`
      : "no review"
    lines.push(
      `${TODO_LINE_PREFIX} ${pr.repo}#${pr.number} [${pr.forge}, ${pr.state}] head ${pr.headSHA} (${review}) ${pr.url}`,
    )
  }
  lines.push("Worktrees:")
  if (state.worktrees.length === 0) lines.push(`${TODO_LINE_PREFIX} none`)
  for (const worktree of state.worktrees) {
    lines.push(`${TODO_LINE_PREFIX} ${worktree.repo} at ${worktree.path} (from ${worktree.sourceRepo})`)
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
  if (implementerFamily === undefined || implementerFamily.length === 0) return []
  const seen = new Set<string>()
  const reviewers: ReviewerCandidate[] = []
  for (const candidate of candidates) {
    if (candidate.family.length === 0 || candidate.family === implementerFamily) continue
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    reviewers.push(candidate)
  }
  return reviewers
}

/** Reads one bundled prompt asset from the plugin package, naming the file on failure. */
function readPromptAsset(pluginRoot: string, relativePath: string): string {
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
  const codingRules = readPromptAsset(root, CODING_RULES_SKILL_RELATIVE_PATH)
  const rustRules = readPromptAsset(root, CODING_RULES_RUST_RELATIVE_PATH)
  return `${codingRules.trimEnd()}${NOTE_SEPARATOR}${rustRules.trimEnd()}${LINE_SEPARATOR}`
}
