import { basename, dirname, isAbsolute, resolve } from "node:path"
import {
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_TOOL_NAMES,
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
