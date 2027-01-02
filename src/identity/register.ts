import { delimiter, join } from "node:path"
import { registerSharedCommandEnvironment } from "../command"
import { BIN_DIR_LIST_ENV, SHELL_CREATE_BEFORE_HOOK, WRAPPER_DIRECTORY_NAME } from "../constants"
import type { IdentityPluginOptions } from "../options"
import type { PluginContext } from "../plugin-root"
import { splitBinDirectoryList } from "./git"
import { registerIdentitySkills } from "./skills"
import {
  applyIdentityShellEnvironment,
  createIdentityCommandEnvironment,
  getIdentityEnvironmentValues,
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
  await registerIdentitySkills(ctx, pluginRoot)
  const bin = join(pluginRoot, WRAPPER_DIRECTORY_NAME)
  const environment = getIdentityEnvironmentValues(options.identity, bin)
  await ctx.shell.hook(SHELL_CREATE_BEFORE_HOOK, (event) => {
    applyIdentityShellEnvironment(event.env, bin, environment)
  })
  const commandEnvironment = createIdentityCommandEnvironment(environment, bin)
  registerSharedCommandEnvironment(commandEnvironment)
  Object.assign(process.env, environment)
  process.env[BIN_DIR_LIST_ENV] = [...new Set([bin, ...splitBinDirectoryList(process.env[BIN_DIR_LIST_ENV])])].join(delimiter)
  return commandEnvironment
}
