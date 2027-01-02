import { existsSync } from "node:fs"
import { delimiter, resolve } from "node:path"
import { registerSharedCommandEnvironment } from "../command"
import { BIN_DIR_LIST_ENV, SHELL_CREATE_BEFORE_HOOK } from "../constants"
import { expandHomeDirectory, type IdentityPluginOptions } from "../options"
import type { PluginContext } from "../plugin-root"
import { getWrapperDirectory } from "./config"
import { splitBinDirectoryList } from "./git"
import { registerIdentitySkills } from "./skills"
import {
  applyIdentityShellEnvironment,
  createIdentityCommandEnvironment,
  getIdentityEnvironmentValues,
  getIdentityWorkspaceRoot,
  getWrapperNames,
} from "./runtime"

/**
 * Registers wrapper PATH injection and identity environment.
 * Publishes the command environment to the shared runner and the process
 * environment (plugin modules may load isolated copies of the runner) and
 * returns it for plugin-spawned commands, when registered.
 */
export async function registerIdentity(
  ctx: PluginContext,
  options: IdentityPluginOptions,
  pluginRoot: string,
): Promise<Record<string, string> | undefined> {
  if (!options.identity.enabled) return undefined
  await registerIdentitySkills(ctx, pluginRoot)
  const workspace = getIdentityWorkspaceRoot(ctx.location.directory, options.identity.registryPath)
  const registryPath = resolve(workspace, expandHomeDirectory(options.identity.registryPath))
  const bin = getWrapperDirectory(registryPath)
  if (!existsSync(bin) || !existsSync(registryPath)) return undefined
  const environment = getIdentityEnvironmentValues(
    options.identity,
    registryPath,
    bin,
    workspace,
    pluginRoot,
  )
  const wrapperNames = getWrapperNames(bin)
  await ctx.shell.hook(SHELL_CREATE_BEFORE_HOOK, (event) => {
    applyIdentityShellEnvironment(event.env, bin, wrapperNames, environment)
  })
  const commandEnvironment = createIdentityCommandEnvironment(environment, bin, wrapperNames)
  registerSharedCommandEnvironment(commandEnvironment)
  Object.assign(process.env, environment)
  process.env[BIN_DIR_LIST_ENV] = [...new Set([bin, ...splitBinDirectoryList(process.env[BIN_DIR_LIST_ENV])])].join(delimiter)
  return commandEnvironment
}

export { loadIdentityPluginOptions } from "../options"
