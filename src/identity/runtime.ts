import {
  GIT_CONFIG_COUNT_ENV,
  GIT_CONFIG_KEY_PREFIX,
  GIT_CONFIG_VALUE_PREFIX,
} from "../constants"
import { giteaGitEnv, giteaToolEnv, type ProviderEnv } from "./providers/gitea"
import { githubGitEnv, type InstallationTokenSource } from "./providers/github-app"
import { resolve } from "./resolve"
import type { Config, Identity, ParsedRemote } from "./types"

/** The shell event fields the identity hook reads and updates. */
export interface IdentityShellEvent {
  cwd: string;
  env: Record<string, string | undefined>;
}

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

/** Injects the explicitly selected identity into one shell environment; failures leave it unchanged. */
export async function applyIdentityToShell(
  event: IdentityShellEvent,
  config: Config,
  tokenSource: InstallationTokenSource,
): Promise<void> {
  try {
    const resolved = resolve(config, event.cwd)
    const identity = resolved.selected
    if (!identity || !resolved.remote) return
    const providerEnvironment = await buildIdentityProviderEnvironment(config, identity, resolved.remote, tokenSource)
    Object.assign(event.env, providerEnvironment.env)
    applyGitConfigEnvironment(event.env, providerEnvironment.config)
  } catch {
    return
  }
}
