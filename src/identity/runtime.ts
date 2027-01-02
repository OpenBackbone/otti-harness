import { delimiter, resolve } from "node:path"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CONFIG_ENV,
} from "../constants"
import type { Config } from "./types"
import { splitBinDirectoryList } from "./git"

/** Builds the PATH value that puts the wrapper directory first while keeping the rest of PATH. */
export function buildWrapperPath(path: string, bin: string): string {
  const wrapper = resolve(bin)
  const directories = path
    .split(delimiter)
    .filter((directory) => directory.length > 0 && resolve(directory) !== wrapper)
  return [bin, ...directories].join(delimiter)
}

/** Returns the environment values the identity layer needs in shells. */
export function getIdentityEnvironmentValues(config: Config, bin: string): Record<string, string> {
  return {
    [CONFIG_ENV]: JSON.stringify(config),
    [BIN_DIR_ENV]: bin,
  }
}

/** Puts the wrappers first on PATH and points a new shell at the identity layer. */
export function applyIdentityShellEnvironment(
  env: Record<string, string | undefined>,
  bin: string,
  values: Record<string, string>,
): void {
  const path = env.PATH ?? process.env.PATH ?? ""
  env.PATH = buildWrapperPath(path, bin)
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
): Record<string, string> {
  const environment: Record<string, string | undefined> = {}
  applyIdentityShellEnvironment(environment, bin, values)
  return environment as Record<string, string>
}
