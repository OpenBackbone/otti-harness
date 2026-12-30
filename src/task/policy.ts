import { createHash } from "node:crypto"
import { extname, isAbsolute, resolve, sep } from "node:path"
import {
  ADDED_LINE_PREFIX,
  AUTO_PLAN_HEADER,
  AUTO_REVIEW_PREFIX,
  AUTO_TASK_PREFIX,
  BRANCH_NAME_PATTERN,
  BRANCH_SLUG_INVALID,
  BRANCH_SLUG_MAX_LENGTH,
  BRANCH_SLUG_SEPARATOR,
  CONTEXT_LINE_PREFIX,
  DELETED_LINE_PREFIX,
  DIFF_HEADER_PREFIX,
  DIFF_LINE_SEPARATOR,
  EDIT_TOOL_NAMES,
  FENCE_CLOSE_PATTERN,
  FENCE_OPEN_PATTERN,
  FINGERPRINT_ALGORITHM,
  FINGERPRINT_ENCODING,
  HUNK_HEADER_PATTERN,
  HUNK_HEADER_PREFIX,
  INVALID_QUOTED_PATH_MESSAGE,
  ISSUE_REF_PREFIX,
  ISSUE_SNAPSHOT_AUTHOR_LABEL,
  ISSUE_SNAPSHOT_BODY_LABEL,
  ISSUE_SNAPSHOT_DRIFT_LABEL,
  ISSUE_SNAPSHOT_HASH_LABEL,
  ISSUE_SNAPSHOT_HEADER,
  ISSUE_SNAPSHOT_REMOVED_LABEL,
  ISSUE_SNAPSHOT_TITLE_LABEL,
  ISSUE_SNAPSHOT_UNKNOWN_AUTHOR,
  LIST_CODE_PADDING_THRESHOLD,
  LIST_MARKER_PATTERN,
  MARKDOWN_TAB_WIDTH,
  MAXIMUM_BYTE_VALUE,
  MAXIMUM_OCTAL_DIGITS,
  NOTE_SEPARATOR,
  NO_NEWLINE_PREFIX,
  OCTAL_BASE,
  OCTAL_DIGITS,
  PATH_ESCAPES,
  PATH_ESCAPE_PREFIX,
  QUOTED_PATH_PREFIX,
  TASK_CHECKBOX_PATTERN,
  REVIEW_VERDICT_APPROVE_LINE,
  REVIEW_VERDICT_CHANGES_LINE,
  REVIEW_VERDICT_PREFIX,
  SHA_PATTERN,
  SKIP_LINE_BREAK_PATTERN,
  SKIP_MARKER_PATTERNS,
  SOURCE_SUFFIXES,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TAB_SEPARATOR,
  TARGET_FILE_PREFIX,
  TARGET_NULL_PATH,
  TARGET_REPOSITORY_PREFIX,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  TEST_DIRECTORY_NAMES,
  TEST_FILE_PATTERNS,
  FORGE_GITEA,
  FORGE_GITHUB,
  FORGE_LOCAL,
  GITHUB_HOSTNAME,
  fullToolName,
  TOOL_NAMES,
} from "../constants"
import { HarnessError } from "../errors"
import type { IssueSnapshot, TaskState } from "./workflow"

/** A parsed `git diff --numstat` row. */
export interface NumstatEntry {
  path: string
  additions: number
  deletions: number
}

/** One changed file as `git diff --name-status` describes it. */
export interface ChangeFile {
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "other"
  path: string
  previousPath?: string
}

/** The parts of a git remote URL the workflow uses. */
export interface RemoteRepo {
  host: string
  owner: string
  name: string
  label: string
}

/** Normalizes a relative path to slash-separated form without a leading `./`. */
export function normalizePath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//, "")
}

/** Returns the regex body of a glob: `**` crosses directories, `*` and `?` stay in one segment. */
function globToRegExp(pattern: string, caseInsensitive = false): RegExp {
  const normalized = normalizePath(pattern)
  let source = "^"
  let index = 0
  while (index < normalized.length) {
    const char = normalized[index]
    if (char === "*" && normalized[index + 1] === "*") {
      if (normalized[index + 2] === "/") {
        source += "(?:[\\s\\S]*/)?"
        index += 3
        continue
      }
      source += "[\\s\\S]*"
      index += 2
      continue
    }
    if (char === "*") {
      source += "[^/]*"
      index++
      continue
    }
    if (char === "?") {
      source += "[^/]"
      index++
      continue
    }
    source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&")
    index++
  }
  return new RegExp(`${source}$`, caseInsensitive ? "i" : "")
}

/** Reports whether a slash-separated path matches a glob pattern. */
export function matchesGlob(pattern: string, path: string, caseInsensitive = false): boolean {
  return globToRegExp(pattern, caseInsensitive).test(normalizePath(path))
}

/** Reports whether a path matches any configured glob. */
export function matchesAnyGlob(
  patterns: readonly string[],
  path: string,
  caseInsensitive = false,
): boolean {
  return patterns.some((pattern) => matchesGlob(pattern, path, caseInsensitive))
}

/** Reports whether a path is under a test directory or has a test file name. */
export function isTestPath(path: string): boolean {
  const normalized = normalizePath(path)
  const segments = normalized.split("/")
  const directories = segments.slice(0, -1)
  if (directories.some((segment) => TEST_DIRECTORY_NAMES.has(segment.toLowerCase()))) return true
  const name = segments[segments.length - 1] ?? ""
  return TEST_FILE_PATTERNS.some((pattern) => pattern.test(name))
}

/** Reports whether a branch name is safe for git and for worktree paths. */
export function isValidBranchName(branch: string): boolean {
  return BRANCH_NAME_PATTERN.test(branch) && !branch.endsWith("/") && !branch.startsWith("/")
}

/** Builds `<number>-<slug>` from an issue number and title. */
export function deriveBranchName(number: number, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(BRANCH_SLUG_INVALID, BRANCH_SLUG_SEPARATOR)
    .replace(/^-+|-+$/g, "")
    .slice(0, BRANCH_SLUG_MAX_LENGTH)
    .replace(/-+$/g, "")
  return slug.length > 0 ? `${number}${BRANCH_SLUG_SEPARATOR}${slug}` : `${number}`
}

/** Returns the repository short name used in repository-specific policy maps. */
export function getRepositoryShortName(repoLabel: string): string {
  const parts = repoLabel.split("/")
  return parts[parts.length - 1] ?? repoLabel
}

/** Combines global protected globs with the short-name repository's own globs. */
export function getProtectedPathsForRepo(
  protectedPaths: readonly string[],
  repositoryProtectedPaths: Readonly<Record<string, readonly string[]>>,
  repoLabel: string,
): string[] {
  const extra = repositoryProtectedPaths[getRepositoryShortName(repoLabel)] ?? []
  return [...protectedPaths, ...extra]
}

/** Resolves a rename path as `git diff --numstat` prints it to its target path. */
export function getNumstatTargetPath(path: string): string {
  const braced = path.replace(/\{[^{}]* => ([^{}]*)\}/, "$1")
  if (braced !== path) return braced
  const arrow = path.lastIndexOf(" => ")
  return arrow >= 0 ? path.slice(arrow + 4) : path
}

/** Splits text output into trimmed non-empty lines. */
function nonEmptyLines(output: string): string[] {
  return output
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
}

/** Decodes Git's C-style quoted path when a path field was printed quoted. */
function decodeGitPath(path: string): string {
  return path.startsWith(QUOTED_PATH_PREFIX) ? decodeQuotedPath(path) : path
}

/** Parses a numstat path field that may hold a quoted rename target. */
function parseNumstatPath(rawPath: string): string {
  return decodeGitPath(getNumstatTargetPath(rawPath))
}

/** Parses `git diff --numstat` output; binary rows with `-` counts add zero lines. */
export function parseNumstat(output: string): NumstatEntry[] {
  return nonEmptyLines(output)
    .map((line) => {
      const [added, deleted, ...pathParts] = line.split("\t")
      const path = parseNumstatPath(pathParts.join("\t"))
      const additions = added === "-" ? 0 : Number.parseInt(added, 10)
      const deletions = deleted === "-" ? 0 : Number.parseInt(deleted, 10)
      if (!path || Number.isNaN(additions) || Number.isNaN(deletions)) {
        throw new HarnessError(`unexpected numstat row: ${line}`)
      }
      return { path, additions, deletions }
    })
}

const NAME_STATUS_CODES: Readonly<Record<string, ChangeFile["status"]>> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "other",
}

/** Parses `git diff --name-status --find-renames` output. */
export function parseNameStatus(output: string): ChangeFile[] {
  return nonEmptyLines(output)
    .map((line) => {
      const parts = line.split("\t")
      const code = parts[0]?.[0] ?? ""
      const status = NAME_STATUS_CODES[code] ?? "other"
      if (status === "renamed" || status === "copied") {
        const previousPath = decodeGitPath(parts[1] ?? "")
        const path = decodeGitPath(parts[2] ?? "")
        if (!previousPath || !path) throw new HarnessError(`unexpected name-status row: ${line}`)
        return { status, path, previousPath }
      }
      const path = decodeGitPath(parts[1] ?? "")
      if (!path) throw new HarnessError(`unexpected name-status row: ${line}`)
      return { status, path }
    })
}

/** Every path a change touches, including the old side of a rename or copy. */
export function getChangePaths(file: ChangeFile): string[] {
  return file.previousPath === undefined ? [file.path] : [file.previousPath, file.path]
}

/** Checks a pull request diff against the configured merge policy and returns every violation. */
export function evaluateMergePolicy(input: {
  files: readonly ChangeFile[]
  numstat: readonly NumstatEntry[]
  protectedPaths: readonly string[]
  generatedPaths: readonly string[]
  maxChangedLines: number
  protectTests: boolean
}): string[] {
  const violations: string[] = []
  if (input.files.length === 0) violations.push("empty diff")
  for (const file of input.files) {
    for (const path of getChangePaths(file)) {
      if (matchesAnyGlob(input.protectedPaths, path, true)) violations.push(`protected path: ${path}`)
    }
    if (!input.protectTests) continue
    if (file.status === "deleted" && isTestPath(file.path)) {
      violations.push(`deleted test file: ${file.path}`)
    }
    if (
      file.status === "renamed" &&
      file.previousPath &&
      isTestPath(file.previousPath) &&
      !isTestPath(file.path)
    ) {
      violations.push(`deleted test file: ${file.previousPath}`)
    }
  }
  const changedLines = input.numstat
    .filter((entry) => !matchesAnyGlob(input.generatedPaths, entry.path, true))
    .reduce((total, entry) => total + entry.additions + entry.deletions, 0)
  if (changedLines > input.maxChangedLines) {
    violations.push(`over ${input.maxChangedLines} changed non-generated lines: ${changedLines}`)
  }
  return violations
}

/** A line added by a unified diff: its file, new-file line number, and text. */
export interface AddedLine {
  path: string
  line: number
  text: string
}

function decodeQuotedPath(quoted: string): string {
  if (
    quoted.length < 2 ||
    !quoted.startsWith(QUOTED_PATH_PREFIX) ||
    !quoted.endsWith(QUOTED_PATH_PREFIX)
  ) {
    throw new HarnessError(INVALID_QUOTED_PATH_MESSAGE)
  }
  const bytes: number[] = []
  let index = 1
  const end = quoted.length - 1
  while (index < end) {
    const char = quoted[index]
    if (char !== PATH_ESCAPE_PREFIX) {
      for (const byte of new TextEncoder().encode(char)) bytes.push(byte)
      index++
      continue
    }
    index++
    if (index >= end) throw new HarnessError(INVALID_QUOTED_PATH_MESSAGE)
    const escape = quoted[index]
    if (escape in PATH_ESCAPES) {
      for (const byte of new TextEncoder().encode(PATH_ESCAPES[escape])) bytes.push(byte)
      index++
      continue
    }
    if (OCTAL_DIGITS.has(escape)) {
      const start = index
      while (index < end && index - start < MAXIMUM_OCTAL_DIGITS && OCTAL_DIGITS.has(quoted[index])) {
        index++
      }
      const value = Number.parseInt(quoted.slice(start, index), OCTAL_BASE)
      if (value > MAXIMUM_BYTE_VALUE) throw new HarnessError(INVALID_QUOTED_PATH_MESSAGE)
      bytes.push(value)
      continue
    }
    throw new HarnessError(INVALID_QUOTED_PATH_MESSAGE)
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes))
  } catch {
    throw new HarnessError(INVALID_QUOTED_PATH_MESSAGE)
  }
}

function stripTargetPrefix(raw: string): string {
  const decoded = decodeGitPath(raw)
  return decoded.startsWith(TARGET_REPOSITORY_PREFIX)
    ? decoded.slice(TARGET_REPOSITORY_PREFIX.length)
    : decoded
}

function parseDiffTargetPath(line: string): string | undefined {
  let target = line.slice(TARGET_FILE_PREFIX.length)
  if (target === TARGET_NULL_PATH) return undefined
  if (target.endsWith(TAB_SEPARATOR)) target = target.slice(0, -1)
  return stripTargetPrefix(target)
}

function parseDiffHeaderDestination(headerLine: string): string | undefined {
  const rest = headerLine.slice(DIFF_HEADER_PREFIX.length)
  if (rest.endsWith(QUOTED_PATH_PREFIX)) {
    let index = rest.length - 2
    while (index >= 0) {
      if (rest[index] === QUOTED_PATH_PREFIX) {
        let backslashes = 0
        for (let pos = index - 1; pos >= 0 && rest[pos] === PATH_ESCAPE_PREFIX; pos--) backslashes++
        if (backslashes % 2 === 0) return normalizePath(stripTargetPrefix(rest.slice(index)))
      }
      index--
    }
    return undefined
  }
  const parts = rest.split(" ")
  if (parts.length === 2 && parts[1].startsWith(TARGET_REPOSITORY_PREFIX)) {
    return normalizePath(stripTargetPrefix(parts[1]))
  }
  const separator = ` ${TARGET_REPOSITORY_PREFIX}`
  if (rest.startsWith("a/")) {
    const body = rest.slice(2)
    for (let pos = body.indexOf(separator); pos !== -1; pos = body.indexOf(separator, pos + 1)) {
      if (body.slice(0, pos) === body.slice(pos + separator.length)) {
        return normalizePath(body.slice(0, pos))
      }
    }
  }
  const lastIndex = rest.lastIndexOf(separator)
  return lastIndex === -1 ? undefined : normalizePath(stripTargetPrefix(rest.slice(lastIndex + 1)))
}

function parseHunkStart(line: string): number {
  const match = HUNK_HEADER_PATTERN.exec(line)
  if (!match) throw new HarnessError(`malformed PR diff hunk: ${line}`)
  return Number.parseInt(match[1], 10)
}

const BINARY_DIFF_FILES_PATTERN = /^Binary files .+ and ("b\/.+"|b\/.+) differ$/
const GIT_BINARY_PATCH_LINE = "GIT binary patch"
const RENAME_TO_PREFIX = "rename to "

function stripTrailingCarriageReturn(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line
}

function scanUnifiedDiff(diffText: string): {
  added: AddedLine[]
  binaryPaths: Set<string>
  truncated: boolean
} {
  const added: AddedLine[] = []
  const binaryPaths = new Set<string>()
  const lines = diffText.split(DIFF_LINE_SEPARATOR)
  let inSection = false
  let headerDestination: string | undefined
  let renameDestination: string | undefined
  let binarySectionConflict = false
  let currentPath: string | undefined
  let inHunk = false
  let newLine = 0
  let truncated = false
  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index]
    const headerLine = stripTrailingCarriageReturn(rawLine)
    const isUnterminated = index === lines.length - 1
    if (headerLine.startsWith(DIFF_HEADER_PREFIX)) {
      inSection = true
      headerDestination = parseDiffHeaderDestination(headerLine)
      renameDestination = undefined
      binarySectionConflict = false
      currentPath = undefined
      inHunk = false
      continue
    }
    if (!inHunk) {
      if (inSection && headerLine.startsWith(TARGET_FILE_PREFIX)) {
        currentPath = parseDiffTargetPath(headerLine)
        if (currentPath !== undefined) {
          const target = normalizePath(currentPath)
          if (
            (headerDestination !== undefined && target !== headerDestination) ||
            (renameDestination !== undefined && target !== renameDestination)
          ) {
            binarySectionConflict = true
          }
        }
        continue
      }
      if (inSection && headerLine.startsWith(RENAME_TO_PREFIX)) {
        currentPath = decodeGitPath(headerLine.slice(RENAME_TO_PREFIX.length))
        renameDestination = normalizePath(currentPath)
        if (headerDestination !== undefined && renameDestination !== headerDestination) {
          binarySectionConflict = true
        }
        continue
      }
      const binaryMatch = BINARY_DIFF_FILES_PATTERN.exec(headerLine)
      if (binaryMatch && inSection && !binarySectionConflict && headerDestination !== undefined) {
        const destination = normalizePath(stripTargetPrefix(binaryMatch[1]))
        if (destination === headerDestination) binaryPaths.add(headerDestination)
        continue
      }
      if (
        headerLine === GIT_BINARY_PATCH_LINE &&
        inSection &&
        !binarySectionConflict &&
        headerDestination !== undefined
      ) {
        binaryPaths.add(headerDestination)
        continue
      }
      if (headerLine.startsWith(HUNK_HEADER_PREFIX)) {
        if (isUnterminated) {
          truncated = true
          continue
        }
        newLine = parseHunkStart(headerLine)
        inHunk = true
      }
      continue
    }
    if (headerLine.startsWith(HUNK_HEADER_PREFIX)) {
      if (isUnterminated) {
        truncated = true
        continue
      }
      newLine = parseHunkStart(headerLine)
      continue
    }
    if (
      isUnterminated &&
      (rawLine.startsWith(ADDED_LINE_PREFIX) ||
        rawLine.startsWith(DELETED_LINE_PREFIX) ||
        rawLine.startsWith(CONTEXT_LINE_PREFIX))
    ) {
      truncated = true
    }
    if (rawLine.startsWith(ADDED_LINE_PREFIX)) {
      if (currentPath !== undefined) added.push({ path: currentPath, line: newLine, text: rawLine.slice(1) })
      newLine++
      continue
    }
    if (rawLine.startsWith(DELETED_LINE_PREFIX) || rawLine.startsWith(NO_NEWLINE_PREFIX)) continue
    if (rawLine.startsWith(CONTEXT_LINE_PREFIX)) newLine++
  }
  return { added, binaryPaths, truncated }
}

/** Extracts the added lines of a unified diff, validating its structure. */
export function getAddedDiffLines(diffText: string): AddedLine[] {
  return scanUnifiedDiff(diffText).added
}

/** Reports missing or truncated diff coverage for non-generated source files with reported additions. */
export function checkSourceDiffCoverage(
  diffText: string,
  files: readonly { filename: string; status: string; additions: number }[],
  generatedPaths: readonly string[],
): string | undefined {
  const { added, binaryPaths, truncated } = scanUnifiedDiff(diffText)
  if (truncated) return "incomplete PR diff: truncated hunk at EOF"
  const counts = new Map<string, number>()
  for (const entry of added) {
    const key = normalizePath(entry.path)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const file of files) {
    if (file.status === "deleted" || file.additions === 0) continue
    if (matchesAnyGlob(generatedPaths, file.filename, true)) continue
    const key = normalizePath(file.filename)
    if (!SOURCE_SUFFIXES.has(extname(key).toLowerCase())) continue
    if (binaryPaths.has(key) && (counts.get(key) ?? 0) === 0) continue
    const actual = counts.get(key) ?? 0
    if (actual !== file.additions) {
      return `incomplete PR diff for ${file.filename}: expected ${file.additions} added lines, got ${actual}`
    }
  }
  return undefined
}

const TRAILING_LINE_BREAK_PATTERN = /(?:\r\n|[\r\n\f\v\u001c\u001d\u001e\u0085\u2028\u2029])$/

/** Splits text on Python-compatible line boundaries, treating CRLF as a single break. */
export function splitLines(text: string): string[] {
  if (text.length === 0) return []
  return text.replace(TRAILING_LINE_BREAK_PATTERN, "").split(SKIP_LINE_BREAK_PATTERN)
}

/** Reports added skip/ignore markers in source files, excluding generated paths. */
export function checkSkipMarkers(diffText: string, generatedPaths: readonly string[]): string[] {
  const violations: string[] = []
  for (const added of getAddedDiffLines(diffText)) {
    if (matchesAnyGlob(generatedPaths, added.path, true)) continue
    if (!SOURCE_SUFFIXES.has(extname(normalizePath(added.path)).toLowerCase())) continue
    const pieces = splitLines(added.text)
    if (
      !pieces.some((piece) => SKIP_MARKER_PATTERNS.some((pattern) => pattern.test(piece)))
    ) {
      continue
    }
    violations.push(`added skip/ignore marker: ${added.path}:${added.line}: ${added.text.trim()}`)
  }
  return violations
}

/** Reports whether any label matches the configured needs-human labels, case-insensitively. */
export function hasBlockingLabel(labels: readonly string[], configured: readonly string[]): string | undefined {
  const wanted = new Set(configured.map((label) => label.toLowerCase()))
  return labels.find((label) => wanted.has(label.toLowerCase()))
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

/** Maps a provider to its model family; an unmapped provider is its own family. */
export function getModelFamily(providerID: string, providerFamilies: Readonly<Record<string, string>>): string {
  return (providerFamilies[providerID] ?? providerID).toLowerCase()
}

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

/** Reports why a PR body lacks the single expected task marker line, or undefined when it is valid. */
export function checkPullRequestBody(body: string, taskRef: string): string | undefined {
  const marker = `${AUTO_TASK_PREFIX}: ${taskRef}`
  const markers = splitLines(body).filter((line) => line.startsWith(`${AUTO_TASK_PREFIX}:`))
  if (markers.length === 1 && markers[0] === marker) return undefined
  return `pull request body needs exactly one line '${marker}'`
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
    const inside = worktrees.some((root) => candidate === root || candidate.startsWith(`${root}${sep}`))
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

/** Matches an opening CommonMark fenced code block line and returns its marker, if valid. */
export function matchOpeningFence(line: string): string | undefined {
  const match = FENCE_OPEN_PATTERN.exec(line)
  if (!match) return undefined
  const [, marker, info] = match
  if (marker[0] === "`" && info.includes("`")) return undefined
  return marker
}

/** Reports whether a line closes an active CommonMark fenced code block. */
export function isClosingFence(line: string, activeFence: string): boolean {
  const match = FENCE_CLOSE_PATTERN.exec(line)
  if (!match) return false
  const marker = match[1]
  return marker[0] === activeFence[0] && marker.length >= activeFence.length
}

function expandLeadingTabs(line: string, startColumn = 0): string {
  const leading = /^[ \t]*/.exec(line)?.[0] ?? ""
  if (!leading.includes("\t")) return line
  let column = startColumn
  let expanded = ""
  for (const ch of leading) {
    const width = ch === "\t" ? MARKDOWN_TAB_WIDTH - (column % MARKDOWN_TAB_WIDTH) : 1
    expanded += " ".repeat(width)
    column += width
  }
  return expanded + line.slice(leading.length)
}

function countLeadingSpaces(line: string): number {
  let index = 0
  while (index < line.length && line[index] === " ") index++
  return index
}

function parseListItem(
  content: string,
  containerIndent: number,
): { itemIndent: number; rest: string } | undefined {
  const match = LIST_MARKER_PATTERN.exec(content)
  if (!match) return undefined
  const markerIndent = match[1].length
  const fullPrefix = match[0]
  const rawPadding = match[2]
  const markerWidth = fullPrefix.length - markerIndent - rawPadding.length
  const markerEndColumn = containerIndent + markerIndent + markerWidth
  const expandedPadding = expandLeadingTabs(rawPadding, markerEndColumn)
  const rawPaddingWidth = expandedPadding.length
  const restAfterMarker = content.slice(markerIndent + markerWidth + rawPadding.length)
  const isEmptyOrCodePadding =
    rawPaddingWidth === 0 || rawPaddingWidth >= LIST_CODE_PADDING_THRESHOLD
  const paddingWidth = isEmptyOrCodePadding ? 1 : rawPaddingWidth
  const rest = isEmptyOrCodePadding
    ? expandedPadding.slice(paddingWidth) + restAfterMarker
    : restAfterMarker
  return { itemIndent: markerEndColumn + paddingWidth, rest }
}

/** One content unit emitted by `walkMarkdownContent`. */
export interface MarkdownContentLine {
  content: string
  inList: boolean
  isItemStart: boolean
  inFence: boolean
}

/**
 * Walks Markdown lines tracking CommonMark fenced code blocks (including fences nested
 * inside list items and same-line list openers), expanding leading tabs at tab stops.
 * Return `false` from `visit` to stop early.
 */
export function walkMarkdownContent(
  markdown: string,
  visit: (line: MarkdownContentLine) => boolean | void,
): void {
  const listIndents: number[] = []
  let activeFence: { marker: string; listIndent: number } | undefined
  for (const rawLine of splitLines(markdown)) {
    const line = expandLeadingTabs(rawLine)
    if (line.trim().length === 0) continue
    const leadingSpaces = countLeadingSpaces(line)
    if (activeFence !== undefined) {
      if (leadingSpaces >= activeFence.listIndent) {
        const inner = line.slice(activeFence.listIndent)
        if (isClosingFence(inner, activeFence.marker)) {
          activeFence = undefined
        } else if (
          visit({ content: inner, inList: listIndents.length > 0, isItemStart: false, inFence: true }) ===
          false
        ) {
          return
        }
        continue
      }
      activeFence = undefined
    }
    while (listIndents.length > 0 && leadingSpaces < listIndents[listIndents.length - 1]!) {
      listIndents.pop()
    }
    let containerIndent = listIndents[listIndents.length - 1] ?? 0
    let content = line.slice(containerIndent)
    while (true) {
      const item = parseListItem(content, containerIndent)
      if (!item) {
        const opening = matchOpeningFence(content)
        if (opening) {
          activeFence = { marker: opening, listIndent: containerIndent }
          break
        }
        if (visit({ content, inList: listIndents.length > 0, isItemStart: false, inFence: false }) === false) {
          return
        }
        break
      }
      listIndents.push(item.itemIndent)
      const opening = matchOpeningFence(item.rest)
      if (opening) {
        activeFence = { marker: opening, listIndent: item.itemIndent }
        break
      }
      const nextItem = parseListItem(item.rest, item.itemIndent)
      if (!nextItem) {
        if (visit({ content: item.rest, inList: true, isItemStart: true, inFence: false }) === false) return
        break
      }
      containerIndent = item.itemIndent
      content = item.rest
    }
  }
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
