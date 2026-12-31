import { createHash } from "node:crypto"
import { lstatSync, realpathSync } from "node:fs"
import { basename, dirname, isAbsolute, resolve, sep } from "node:path"
import {
  AUTO_PLAN_HEADER,
  AUTO_REVIEW_PREFIX,
  AUTO_TASK_PREFIX,
  BRANCH_NAME_PATTERN,
  BRANCH_SLUG_INVALID,
  BRANCH_SLUG_MAX_LENGTH,
  BRANCH_SLUG_SEPARATOR,
  EDIT_TOOL_NAMES,
  FINGERPRINT_ALGORITHM,
  FINGERPRINT_ENCODING,
  ISSUE_REF_PREFIX,
  ISSUE_SNAPSHOT_AUTHOR_LABEL,
  ISSUE_SNAPSHOT_BODY_LABEL,
  ISSUE_SNAPSHOT_DRIFT_LABEL,
  ISSUE_SNAPSHOT_HASH_LABEL,
  ISSUE_SNAPSHOT_HEADER,
  ISSUE_SNAPSHOT_REMOVED_LABEL,
  ISSUE_SNAPSHOT_TITLE_LABEL,
  ISSUE_SNAPSHOT_UNKNOWN_AUTHOR,
  NOTE_SEPARATOR,
  TASK_CHECKBOX_PATTERN,
  REVIEW_VERDICT_APPROVE_LINE,
  REVIEW_VERDICT_CHANGES_LINE,
  REVIEW_VERDICT_PREFIX,
  SHA_PATTERN,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  FORGE_GITEA,
  FORGE_GITHUB,
  FORGE_LOCAL,
  GITHUB_HOSTNAME,
  fullToolName,
  TOOL_NAMES,
} from "../constants"
import { HarnessError } from "../errors"
import type { IssueSnapshot, TaskState } from "./workflow"
import { splitLines, walkMarkdownContent } from "../identity/markdown"

export { splitLines, walkMarkdownContent, matchOpeningFence, isClosingFence } from "../identity/markdown"
export type { MarkdownContentLine } from "../identity/markdown"
export {
  checkSourceDiffCoverage,
  checkSkipMarkers,
  evaluateMergePolicy,
  getAddedDiffLines,
  getChangePaths,
  getNumstatTargetPath,
  getProtectedPathsForRepo,
  getRepositoryShortName,
  hasBlockingLabel,
  isTestPath,
  matchesAnyGlob,
  matchesGlob,
  normalizePath,
  parseNameStatus,
  parseNumstat,
} from "../identity/diff-policy"
export type { AddedLine, ChangeFile, NumstatEntry } from "../identity/diff-policy"
export { checkPullRequestBody } from "../identity/preflight"

/** The parts of a git remote URL the workflow uses. */
export interface RemoteRepo {
  host: string
  owner: string
  name: string
  label: string
}

/** Reports whether a branch name is safe for git and for worktree paths. */
export function isValidBranchName(branch: string): boolean {
  return BRANCH_NAME_PATTERN.test(branch) && !branch.endsWith("/") && !branch.startsWith("/")
}

/** Slugifies a title into branch-safe lowercase words joined by the slug separator. */
export function slugifyTitle(title: string): string {
  return title.toLowerCase().replace(BRANCH_SLUG_INVALID, BRANCH_SLUG_SEPARATOR).replace(/^-+|-+$/g, "").slice(0, BRANCH_SLUG_MAX_LENGTH).replace(/-+$/g, "")
}

/** Builds `<number>-<slug>` from an issue number and title. */
export function deriveBranchName(number: number, title: string): string {
  const slug = slugifyTitle(title)
  return slug.length > 0 ? `${number}${BRANCH_SLUG_SEPARATOR}${slug}` : `${number}`
}

/** Canonicalizes a path by resolving symlinks in its existing prefix; the missing tail stays lexical. */
export function canonicalizePath(path: string): string {
  const tail: string[] = []
  let current = resolve(path)
  for (;;) {
    try {
      const real = realpathSync(current)
      return tail.length > 0 ? resolve(real, ...tail.reverse()) : real
    } catch {
      if (dirname(current) === current) return resolve(path)
      tail.push(basename(current))
      current = dirname(current)
    }
  }
}

/** Reports whether a candidate path lies inside a directory after canonicalizing both sides. */
export function isPathInsideDirectory(candidate: string, directory: string): boolean {
  const canonicalCandidate = canonicalizePath(candidate)
  const canonicalDirectory = canonicalizePath(directory)
  return canonicalCandidate === canonicalDirectory || canonicalCandidate.startsWith(`${canonicalDirectory}${sep}`)
}

/** Reports whether a candidate is strictly below a directory (never the directory itself). */
export function isStrictlyInsideDirectory(candidate: string, directory: string): boolean {
  const canonicalCandidate = canonicalizePath(candidate)
  const canonicalDirectory = canonicalizePath(directory)
  return canonicalCandidate.startsWith(`${canonicalDirectory}${sep}`)
}

/** Reports whether a path is a symbolic link, or cannot be verified because inspection failed otherwise than missing. */
export function isSymlinkOrUnverifiablePath(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT"
  }
}


/** Extracts the host from an SSH or HTTPS git remote URL. */
export function getRemoteHost(remoteUrl: string): string | undefined {
  const trimmed = remoteUrl.trim()
  if (trimmed.length === 0) return undefined
  const scpLike = /^[^@/]+@([^:/]+):/.exec(trimmed)
  if (scpLike) return scpLike[1].toLowerCase()
  try {
    return new URL(trimmed).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

/** Decides which forge a checkout's remote belongs to. */
export function detectForge(remoteUrl: string | undefined, giteaHosts: readonly string[]): string {
  if (!remoteUrl) return FORGE_LOCAL
  const host = getRemoteHost(remoteUrl)
  if (!host) return FORGE_LOCAL
  if (host === GITHUB_HOSTNAME) return FORGE_GITHUB
  const gitea = new Set(giteaHosts.map((value) => value.toLowerCase()))
  return gitea.has(host) ? FORGE_GITEA : FORGE_LOCAL
}

/** Parses owner and repository name from an SSH or HTTPS remote URL. */
export function parseRemoteRepo(remoteUrl: string): RemoteRepo | undefined {
  const host = getRemoteHost(remoteUrl)
  if (!host) return undefined
  let path: string
  const scpLike = /^[^@/]+@[^:/]+:(.+)$/.exec(remoteUrl.trim())
  if (scpLike) {
    path = scpLike[1]
  } else {
    try {
      path = new URL(remoteUrl.trim()).pathname
    } catch {
      return undefined
    }
  }
  const parts = path.replace(/\.git$/, "").replace(/^\/+/, "").split("/").filter(Boolean)
  if (parts.length < 2) return undefined
  const owner = parts[parts.length - 2]
  const name = parts[parts.length - 1]
  return { host, owner, name, label: `${owner}/${name}` }
}

export { getModelFamily } from "../plugin-root"

/** Formats the plan comment posted on the task issue. */
export function formatPlanComment(plan: string): string {
  const trimmed = plan.trim()
  if (trimmed.length === 0) throw new HarnessError("plan must not be empty")
  const firstLine = trimmed.split("\n")[0].trim()
  return firstLine === AUTO_PLAN_HEADER ? trimmed : `${AUTO_PLAN_HEADER}${NOTE_SEPARATOR}${trimmed}`
}

/** Formats a review comment so the latest Auto-Review comment records the verdict and SHA. */
export function formatReviewComment(input: {
  sha: string
  verdict: string
  findings?: string
}): string {
  if (!SHA_PATTERN.test(input.sha)) throw new HarnessError(`review needs a full commit SHA: ${input.sha}`)
  const findings = (input.findings ?? "").trim()
  const body = findings.length > 0 ? findings : "No findings."
  if (body.split("\n").some((line) => line.trim().startsWith(REVIEW_VERDICT_PREFIX))) {
    throw new HarnessError(`findings must not contain a line starting with ${REVIEW_VERDICT_PREFIX}`)
  }
  const verdictLine =
    input.verdict === VERDICT_APPROVE
      ? REVIEW_VERDICT_APPROVE_LINE
      : input.verdict === VERDICT_CHANGES
        ? REVIEW_VERDICT_CHANGES_LINE
        : undefined
  if (!verdictLine) throw new HarnessError(`unknown review verdict: ${input.verdict}`)
  return `${AUTO_REVIEW_PREFIX}: ${input.sha}${NOTE_SEPARATOR}${body}${NOTE_SEPARATOR}${verdictLine}`
}

/** Adds the `Auto-Task: <taskRef>` marker line and optional `Refs:` line for related issues. */
export function formatPullRequestBody(
  body: string,
  taskRef: string,
  relatedTaskRefs?: readonly string[],
): string {
  const marker = `${AUTO_TASK_PREFIX}: ${taskRef}`
  const markers = splitLines(body).filter((line) => line.startsWith(`${AUTO_TASK_PREFIX}:`))
  let formatted: string
  if (markers.length > 0) {
    if (markers.length !== 1 || markers[0] !== marker) {
      throw new HarnessError(`pull request body must contain only the marker line '${marker}'`)
    }
    formatted = body
  } else {
    const trimmed = body.trimEnd()
    formatted = trimmed.length > 0 ? `${trimmed}${NOTE_SEPARATOR}${marker}` : marker
  }
  const uniqueRelated = [...new Set((relatedTaskRefs ?? []).map((ref) => ref.trim()))].filter(
    (ref) => ref.length > 0 && ref !== taskRef,
  )
  if (uniqueRelated.length === 0) return formatted
  const mentioned = new Set(
    splitLines(formatted)
      .filter((line) => line.startsWith(`${ISSUE_REF_PREFIX}:`))
      .flatMap((line) =>
        line
          .slice(`${ISSUE_REF_PREFIX}:`.length)
          .split(/[,\s]+/)
          .map((token) => token.trim())
          .filter(Boolean),
      ),
  )
  const missing = uniqueRelated.filter((ref) => !mentioned.has(ref))
  if (missing.length === 0) return formatted
  const trimmed = formatted.trimEnd()
  const separator = trimmed.endsWith(marker) ? "\n" : NOTE_SEPARATOR
  return `${trimmed}${separator}${ISSUE_REF_PREFIX}: ${missing.join(", ")}`
}

/**
 * Returns why an edit to the given paths is not allowed, or undefined when every
 * path is inside a worktree editable in the current stage.
 */
export function getEditDenial(input: {
  state: TaskState | undefined
  resources: readonly string[]
  locationDirectory: string
}): string | undefined {
  const { state, resources, locationDirectory } = input
  if (!state) {
    return `no active task: call ${fullToolName(TOOL_NAMES.taskStart)} before editing files`
  }
  if (state.stage === STAGE_STARTED) {
    return `task ${state.taskRef} has no plan yet: call ${fullToolName(TOOL_NAMES.taskPlan)} before editing files`
  }
  if (state.stage === STAGE_FINISHED) {
    return `task ${state.taskRef} is finished: call ${fullToolName(TOOL_NAMES.taskStart)} before editing files`
  }
  if (
    state.stage !== STAGE_PLANNED &&
    state.stage !== STAGE_REVIEWING &&
    state.stage !== STAGE_APPROVED
  ) {
    return `task ${state.taskRef} is in stage ${state.stage}; editing is not allowed`
  }
  const worktrees = state.worktrees.map((worktree) => worktree.path)
  for (const resource of resources) {
    const candidate = isAbsolute(resource) ? resolve(resource) : resolve(locationDirectory, resource)
    const inside = worktrees.some((root) => isPathInsideDirectory(candidate, root))
    if (!inside) {
      return `path ${resource} is outside the active task worktrees (${worktrees.join(", ")}); edit inside a task worktree or start a task there`
    }
  }
  return undefined
}

/** Reports whether a tool name is one of the file-editing tools. */
export function isEditTool(tool: string): boolean {
  return (EDIT_TOOL_NAMES as readonly string[]).includes(tool)
}

/** Returns the content hash of an issue's title and body. */
export function computeSpecHash(title: string, body: string): string {
  return createHash(FINGERPRINT_ALGORITHM)
    .update(`${title}${NOTE_SEPARATOR}${body}`)
    .digest(FINGERPRINT_ENCODING)
}

/** Splits Markdown task-list items outside fenced code blocks into checked and unchecked labels. */
export function getChecklistItems(markdown: string): { checked: string[]; unchecked: string[] } {
  const checked: string[] = []
  const unchecked: string[] = []
  walkMarkdownContent(markdown, ({ content, isItemStart, inFence }) => {
    if (!isItemStart || inFence) return
    const task = TASK_CHECKBOX_PATTERN.exec(content)
    if (!task) return
    const label = task[2].trim()
    if (task[1] === " ") unchecked.push(label)
    else checked.push(label)
  })
  return { checked, unchecked }
}

/** Returns unchecked Markdown task-list items outside fenced code blocks. */
export function getUncheckedChecklistItems(markdown: string): string[] {
  return getChecklistItems(markdown).unchecked
}

function normalizeChecklistLabel(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, " ")
}

/** Compares a live task issue against its captured snapshot and lists dropped checklist items. */
export function getIssueSpecDrift(
  snapshot: IssueSnapshot,
  live: { title: string; body: string },
): { changed: boolean; liveHash: string; removedChecklistItems: string[] } {
  const liveHash = computeSpecHash(live.title, live.body)
  const snapshotItems = getChecklistItems(snapshot.body)
  const liveItems = getChecklistItems(live.body)
  const liveCounts = new Map<string, number>()
  for (const item of [...liveItems.checked, ...liveItems.unchecked]) {
    const key = normalizeChecklistLabel(item)
    liveCounts.set(key, (liveCounts.get(key) ?? 0) + 1)
  }
  const removedChecklistItems: string[] = []
  for (const item of [...snapshotItems.checked, ...snapshotItems.unchecked]) {
    const key = normalizeChecklistLabel(item)
    const remaining = liveCounts.get(key) ?? 0
    if (remaining > 0) liveCounts.set(key, remaining - 1)
    else removedChecklistItems.push(item)
  }
  return { changed: liveHash !== snapshot.hash, liveHash, removedChecklistItems }
}

/** Formats the snapshotted issue specification so reviewers read the original scope directly. */
export function formatIssueSnapshotSection(
  snapshot: IssueSnapshot,
  live?: { title: string; body: string },
): string {
  const lines = [
    ISSUE_SNAPSHOT_HEADER,
    `${ISSUE_SNAPSHOT_AUTHOR_LABEL} ${snapshot.author || ISSUE_SNAPSHOT_UNKNOWN_AUTHOR}`,
    `${ISSUE_SNAPSHOT_TITLE_LABEL} ${snapshot.title}`,
    `${ISSUE_SNAPSHOT_HASH_LABEL} ${snapshot.hash}`,
  ]
  if (live) {
    const drift = getIssueSpecDrift(snapshot, live)
    if (drift.changed) {
      lines.push(
        `${ISSUE_SNAPSHOT_DRIFT_LABEL} live issue hash ${drift.liveHash} differs from snapshot ${snapshot.hash}`,
      )
    }
    if (drift.removedChecklistItems.length > 0) {
      lines.push(`${ISSUE_SNAPSHOT_REMOVED_LABEL} ${drift.removedChecklistItems.join("; ")}`)
    }
  }
  lines.push(ISSUE_SNAPSHOT_BODY_LABEL, snapshot.body)
  return lines.join("\n")
}
