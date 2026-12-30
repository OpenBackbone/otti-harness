import { execFile } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { delimiter, join, resolve } from "node:path"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CLI_NAME,
  CONFIG_PATH_ENV,
  GIT_DIRECTORY_NAME,
  HIDDEN_FILE_PREFIX,
  PLUGIN_ROOT_ENV,
  SYNC_COMMAND,
  SYNC_INTERVAL_MILLISECONDS,
  SYNC_LOG_PREFIX,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
  INGRESS_ROUTES_PATH_ENV,
  PR_POLICY_CHECKER_PATH_ENV,
  AUTO_MERGE_SCRIPT_PATH_ENV,
  WORKSPACE_OPTION,
} from "../constants"
import type { IdentityOptions } from "../options"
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

/** Returns the environment values the identity layer needs in shells and sync runs. */
export function getIdentityEnvironmentValues(
  options: IdentityOptions,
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
    [WORKSPACE_LAYOUT_PATH_ENV]: options.workspaceLayoutPath,
    [INGRESS_ROUTES_PATH_ENV]: options.ingressRoutesPath,
    [PR_POLICY_CHECKER_PATH_ENV]: options.prPolicyCheckerPath,
    [AUTO_MERGE_SCRIPT_PATH_ENV]: options.autoMergeScriptPath,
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

/** Starts throttled workspace sync runs through the installed plugin's CLI wrapper. */
export function createWorkspaceSync(
  workspace: string,
  bin: string,
  environment: Record<string, string>,
): { start(): void } {
  let syncRunning = false
  let lastSyncStart = 0

  function reportSyncResult(error: Error | null, stdout: string, stderr: string): void {
    syncRunning = false
    const output = `${stdout}${stderr}`.trim()
    if (error) {
      console.warn(`${SYNC_LOG_PREFIX} ${output || error.message}`)
      return
    }
    console.log(`${SYNC_LOG_PREFIX} ${output}`)
  }

  function start(): void {
    if (syncRunning || Date.now() - lastSyncStart < SYNC_INTERVAL_MILLISECONDS) return
    syncRunning = true
    lastSyncStart = Date.now()
    execFile(
      join(bin, CLI_NAME),
      [SYNC_COMMAND, WORKSPACE_OPTION, workspace],
      { env: { ...process.env, ...environment } },
      reportSyncResult,
    )
  }

  return { start }
}

