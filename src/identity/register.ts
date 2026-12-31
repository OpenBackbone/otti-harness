import { Plugin } from "@opencode/plugin"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { LOG_PREFIX, SHELL_CREATE_BEFORE_HOOK, TOOL_EXECUTE_BEFORE_HOOK } from "../constants"
import { InvalidOptionsError, expandHomeDirectory, parseOptions, type HarnessOptions } from "../options"
import { getWrapperDirectory } from "./config"
import {
  applyIdentityShellEnvironment,
  createIdentityCommandEnvironment,
  getIdentityEnvironmentValues,
  getIdentityWorkspaceRoot,
  getWrapperNames,
  isMainCheckout,
  WorkspaceSync,
} from "./runtime"

/** The OpenCode plugin context type for the promise API. */
export type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

/**
 * Registers wrapper PATH injection, identity environment, and throttled workspace sync.
 * Returns the command environment for plugin-spawned commands, when registered.
 */
export async function registerIdentity(
  ctx: PluginContext,
  options: HarnessOptions,
  pluginRoot: string,
): Promise<Record<string, string> | undefined> {
  if (!options.identity.enabled) return undefined
  const workspace = getIdentityWorkspaceRoot(ctx.location.directory, options.identity.registryPath)
  const registryPath = resolve(workspace, expandHomeDirectory(options.identity.registryPath))
  const bin = getWrapperDirectory(registryPath)
  if (!existsSync(bin) || !existsSync(registryPath)) return undefined
  const environment = getIdentityEnvironmentValues(
    options.identity,
    options.task,
    registryPath,
    bin,
    workspace,
    pluginRoot,
  )
  const sync = options.identity.sync && isMainCheckout(workspace)
    ? new WorkspaceSync(workspace, bin, environment)
    : undefined
  if (sync) sync.start()
  await ctx.tool.hook(TOOL_EXECUTE_BEFORE_HOOK, () => {
    sync?.start()
  })
  const wrapperNames = getWrapperNames(bin)
  await ctx.shell.hook(SHELL_CREATE_BEFORE_HOOK, (event) => {
    applyIdentityShellEnvironment(event.env, bin, wrapperNames, environment)
  })
  return createIdentityCommandEnvironment(environment, bin, wrapperNames)
}

/** Returns the package root containing the plugin sources. */
export function getPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
}

/** Parses plugin options, warning and disabling the plugin on invalid input. */
export function loadPluginOptions(ctx: PluginContext): HarnessOptions | undefined {
  try {
    return parseOptions(ctx.options)
  } catch (error) {
    if (error instanceof InvalidOptionsError) {
      console.warn(`${LOG_PREFIX} invalid options (${error.message}); plugin inactive`)
      return undefined
    }
    throw error
  }
}
