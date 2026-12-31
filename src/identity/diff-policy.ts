import {
  INVALID_QUOTED_PATH_MESSAGE,
  MAXIMUM_BYTE_VALUE,
  MAXIMUM_OCTAL_DIGITS,
  OCTAL_BASE,
  OCTAL_DIGITS,
  PATH_ESCAPE_PREFIX,
  PATH_ESCAPES,
  QUOTED_PATH_PREFIX,
  TEST_DIRECTORY_NAMES,
  TEST_FILE_PATTERNS,
} from "../constants"
import { HarnessError } from "../errors"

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
export function decodeGitPath(path: string): string {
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
