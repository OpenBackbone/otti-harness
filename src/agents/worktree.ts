import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { BRANCH_SLUG_SEPARATOR, GIT_LIST, GIT_LOCAL_BRANCH_PREFIX, GIT_PORCELAIN, GIT_WORKTREE } from "../constants"
import { HarnessError } from "../errors"
import type { CommandRunner } from "../command"
import { createWorktree } from "../task/git"
import { canonicalizePath, isPathInsideDirectory, isSymlinkOrUnverifiablePath, isValidBranchName, slugifyTitle } from "../task/policy"
import type { BinariesOptions } from "../options"
import type { TaskGroup } from "./group"

/** Branch slug used when a group title carries no usable characters. */
const FALLBACK_GROUP_BRANCH = "group"
/** Hex digits of the allocation suffix distinguishing same-title groups. */
const GROUP_ALLOCATION_SUFFIX_LENGTH = 8

/** Derives a valid local branch slug from a task-group title. */
export function deriveGroupBranch(title: string): string {
  const slug = slugifyTitle(title)
  return slug.length > 0 ? slug : FALLBACK_GROUP_BRANCH
}

/** Derives a short deterministic suffix from a group's identity fields plus its owning session. */
function groupAllocationSuffix(group: TaskGroup, sessionID?: string): string {
  const identity = [sessionID ?? "", group.title, group.createdAt, ...group.tasks.map((task) => `${task.id}:${task.title}`)].join("|")
  let hash = 5381
  for (const character of identity) {
    hash = ((hash << 5) + hash + character.charCodeAt(0)) >>> 0
  }
  return hash.toString(16).padStart(GROUP_ALLOCATION_SUFFIX_LENGTH, "0").slice(-GROUP_ALLOCATION_SUFFIX_LENGTH)
}

/** Allocates the unique branch for one group instance in one session; same-title groups never share it. */
export function allocateGroupBranch(group: TaskGroup, sessionID?: string): string {
  const suffix = groupAllocationSuffix(group, sessionID)
  const candidate = `${deriveGroupBranch(group.title)}${BRANCH_SLUG_SEPARATOR}${suffix}`
  return isValidBranchName(candidate) ? candidate : `${FALLBACK_GROUP_BRANCH}${BRANCH_SLUG_SEPARATOR}${suffix}`
}

/** Returns the local worktree path for a branch under the workspace root. */
export function getGroupWorktreePath(workspaceRoot: string, worktreeRoot: string, branch: string): string {
  return resolve(workspaceRoot, worktreeRoot, branch)
}

/** Verifies an existing path is registered in the owning repository as this group's worktree on its branch. */
async function assertExistingGroupWorktree(
  runner: CommandRunner,
  binaries: BinariesOptions,
  workspaceRoot: string,
  worktreeRoot: string,
  path: string,
  branch: string,
): Promise<void> {
  const rootPath = resolve(workspaceRoot, worktreeRoot)
  if (!isPathInsideDirectory(path, rootPath)) {
    throw new HarnessError(`existing path ${path} is outside the group worktree root (${rootPath}); refusing to reuse it`)
  }
  const result = await runner(binaries.git, [GIT_WORKTREE, GIT_LIST, GIT_PORCELAIN], { cwd: workspaceRoot })
  const expectedBranch = `${GIT_LOCAL_BRANCH_PREFIX}${branch}`
  const registered =
    result.exitCode === 0 &&
    result.stdout.split("\n\n").some((entry) => {
      const lines = entry.split("\n")
      const entryPath = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length)
      return entryPath !== undefined && canonicalizePath(entryPath) === canonicalizePath(path) && lines.includes(`branch ${expectedBranch}`)
    })
  if (!registered) {
    throw new HarnessError(`existing path ${path} is not a registered worktree for branch ${branch} in the owning repository; refusing to reuse it`)
  }
}

/** Creates the group's uniquely allocated local worktree; a verified existing allocation is kept as-is. */
export async function createGroupWorktree(
  runner: CommandRunner,
  binaries: BinariesOptions,
  workspaceRoot: string,
  worktreeRoot: string,
  baseBranch: string,
  group: TaskGroup,
  sessionID?: string,
): Promise<string> {
  const rootPath = resolve(workspaceRoot, worktreeRoot)
  if (isSymlinkOrUnverifiablePath(rootPath) || !isPathInsideDirectory(rootPath, workspaceRoot)) {
    throw new HarnessError(`group worktree root ${rootPath} is a symbolic link or outside the workspace; refusing to create worktrees through it`)
  }
  const branch = allocateGroupBranch(group, sessionID)
  const path = getGroupWorktreePath(workspaceRoot, worktreeRoot, branch)
  if (existsSync(path)) {
    await assertExistingGroupWorktree(runner, binaries, workspaceRoot, worktreeRoot, path, branch)
    return path
  }
  await createWorktree(runner, binaries, workspaceRoot, path, branch, baseBranch)
  return path
}
