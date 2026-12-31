import { execFile } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CLI_NAME,
  COMMON_DIR_FILE_NAME,
  CONFIG_PATH_ENV,
  GITDIR_FILE_PREFIX,
  GIT_DIRECTORY_NAME,
  HIDDEN_FILE_PREFIX,
  INGRESS_ROUTES_PATH_ENV,
  HOME_DIRECTORY_PREFIX,
  IDENTITY_ROOT_ENV,
  MERGE_POLICY_ENV,
  PLUGIN_ROOT_ENV,
  PR_POLICY_CHECKER_PATH_ENV,
  SYNC_COMMAND,
  SYNC_INTERVAL_MILLISECONDS,
  SYNC_LOG_PREFIX,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
  WORKSPACE_OPTION,
} from "../constants"
import { expandHomeDirectory, type IdentityOptions, type TaskOptions } from "../options"
import type { MergePolicy } from "./config"
import { splitBinDirectoryList } from "./git"

/** Returns the names of all identity wrapper commands in the wrapper directory. */
export function getWrapperNames(bin: string): string[] {
  return readdirSync(bin, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith(HIDDEN_FILE_PREFIX))
    .map((entry) => entry.name)
}

/** Checks whether a PATH directory is the wrapper directory or holds every wrapper. */
export function isWrapperDirectory(directory: string, bin: string, wrapperNames: string[]): boolean {
  if (!directory || wrapperNames.length === 0) return false
  if (resolve(directory) === resolve(bin)) return true
  return wrapperNames.every((name) => existsSync(join(directory, name)))
}

/** Builds the PATH value that puts the wrapper directory first while keeping the rest of PATH. */
export function buildWrapperPath(path: string, bin: string, wrapperNames: string[]): string {
  const directories = path
    .split(delimiter)
    .filter((directory) => !isWrapperDirectory(directory, bin, wrapperNames))
  return [bin, ...directories].join(delimiter)
}

/**
 * Reports whether this plugin copy sits in the workspace's main checkout; a linked
 * worktree's `.git` is a file, and its copy would sync paths that are not there.
 */
export function isMainCheckout(workspace: string): boolean {
  const gitPath = join(workspace, GIT_DIRECTORY_NAME)
  return existsSync(gitPath) && statSync(gitPath).isDirectory()
}

/** Reports whether a directory is a linked worktree root (its `.git` entry is a file). */
function isLinkedWorktreeRoot(directory: string): boolean {
  const gitPath = join(directory, GIT_DIRECTORY_NAME)
  return existsSync(gitPath) && !statSync(gitPath).isDirectory()
}

/**
 * Returns the main checkout root for a location inside a linked worktree, by walking
 * up to the worktree root and following its git directory's common-dir pointer.
 */
function getMainCheckoutRoot(location: string): string | undefined {
  let directory = resolve(location)
  while (true) {
    if (isLinkedWorktreeRoot(directory)) {
      try {
        const pointer = readFileSync(join(directory, GIT_DIRECTORY_NAME), "utf8").trim()
        if (!pointer.startsWith(GITDIR_FILE_PREFIX)) return undefined
        const gitDirectory = resolve(directory, pointer.slice(GITDIR_FILE_PREFIX.length))
        const commonDirPath = join(gitDirectory, COMMON_DIR_FILE_NAME)
        const commonDirectory = existsSync(commonDirPath)
          ? resolve(gitDirectory, readFileSync(commonDirPath, "utf8").trim())
          : gitDirectory
        return dirname(commonDirectory)
      } catch {
        return undefined
      }
    }
    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
}

/** Finds the workspace root holding the identity registry at or above a session directory. */
export function getIdentityWorkspaceRoot(location: string, registryPath: string): string {
  // Home-expanded and absolute registry paths do not identify a workspace root.
  if (isAbsolute(registryPath) || registryPath.startsWith(HOME_DIRECTORY_PREFIX)) {
    return getMainCheckoutRoot(location) ?? resolve(location)
  }
  const relativePath = registryPath
  let directory = resolve(location)
  while (true) {
    // A linked worktree holds a tracked registry copy but is not the workspace root:
    // the nested checkouts the layout names exist only in the main checkout.
    if (!isLinkedWorktreeRoot(directory) && existsSync(join(directory, relativePath))) return directory
    const parent = dirname(directory)
    if (parent === directory) return resolve(location)
    directory = parent
  }
}

/** Extracts the merge-guard policy fields from validated task options. */
export function buildMergePolicy(task: TaskOptions): MergePolicy {
  return {
    baseBranch: task.baseBranch,
    requirePlan: task.requirePlan,
    requireReview: task.requireReview,
    requireCi: task.requireCi,
    requiredChecks: task.requiredChecks,
    requireBranchProtection: task.requireBranchProtection,
    priorArtHeading: task.priorArtHeading,
    protectedPaths: task.protectedPaths,
    repositoryProtectedPaths: task.repositoryProtectedPaths,
    generatedPaths: task.generatedPaths,
    maxChangedLines: task.maxChangedLines,
    protectTests: task.protectTests,
    needsHumanLabels: task.needsHumanLabels,
  }
}

/** Returns the environment values the identity layer needs in shells and sync runs. */
export function getIdentityEnvironmentValues(
  options: IdentityOptions,
  task: TaskOptions,
  registryPath: string,
  bin: string,
  workspace: string,
  pluginRoot: string,
): Record<string, string> {
  return {
    [CONFIG_PATH_ENV]: registryPath,
    [BIN_DIR_ENV]: bin,
    [WORKSPACE_ENV]: workspace,
    [PLUGIN_ROOT_ENV]: pluginRoot,
    [IDENTITY_ROOT_ENV]: pluginRoot,
    [WORKSPACE_LAYOUT_PATH_ENV]: resolve(workspace, expandHomeDirectory(options.workspaceLayoutPath)),
    [INGRESS_ROUTES_PATH_ENV]: resolve(workspace, expandHomeDirectory(options.ingressRoutesPath)),
    [PR_POLICY_CHECKER_PATH_ENV]: resolve(workspace, expandHomeDirectory(options.prPolicyCheckerPath)),
    [MERGE_POLICY_ENV]: JSON.stringify(buildMergePolicy(task)),
  }
}

/** Puts the wrappers first on PATH and points a new shell at the identity layer. */
export function applyIdentityShellEnvironment(
  env: Record<string, string | undefined>,
  bin: string,
  wrapperNames: string[],
  values: Record<string, string>,
): void {
  const path = env.PATH ?? process.env.PATH ?? ""
  env.PATH = buildWrapperPath(path, bin, wrapperNames)
  Object.assign(env, values)
  const inheritedBinDirectories = splitBinDirectoryList(
    env[BIN_DIR_LIST_ENV] ?? process.env[BIN_DIR_LIST_ENV],
  )
  env[BIN_DIR_LIST_ENV] = [...new Set([bin, ...inheritedBinDirectories])].join(delimiter)
}

/** Builds the process environment overrides used by plugin-spawned commands. */
export function createIdentityCommandEnvironment(
  values: Record<string, string>,
  bin: string,
  wrapperNames: string[],
): Record<string, string> {
  const environment: Record<string, string | undefined> = {}
  applyIdentityShellEnvironment(environment, bin, wrapperNames, values)
  return environment as Record<string, string>
}

/** Runs throttled workspace syncs through the installed plugin's CLI wrapper. */
export class WorkspaceSync {
  private running = false
  private lastSyncStart = 0

  constructor(
    private readonly workspace: string,
    private readonly bin: string,
    private readonly environment: Record<string, string>,
  ) {}

  /** Starts a sync if none is running and the throttle interval has elapsed. */
  start(): void {
    if (this.running || Date.now() - this.lastSyncStart < SYNC_INTERVAL_MILLISECONDS) return
    this.running = true
    this.lastSyncStart = Date.now()
    execFile(
      join(this.bin, CLI_NAME),
      [SYNC_COMMAND, WORKSPACE_OPTION, this.workspace],
      { env: { ...process.env, ...this.environment } },
      (error, stdout, stderr) => this.report(error, stdout, stderr),
    )
  }

  private report(error: Error | null, stdout: string, stderr: string): void {
    this.running = false
    const output = `${stdout}${stderr}`.trim()
    if (error) {
      console.warn(`${SYNC_LOG_PREFIX} ${output || error.message}`)
      return
    }
    console.log(`${SYNC_LOG_PREFIX} ${output}`)
  }
}
