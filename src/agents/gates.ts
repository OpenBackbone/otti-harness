import { basename, dirname, isAbsolute, resolve } from "node:path"
import {
  AUTO_REVIEW_HEADER_PATTERN,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_TOOL_NAMES,
  REVIEW_VERDICT_APPROVE_LINE,
  REVIEW_VERDICT_CHANGES_LINE,
  fullToolName,
} from "../constants"
import type { SessionContext } from "./context"
import { isDiscussionAgent } from "./service"
import { isPathInsideDirectory, isStrictlyInsideDirectory, isSymlinkOrUnverifiablePath } from "../task/policy"

/** Shell commands that never change state, allowed for read-only roles. */
const READ_ONLY_COMMANDS = new Set(["ls", "cat", "head", "tail", "pwd", "echo", "printf", "true", "grep", "rg", "wc", "stat", "file", "du", "df", "ps", "date", "whoami", "hostname", "uname"])
/** Git subcommands that never change state, allowed for read-only roles. */
const READ_ONLY_GIT_SUBCOMMANDS = new Set(["status", "log", "diff", "show", "branch", "rev-parse", "ls-files", "grep", "blame", "describe"])
/** `find` predicates that write files or run commands. */
const MUTATING_FIND_PREDICATES = new Set(["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprintf", "-fls"])
/** Splits a shell command line into segments joined by pipes or sequencing operators. */
const SHELL_SEGMENT_SEPARATOR = /&&|\|\||[;|\n]/
/** Matches one leading environment assignment in a shell segment. */
const ENVIRONMENT_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** Git options that write output to files or run external commands. */
const MUTATING_GIT_OPTIONS = /^--(output|extcmd|ext-diff|textconv|open-files-in-pager)(=|$)/
/** Shell syntax this predicate cannot validate (expansion, substitution, redirection, backgrounding). */
const UNSUPPORTED_SHELL_SYNTAX = /[$`<>&*?"'\\]/
/** `git branch` flags that only list branches. */
const READ_ONLY_BRANCH_FLAGS = new Set(["--list", "-l", "-a", "--all", "-r", "--remotes", "-v", "--verbose", "--show-current", "--column", "--no-column"])

/** Reports whether `git branch` arguments only list branches. */
function isReadOnlyBranchArguments(args: readonly string[]): boolean {
  let positional: string | undefined
  for (let index = 0; index < args.length; index++) {
    const token = args[index]!
    if (token === "--format") { index++; continue }
    if (token.startsWith("--format=") || READ_ONLY_BRANCH_FLAGS.has(token)) continue
    if (token.startsWith("-") || positional !== undefined) return false
    positional = token
  }
  return positional === undefined || args.includes("--list") || args.includes("-l")
}

/** Reports whether every segment of a shell command is a validated read-only form. */
export function isReadOnlyShellCommand(command: string): boolean {
  if (UNSUPPORTED_SHELL_SYNTAX.test(command)) return false
  for (const rawSegment of command.split(SHELL_SEGMENT_SEPARATOR)) {
    const tokens = rawSegment.trim().split(/\s+/).filter(Boolean)
    while (tokens.length > 0 && ENVIRONMENT_ASSIGNMENT.test(tokens[0]!)) tokens.shift()
    if (tokens.length === 0) continue
    const name = tokens[0]!.split("/").pop()!
    if (name === "git") {
      if (!READ_ONLY_GIT_SUBCOMMANDS.has(tokens[1] ?? "")) return false
      if (tokens.slice(2).some((token) => MUTATING_GIT_OPTIONS.test(token))) return false
      if (tokens[1] === "branch" && !isReadOnlyBranchArguments(tokens.slice(2))) return false
      continue
    }
    if (name === "find" && tokens.some((token) => MUTATING_FIND_PREDICATES.has(token))) return false
    if (!READ_ONLY_COMMANDS.has(name)) return false
  }
  return true
}

/** Inputs for the editing-gate decision. */
export interface GroupEditGateInput {
  context: SessionContext | undefined
  agent: string
  discussionAgents: readonly string[]
  resources: readonly string[]
  locationDirectory: string
  worktreeRoot: string
}

/**
 * Resolves the worktree root and workspace root the gate verifies against. A session
 * moved into the recorded group worktree reports that worktree as its location, so
 * both roots are derived from the recorded path; otherwise they come from the location.
 */
function getGateWorktreeRoot(
  locationDirectory: string,
  worktreeRoot: string,
  worktreePath: string,
): { rootPath: string; workspaceRoot: string } {
  const rootPath = resolve(locationDirectory, worktreeRoot)
  const fallback = { rootPath, workspaceRoot: locationDirectory }
  if (!isPathInsideDirectory(locationDirectory, worktreePath) || isAbsolute(worktreeRoot)) return fallback
  const segments = worktreeRoot.split(/[\\/]+/).filter((segment) => segment.length > 0 && segment !== ".")
  if (segments.some((segment) => segment === "..")) return fallback
  let workspaceRoot = dirname(worktreePath)
  for (const segment of [...segments].reverse()) {
    if (basename(workspaceRoot) !== segment) return fallback
    workspaceRoot = dirname(workspaceRoot)
  }
  return { rootPath: dirname(worktreePath), workspaceRoot }
}

/**
 * Returns why an edit is not allowed, or undefined when every resource is inside
 * the started group's recorded, verified worktree. Discussion agents are read-only.
 */
export function getGroupEditDenial(input: GroupEditGateInput): string | undefined {
  const { context, agent, discussionAgents, resources, locationDirectory, worktreeRoot } = input
  if (isDiscussionAgent(agent, discussionAgents)) {
    return `agent '${agent}' is a discussion agent and is read-only; switch to build mode to edit files`
  }
  const group = context?.group
  if (!group) {
    return `no task group in the session Context: call ${fullToolName(GROUP_TOOL_NAMES.groupDraft)} and ${fullToolName(GROUP_TOOL_NAMES.groupStart)} before editing files`
  }
  if (group.state === GROUP_STATE_DRAFT) {
    return `task group '${group.title}' is drafted but not started: call ${fullToolName(GROUP_TOOL_NAMES.groupStart)} in build mode before editing files`
  }
  if (group.state === GROUP_STATE_FINISHED) {
    return `task group '${group.title}' is finished: draft a new group before editing files`
  }
  if (group.replanRequest) {
    return `task group '${group.title}' awaits the owner's replan decision: report the replan to the owner and record their decision with ${fullToolName(GROUP_TOOL_NAMES.groupDecideReplan)} before editing files`
  }
  const worktreePath = context.worktreePath
  if (!worktreePath) {
    return `no verified worktree is recorded for task group '${group.title}': start the group in build mode to allocate one before editing files`
  }
  const { rootPath, workspaceRoot } = getGateWorktreeRoot(locationDirectory, worktreeRoot, worktreePath)
  if (isSymlinkOrUnverifiablePath(rootPath) || isSymlinkOrUnverifiablePath(worktreePath) || !isPathInsideDirectory(rootPath, workspaceRoot) || !isStrictlyInsideDirectory(worktreePath, rootPath)) {
    return `recorded worktree ${worktreePath} is not verified under the worktree root (${rootPath}); refusing to edit outside a verified group worktree`
  }
  for (const resource of resources) {
    const candidate = isAbsolute(resource) ? resolve(resource) : resolve(locationDirectory, resource)
    if (!isPathInsideDirectory(candidate, worktreePath)) {
      return `path ${resource} is outside the task-group worktree (${worktreePath}); edit inside it or start the group there`
    }
  }
  return undefined
}

/** Splits a shell command into per-segment token lists, honoring quotes and rejecting substitution or redirection. */
function parseShellSegments(command: string): string[][] | undefined {
  const segments: string[][] = []
  let tokens: string[] = []
  let token = ""
  let inToken = false
  let quote: string | undefined
  const endToken = (): void => {
    if (inToken) tokens.push(token)
    token = ""
    inToken = false
  }
  const endSegment = (): void => {
    endToken()
    segments.push(tokens)
    tokens = []
  }
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!
    const next = command[index + 1]
    if (quote === "'") {
      if (char === "'") quote = undefined
      else {
        token += char
        inToken = true
      }
      continue
    }
    if (quote === '"') {
      if (char === '"') quote = undefined
      else if (char === "\\" && next !== undefined) {
        token += next
        index++
        inToken = true
      } else if (char === "`" || (char === "$" && next === "(")) return undefined
      else {
        token += char
        inToken = true
      }
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      inToken = true
    } else if (char === "`" || (char === "$" && next === "(") || char === ">" || char === "<") return undefined
    else if (char === "&" || char === "|") {
      if (next === char) index++
      endSegment()
    } else if (char === ";" || char === "\n") endSegment()
    else if (/\s/.test(char)) endToken()
    else {
      token += char
      inToken = true
    }
  }
  if (quote !== undefined) return undefined
  endSegment()
  const nonEmpty = segments.filter((segment) => segment.length > 0)
  return nonEmpty.length > 0 ? nonEmpty : undefined
}

/** Drops leading environment assignments from one segment's tokens. */
function stripLeadingAssignments(tokens: readonly string[]): readonly string[] {
  let start = 0
  while (start < tokens.length && ENVIRONMENT_ASSIGNMENT.test(tokens[start]!)) start++
  return tokens.slice(start)
}

/** Reports whether one tokenized segment is a read-only local command. */
function isReadOnlySegmentTokens(tokens: readonly string[]): boolean {
  const stripped = stripLeadingAssignments(tokens)
  const name = stripped[0]?.split("/").pop()
  if (name === undefined) return false
  if (name === "git") {
    if (!READ_ONLY_GIT_SUBCOMMANDS.has(stripped[1] ?? "")) return false
    if (stripped.slice(2).some((token) => MUTATING_GIT_OPTIONS.test(token))) return false
    if (stripped[1] === "branch" && !isReadOnlyBranchArguments(stripped.slice(2))) return false
    return true
  }
  if (name === "find") return !stripped.some((token) => MUTATING_FIND_PREDICATES.has(token))
  return READ_ONLY_COMMANDS.has(name)
}

/** Forge read subcommands a pr reviewer may run to inspect pull requests and issues. */
const READ_ONLY_FORGE_VERBS = new Set(["view", "diff", "list", "checks", "status"])

/** Reports whether one tokenized segment only reads forge state through `gt` or `gh`. */
function isReadOnlyForgeSegment(tokens: readonly string[]): boolean {
  const stripped = stripLeadingAssignments(tokens)
  const name = stripped[0]?.split("/").pop()
  if (name !== "gt" && name !== "gh") return false
  const [resource, verb, subverb] = [stripped[1], stripped[2], stripped[3]]
  if (resource !== "pr" && resource !== "issue") return false
  if (verb !== undefined && READ_ONLY_FORGE_VERBS.has(verb)) return true
  return resource === "issue" && verb === "comment" && subverb === "list"
}

/** Extracts the comment body from `gt`/`gh` comment tokens, positional or behind a body flag. */
function readForgeCommentBody(name: string, tokens: readonly string[]): string | undefined {
  const bodyFlagIndex = tokens.findIndex(
    (token) => token === "--body" || token === "-m" || token === "-b" || token.startsWith("--body="),
  )
  if (bodyFlagIndex >= 0) {
    const flag = tokens[bodyFlagIndex]!
    if (flag.startsWith("--body=")) return flag.slice("--body=".length)
    return tokens[bodyFlagIndex + 1]
  }
  if (name === "gt") return tokens.slice(4).join(" ")
  return undefined
}

/** Reports whether one tokenized segment posts a well-formed Auto-Review verdict comment. */
function isReviewCommentSegment(tokens: readonly string[]): boolean {
  const stripped = stripLeadingAssignments(tokens)
  const name = stripped[0]?.split("/").pop()
  if (name !== "gt" && name !== "gh") return false
  if (stripped[1] !== "pr" || stripped[2] !== "comment") return false
  const ref = stripped[3]
  if (ref === undefined || ref.startsWith("-")) return false
  const body = readForgeCommentBody(name, stripped)
  if (body === undefined) return false
  const lines = body.split("\n").map((line) => line.trim()).filter((line) => line.length > 0)
  if (lines.length < 3) return false
  if (!AUTO_REVIEW_HEADER_PATTERN.test(lines[0]!)) return false
  const lastLine = lines.at(-1)
  return lastLine === REVIEW_VERDICT_APPROVE_LINE || lastLine === REVIEW_VERDICT_CHANGES_LINE
}

/**
 * Reports whether every segment of a shell command is read-only locally, reads forge
 * state, or posts an Auto-Review verdict — the full shell allowance of a pr reviewer.
 */
export function isForgeReviewShellCommand(command: string): boolean {
  const segments = parseShellSegments(command)
  if (segments === undefined) return false
  return segments.every(
    (tokens) => isReadOnlySegmentTokens(tokens) || isReadOnlyForgeSegment(tokens) || isReviewCommentSegment(tokens),
  )
}
