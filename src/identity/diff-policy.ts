import { extname } from "node:path"
import {
  ADDED_LINE_PREFIX,
  CONTEXT_LINE_PREFIX,
  DELETED_LINE_PREFIX,
  DIFF_HEADER_PREFIX,
  DIFF_LINE_SEPARATOR,
  HUNK_HEADER_PATTERN,
  HUNK_HEADER_PREFIX,
  INVALID_QUOTED_PATH_MESSAGE,
  MAXIMUM_BYTE_VALUE,
  MAXIMUM_OCTAL_DIGITS,
  NO_NEWLINE_PREFIX,
  OCTAL_BASE,
  OCTAL_DIGITS,
  PATH_ESCAPES,
  PATH_ESCAPE_PREFIX,
  QUOTED_PATH_PREFIX,
  SKIP_MARKER_PATTERNS,
  SOURCE_SUFFIXES,
  TARGET_FILE_PREFIX,
  TARGET_NULL_PATH,
  TARGET_REPOSITORY_PREFIX,
  TEST_DIRECTORY_NAMES,
  TAB_SEPARATOR,
  TEST_FILE_PATTERNS,
} from "../constants"
import { HarnessError } from "../errors"
import { splitLines } from "./markdown"

const BINARY_DIFF_FILES_PATTERN = /^Binary files .+ and ("b\/.+"|b\/.+) differ$/
const GIT_BINARY_PATCH_LINE = "GIT binary patch"
const RENAME_TO_PREFIX = "rename to "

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
