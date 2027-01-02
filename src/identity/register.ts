import { SHELL_CREATE_BEFORE_HOOK } from "../constants"
import type { IdentityPluginOptions } from "../options"
import type { PluginContext } from "../plugin-root"
import { createInstallationTokenSource } from "./providers/github-app"
import { applyIdentityToShell } from "./runtime"
import { registerIdentitySkills } from "./skills"
import { registerIdentityTools } from "./tools"

/**
 * Registers the bundled git skill, the agent-facing identity tools, and the
 * shell hook that injects the explicitly selected identity into shell commands.
 */
export async function registerIdentity(
  ctx: PluginContext,
  options: IdentityPluginOptions,
  pluginRoot: string,
): Promise<void> {
  await registerIdentitySkills(ctx, pluginRoot)
  await registerIdentityTools(ctx, options.identity, ctx.location.directory)
  const tokenSource = createInstallationTokenSource()
  await ctx.shell.hook(SHELL_CREATE_BEFORE_HOOK, (event) => applyIdentityToShell(event, options.identity, tokenSource))
}
