import {
  ATX_HEADING_PATTERN,
  AUTO_TASK_PREFIX,
  AUTO_PLAN_HEADER,
  AUTO_REVIEW_HEADER_PATTERN,
  AUTO_REVIEW_PREFIX,
  DEFAULT_PRIOR_ART_HEADING,
  EMPTY_LIST_ITEM_PATTERN,
  REVIEW_VERDICT_APPROVE_LINE,
  REVIEW_VERDICT_CHANGES_LINE,
  REVIEW_VERDICT_PREFIX,
  VALID_PULL_FILE_STATUSES,
} from "../constants"
import {
  evaluateMergePolicy,
  hasBlockingLabel,
  isTestPath,
  type ChangeFile,
  type NumstatEntry,
} from "./diff-policy"
import { splitLines, walkMarkdownContent } from "./markdown"

/** Minimal comment fields returned by the forge API. */
export interface ForgeComment {
  id: number
  user?: { login?: string }
  body: string
  created_at?: string | number
  updated_at?: string | number
}

/** Minimal pull request file entry returned by the forge API. */
export interface PullRequestFile {
  filename: string
  status: string
  additions?: unknown
  deletions?: unknown
  previous_filename?: unknown
}

/** Minimal branch protection fields returned by the Gitea API. */
export interface BranchProtection {
  protected?: boolean
  enable_status_check?: boolean
  status_check_contexts?: unknown
  user_can_push?: boolean
  user_can_merge?: boolean
}

/** Minimal commit status fields returned by the Gitea API. */
export interface CommitStatus {
  state?: string
  statuses?: ReadonlyArray<{ context?: string; status?: string }>
}

/** Minimal pull request fields checked before merge. */
export interface PullRequestShape {
  state?: string
  draft?: boolean
  mergeable?: boolean
  user?: { login?: string }
  base?: { ref?: string }
  head?: { sha?: string; repo?: { full_name?: string } }
  body?: string
  labels?: ReadonlyArray<{ name?: string }>
}

export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
}

function isUneditedComment(comment: ForgeComment): boolean {
  return comment.created_at !== undefined && comment.created_at === comment.updated_at
}

function sortById(comments: readonly ForgeComment[]): ForgeComment[] {
  return [...comments].sort((left, right) => left.id - right.id)
}

const BARE_FENCE_MARKER_PATTERN = /^(?:`{3,}|~{3,})$/

/** Reports whether a Markdown body contains non-empty content under the exact ATX heading. */
export function hasNonEmptySection(body: string, heading: string): boolean {
  const targetMatch = ATX_HEADING_PATTERN.exec(heading)
  if (!targetMatch) return false
  const targetLevel = targetMatch[1].length
  const targetTitle = targetMatch[2]
  let inSection = false
  let foundContent = false
  walkMarkdownContent(body, ({ content, inList, inFence }) => {
    if (!inFence && !inList) {
      const headingMatch = ATX_HEADING_PATTERN.exec(content)
      if (headingMatch) {
        const level = headingMatch[1].length
        const title = headingMatch[2]
        if (inSection && level <= targetLevel) return false
        if (!inSection && level === targetLevel && title === targetTitle) inSection = true
        return
      }
    }
    if (!inSection) return
    const stripped = content.trim()
    if (
      stripped.length > 0 &&
      !EMPTY_LIST_ITEM_PATTERN.test(stripped) &&
      (inFence || !BARE_FENCE_MARKER_PATTERN.test(stripped))
    ) {
      foundContent = true
      return false
    }
  })
  return foundContent
}

/** Returns the latest comment whose first line is `Auto-Plan`. */
export function getLatestPlanComment(comments: readonly ForgeComment[]): ForgeComment | undefined {
  const plans = sortById(comments).filter(
    (comment) => splitLines(comment.body.trim())[0] === AUTO_PLAN_HEADER,
  )
  return plans.at(-1)
}

/** Validates the latest `Auto-Plan` comment on a task issue. */
export function checkPlanComments(
  comments: readonly ForgeComment[],
  options: { expectedAuthor?: string; priorArtHeading?: string } = {},
): string | undefined {
  const plan = getLatestPlanComment(comments)
  if (!plan) return `no issue comment whose first line is '${AUTO_PLAN_HEADER}'`
  if (options.expectedAuthor !== undefined && plan.user?.login !== options.expectedAuthor) {
    return "untrusted or edited Auto-Plan"
  }
  if (!isUneditedComment(plan)) return "untrusted or edited Auto-Plan"
  const heading = options.priorArtHeading ?? DEFAULT_PRIOR_ART_HEADING
  if (!hasNonEmptySection(plan.body, heading)) {
    return `Auto-Plan must include a non-empty '${heading}' section`
  }
  return undefined
}

/** Validates every `Auto-Review:` comment and ensures the latest comment approves `sha`. */
export function checkReviewComments(
  comments: readonly ForgeComment[],
  sha: string,
  options: { expectedAuthor?: string } = {},
): string | undefined {
  if (comments.length === 0) return "missing review"
  const sorted = sortById(comments)
  const prefix = `${AUTO_REVIEW_PREFIX}:`
  const reviews = sorted.filter((comment) => comment.body.startsWith(prefix))
  if (reviews.length === 0 || reviews.at(-1) !== sorted.at(-1)) {
    return "need an Auto-Review as the latest PR comment"
  }
  for (const comment of reviews) {
    if (options.expectedAuthor !== undefined && comment.user?.login !== options.expectedAuthor) {
      return "untrusted or edited review"
    }
    if (!isUneditedComment(comment)) return "untrusted or edited review"
    const lines = splitLines(comment.body.trim())
    const validHeader = AUTO_REVIEW_HEADER_PATTERN.test(lines[0] ?? "")
    const hasFindings = lines.slice(1, -1).some((line) => line.trim().length > 0)
    const hasEarlyVerdict = lines
      .slice(0, -1)
      .some((line) => line.trim().startsWith(REVIEW_VERDICT_PREFIX))
    const lastLine = lines.at(-1)
    const validVerdict =
      lastLine === REVIEW_VERDICT_APPROVE_LINE || lastLine === REVIEW_VERDICT_CHANGES_LINE
    if (!validHeader || lines.length < 3 || !hasFindings || hasEarlyVerdict || !validVerdict) {
      return (
        "invalid review; expected lines: 'Auto-Review: <40-char SHA>', " +
        "findings, then only the last line 'VERDICT: APPROVE' or 'VERDICT: CHANGES'"
      )
    }
  }
  const latestLines = splitLines(reviews.at(-1)!.body.trim())
  if (
    latestLines[0] !== `${AUTO_REVIEW_PREFIX}: ${sha}` ||
    latestLines.at(-1) !== REVIEW_VERDICT_APPROVE_LINE
  ) {
    return "latest review did not approve this commit"
  }
  return undefined
}

/** Validates branch protection settings against the required check contexts. */
export function checkBranchProtection(
  branch: BranchProtection,
  requiredChecks: readonly string[],
): string | undefined {
  const contexts = Array.isArray(branch.status_check_contexts)
    ? branch.status_check_contexts.filter((item): item is string => typeof item === "string")
    : []
  const missingContext = requiredChecks.some((check) => !contexts.includes(check))
  const valid =
    branch.protected === true &&
    branch.enable_status_check === true &&
    !missingContext &&
    branch.user_can_push === false &&
    branch.user_can_merge === true
  return valid ? undefined : "unexpected branch protection"
}

/** Validates that overall commit status and every required check context succeeded. */
export function checkCommitStatus(
  status: CommitStatus,
  requiredChecks: readonly string[],
): string | undefined {
  const statuses = Array.isArray(status.statuses) ? status.statuses : []
  const allRequiredGreen = requiredChecks.every((context) =>
    statuses.some((entry) => entry.context === context && entry.status === "success"),
  )
  if (status.state !== "success" || !allRequiredGreen) return "CI missing or not green"
  return undefined
}

/** Validates PR metadata, head, base, author, task marker, and blocking labels. */
export function checkPullRequestShape(
  pull: PullRequestShape,
  expected: {
    repo: string
    baseBranch: string
    sha: string
    taskRef: string
    expectedAuthor?: string
    needsHumanLabels: readonly string[]
  },
): string | undefined {
  const shapeValid =
    pull.state === "open" &&
    pull.draft === false &&
    pull.mergeable === true &&
    (expected.expectedAuthor === undefined || pull.user?.login === expected.expectedAuthor) &&
    pull.head?.sha === expected.sha &&
    pull.head?.repo?.full_name === expected.repo &&
    pull.base?.ref === expected.baseBranch
  if (!shapeValid) {
    return `expected own mergeable same-repo PR into ${expected.baseBranch} at reviewed SHA`
  }
  const bodyProblem = checkPullRequestBody(pull.body ?? "", expected.taskRef)
  if (bodyProblem) return bodyProblem
  const labels = (pull.labels ?? [])
    .map((label) => label.name)
    .filter((name): name is string => typeof name === "string")
  const blocked = hasBlockingLabel(labels, expected.needsHumanLabels)
  if (blocked) return blocked
  return undefined
}

/** Validates API pull request file entries against protected paths, deleted tests, and size caps. */
export function checkPullRequestFiles(
  files: readonly PullRequestFile[],
  expectedCount: number,
  options: {
    protectedPaths: readonly string[]
    generatedPaths: readonly string[]
    maxChangedLines: number
    protectTests: boolean
  },
): string | undefined {
  if (!isNonNegativeInteger(expectedCount) || expectedCount <= 0 || expectedCount !== files.length) {
    return "empty or incomplete diff"
  }
  const changeFiles: ChangeFile[] = []
  const numstat: NumstatEntry[] = []
  for (const file of files) {
    if (!VALID_PULL_FILE_STATUSES.has(file.status)) return "unknown file status"
    if (typeof file.filename !== "string" || file.filename.length === 0) {
      return "invalid filename in PR diff"
    }
    const hasPrevious =
      (file.previous_filename !== undefined &&
        file.previous_filename !== null &&
        file.previous_filename !== "") ||
      file.status === "renamed"
    let previousPath: string | undefined
    if (hasPrevious) {
      if (typeof file.previous_filename !== "string" || file.previous_filename.length === 0) {
        return `renamed file missing previous path: ${file.filename}`
      }
      previousPath = file.previous_filename
    }
    if (!isNonNegativeInteger(file.additions) || !isNonNegativeInteger(file.deletions)) {
      return `unknown changed-line count: ${file.filename}`
    }
    const status = file.status === "changed" ? "modified" : (file.status as ChangeFile["status"])
    if (options.protectTests && previousPath && isTestPath(previousPath) && !isTestPath(file.filename)) {
      return `deleted test file: ${previousPath}`
    }
    changeFiles.push(
      previousPath === undefined ? { status, path: file.filename } : { status, path: file.filename, previousPath },
    )
    numstat.push({ path: file.filename, additions: file.additions, deletions: file.deletions })
  }
  const violations = evaluateMergePolicy({
    files: changeFiles,
    numstat,
    protectedPaths: options.protectedPaths,
    generatedPaths: options.generatedPaths,
    maxChangedLines: options.maxChangedLines,
    protectTests: options.protectTests,
  })
  return violations[0]
}

/** Reports why a PR body lacks the single expected task marker line, or undefined when it is valid. */
export function checkPullRequestBody(body: string, taskRef: string): string | undefined {
  const marker = `${AUTO_TASK_PREFIX}: ${taskRef}`
  const markers = splitLines(body).filter((line) => line.startsWith(`${AUTO_TASK_PREFIX}:`))
  if (markers.length === 1 && markers[0] === marker) return undefined
  return `pull request body needs exactly one line '${marker}'`
}
