import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { commandFailureDetail, runOrThrow, type CommandResult, type CommandRunner } from "../command"
import {
  GIT_ADD,
  GIT_BRANCH,
  GIT_DIFF,
  GIT_FETCH,
  GIT_FF_ONLY,
  GIT_FIND_RENAMES,
  GIT_FORCE_DELETE,
  GIT_GET_URL,
  GIT_HEAD,
  GIT_IS_ANCESTOR,
  GIT_LOCAL_BRANCH_PREFIX,
  GIT_MERGE,
  GIT_MERGE_BASE,
  GIT_NAME_STATUS,
  GIT_NUMSTAT,
  GIT_PORCELAIN,
  GIT_PUSH,
  GIT_QUIET,
  GIT_REMOTE,
  GIT_REMOVE,
  GIT_REV_PARSE,
  GIT_SET_UPSTREAM,
  GIT_SHOW_CURRENT,
  GIT_SHOW_TOPLEVEL,
  GIT_STATUS,
  GIT_THREE_DOT,
  GIT_UNIFIED_ZERO,
  GIT_VERIFY,
  GIT_WORKTREE,
  ORIGIN_REMOTE,
  SHA_PATTERN,
} from "../constants"
import { HarnessError } from "../errors"
import type { BinariesOptions } from "../options"

export interface GitCallOptions {
  cwd: string
  binaries: BinariesOptions
}

/** Runs one git command through the configured binary and the shared runner. */
function runGit(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
  args: readonly string[],
  purpose: string,
): Promise<string> {
  return runOrThrow(runner, binaries.git, args, { cwd, purpose })
}

/** Resolves a directory to the absolute root of its git checkout. */
export async function getRepositoryRoot(
  runner: CommandRunner,
  binaries: BinariesOptions,
  directory: string,
): Promise<string> {
  const output = await runOrThrow(runner, binaries.git, [GIT_REV_PARSE, GIT_SHOW_TOPLEVEL], {
    cwd: directory,
    purpose: "git rev-parse --show-toplevel",
  })
  if (output.length === 0) throw new HarnessError(`no git repository at ${directory}`)
  return resolve(output)
}

/** Returns the origin remote URL, or undefined when the repository has no origin. */
export async function getRemoteUrl(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
): Promise<string | undefined> {
  const result = await runner(binaries.git, [GIT_REMOTE, GIT_GET_URL, ORIGIN_REMOTE], { cwd })
  if (result.exitCode !== 0) return undefined
  const url = result.stdout.trim()
  return url.length > 0 ? url : undefined
}

type GitCommand = (runner: CommandRunner, binaries: BinariesOptions, cwd: string) => Promise<void>

/** Builds a git command that ignores stdout and resolves when the command succeeds. */
function createGitCommand(args: readonly string[], purpose: string): GitCommand {
  return async (runner, binaries, cwd) => {
    await runGit(runner, binaries, cwd, args, purpose)
  }
}

/** Fetches origin so base branches and diff ranges are current. */
export const fetchOrigin: GitCommand = createGitCommand([GIT_FETCH, ORIGIN_REMOTE], "git fetch origin")

/** Returns the base ref used for diffs: the remote-tracking branch when origin exists. */
export function getBaseRef(hasOrigin: boolean, baseBranch: string): string {
  return hasOrigin ? `${ORIGIN_REMOTE}/${baseBranch}` : baseBranch
}

/** Returns the full commit SHA of HEAD. */
export async function getHeadSha(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
): Promise<string> {
  const output = await runOrThrow(runner, binaries.git, [GIT_REV_PARSE, GIT_HEAD], {
    cwd,
    purpose: "git rev-parse HEAD",
  })
  if (!SHA_PATTERN.test(output)) throw new HarnessError(`unexpected HEAD commit: ${output}`)
  return output
}

/** Reports whether the checkout has no staged, unstaged, or untracked changes. */
export async function isWorktreeClean(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
): Promise<boolean> {
  const output = await runOrThrow(runner, binaries.git, [GIT_STATUS, GIT_PORCELAIN], {
    cwd,
    purpose: "git status --porcelain",
  })
  return output.length === 0
}

/** Adds a linked worktree for a new branch from the given base ref. */
export async function createWorktree(
  runner: CommandRunner,
  binaries: BinariesOptions,
  sourceRepo: string,
  worktreePath: string,
  branch: string,
  baseRef: string,
): Promise<void> {
  if (existsSync(worktreePath)) {
    throw new HarnessError(`worktree path already exists: ${worktreePath}`)
  }
  await runOrThrow(runner, binaries.git, [GIT_WORKTREE, GIT_ADD, worktreePath, "-b", branch, baseRef], {
    cwd: sourceRepo,
    purpose: "git worktree add",
  })
}

/** Removes a linked worktree; a missing worktree is already clean. */
export async function removeWorktree(
  runner: CommandRunner,
  binaries: BinariesOptions,
  sourceRepo: string,
  worktreePath: string,
): Promise<void> {
  if (!existsSync(worktreePath)) return
  await runOrThrow(runner, binaries.git, [GIT_WORKTREE, GIT_REMOVE, worktreePath], {
    cwd: sourceRepo,
    purpose: "git worktree remove",
  })
}

async function verifyLocalBranch(
  runner: CommandRunner,
  binaries: BinariesOptions,
  sourceRepo: string,
  branch: string,
): Promise<CommandResult> {
  return runner(
    binaries.git,
    [GIT_REV_PARSE, GIT_VERIFY, GIT_QUIET, `${GIT_LOCAL_BRANCH_PREFIX}${branch}`],
    { cwd: sourceRepo },
  )
}

/** Reports whether the repository still has a local branch with this exact name. */
export async function doesLocalBranchExist(
  runner: CommandRunner,
  binaries: BinariesOptions,
  sourceRepo: string,
  branch: string,
): Promise<boolean> {
  return (await verifyLocalBranch(runner, binaries, sourceRepo, branch)).exitCode === 0
}

/** Returns the commit SHA of a local branch, or undefined when the branch is absent. */
export async function getLocalBranchSha(
  runner: CommandRunner,
  binaries: BinariesOptions,
  sourceRepo: string,
  branch: string,
): Promise<string | undefined> {
  const result = await verifyLocalBranch(runner, binaries, sourceRepo, branch)
  if (result.exitCode !== 0) return undefined
  const sha = result.stdout.trim()
  return sha.length > 0 ? sha : undefined
}

/** Force-deletes a local branch after its work has been merged or rolled back. */
export async function deleteLocalBranch(
  runner: CommandRunner,
  binaries: BinariesOptions,
  sourceRepo: string,
  branch: string,
): Promise<void> {
  await runOrThrow(runner, binaries.git, [GIT_BRANCH, GIT_FORCE_DELETE, branch], {
    cwd: sourceRepo,
    purpose: "git branch -D",
  })
}

/** Returns the branch currently checked out in a repository, or an empty string when detached. */
export async function getCurrentBranch(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
): Promise<string> {
  return runGit(runner, binaries, cwd, [GIT_BRANCH, GIT_SHOW_CURRENT], "git branch --show-current")
}

/** Fast-forwards the checked-out branch to another local branch. */
export async function mergeFastForward(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
  branch: string,
): Promise<void> {
  await runGit(runner, binaries, cwd, [GIT_MERGE, GIT_FF_ONLY, branch], "git merge --ff-only")
}

/** Reports whether one commit is an ancestor of another; other git failures throw. */
export async function isAncestor(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
  ancestor: string,
  descendant: string,
): Promise<boolean> {
  const result = await runner(
    binaries.git,
    [GIT_MERGE_BASE, GIT_IS_ANCESTOR, ancestor, descendant],
    { cwd },
  )
  if (result.exitCode === 0) return true
  if (result.exitCode === 1) return false
  throw new HarnessError(`git merge-base --is-ancestor failed: ${commandFailureDetail(result)}`)
}

/** Pushes the current branch to origin and sets its upstream. */
export const pushBranch: GitCommand = createGitCommand(
  [GIT_PUSH, GIT_SET_UPSTREAM, ORIGIN_REMOTE, GIT_HEAD],
  "git push",
)

export interface DiffOutput {
  nameStatus: string
  numstat: string
  unified: string
}

/** Returns the three git diff formats the merge policy reads, against the merge base. */
export async function getDiffOutput(
  runner: CommandRunner,
  binaries: BinariesOptions,
  cwd: string,
  baseRef: string,
): Promise<DiffOutput> {
  const range = `${baseRef}${GIT_THREE_DOT}${GIT_HEAD}`
  const nameStatus = await runOrThrow(
    runner,
    binaries.git,
    [GIT_DIFF, GIT_NAME_STATUS, GIT_FIND_RENAMES, range],
    { cwd, purpose: "git diff --name-status" },
  )
  const numstat = await runOrThrow(
    runner,
    binaries.git,
    [GIT_DIFF, GIT_NUMSTAT, GIT_FIND_RENAMES, range],
    { cwd, purpose: "git diff --numstat" },
  )
  const unified = await runOrThrow(
    runner,
    binaries.git,
    [GIT_DIFF, GIT_UNIFIED_ZERO, range],
    { cwd, purpose: "git diff --unified=0" },
  )
  return { nameStatus, numstat, unified }
}
