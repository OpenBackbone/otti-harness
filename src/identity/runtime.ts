import {
  GIT_CONFIG_COUNT_ENV,
  GIT_CONFIG_KEY_PREFIX,
  GIT_CONFIG_VALUE_PREFIX,
  SHELL_FAILURE_COMMAND_PREFIX,
  SHELL_FAILURE_COMMAND_SUFFIX,
} from "../constants"
import { giteaGitEnv, giteaToolEnv, shellQuote, type ProviderEnv } from "./providers/gitea"
import { githubGitEnv, type InstallationTokenSource } from "./providers/github-app"
import { resolve } from "./resolve"
import { hasSelectionFile } from "./selection"
import type { Config, Identity, ParsedRemote, Resolved } from "./types"

/** The shell event fields the identity hook reads and updates. */
export interface IdentityShellEvent {
  command: string;
  cwd: string;
  env: Record<string, string | undefined>;
}

/** Replaces the shell command with a fail-closed error output the model can read. */
function failShellCommand(event: IdentityShellEvent, message: string): void {
  event.command = `${SHELL_FAILURE_COMMAND_PREFIX}${shellQuote(message)}${SHELL_FAILURE_COMMAND_SUFFIX}`
}

/** Flattens and bounds an error message for shell output. */
function formatFailureDetail(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300)
}

/** Builds the environment and git config entries that inject one selected identity. */
async function buildIdentityProviderEnvironment(
  config: Config,
  identity: Identity,
  remote: ParsedRemote,
  tokenSource: InstallationTokenSource,
): Promise<ProviderEnv> {
  if (identity.provider === "gitea") {
    const gitEnvironment = giteaGitEnv(config, identity)
    const toolEnvironment = giteaToolEnv(config, identity)
    return { env: { ...gitEnvironment.env, ...toolEnvironment.env }, config: gitEnvironment.config }
  }
  if (identity.provider === "github-app") {
    const token = await tokenSource(identity, config.credentialsPath)
    return githubGitEnv(identity, remote, token.token)
  }
  throw new Error(`identity ${identity.id} is not an agent identity`)
}

/** Appends provider git config entries to the shell's existing GIT_CONFIG_COUNT block. */
function applyGitConfigEnvironment(
  env: Record<string, string | undefined>,
  entries: readonly [string, string][],
): void {
  if (entries.length === 0) return
  const start = Number.parseInt(env[GIT_CONFIG_COUNT_ENV] ?? "0", 10) || 0
  entries.forEach(([key, value], index) => {
    env[`${GIT_CONFIG_KEY_PREFIX}${start + index}`] = key
    env[`${GIT_CONFIG_VALUE_PREFIX}${start + index}`] = value
  })
  env[GIT_CONFIG_COUNT_ENV] = String(start + entries.length)
}

/** Injects the explicitly selected identity; broken selections fail closed through the shell result. */
export async function applyIdentityToShell(
  event: IdentityShellEvent,
  config: Config,
  tokenSource: InstallationTokenSource,
): Promise<void> {
  let resolved: Resolved
  try {
    resolved = resolve(config, event.cwd)
  } catch (error) {
    failShellCommand(event, `identity hook failed: ${formatFailureDetail(error)}`)
    return
  }
  const identity = resolved.selected
  if (!identity) {
    if (resolved.repo && hasSelectionFile(resolved.repo.gitDir)) {
      failShellCommand(event, `identity selection cannot be applied: ${resolved.problem ?? "unknown error"}`)
    }
    return
  }
  if (!resolved.remote) return
  try {
    const providerEnvironment = await buildIdentityProviderEnvironment(config, identity, resolved.remote, tokenSource)
    Object.assign(event.env, providerEnvironment.env)
    applyGitConfigEnvironment(event.env, providerEnvironment.config)
  } catch (error) {
    failShellCommand(event, `cannot apply identity ${identity.id}: ${formatFailureDetail(error)}`)
  }
}
