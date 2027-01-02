import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  CODING_RULES_PROMPT_RELATIVE_PATH,
  CODING_RULES_RUST_RELATIVE_PATH,
  ERRAND_RUNNER_BRIEF_RELATIVE_PATH,
  FILE_ENCODING,
  LINE_SEPARATOR,
  LOG_PREFIX,
  NOTE_SEPARATOR,
  REVIEWER_BRIEF_RELATIVE_PATH,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  WORKER_BRIEF_RELATIVE_PATH,
} from "../constants"
import { HarnessError } from "../errors"
import { getPluginRoot } from "../plugin-root"

export { getPluginRoot } from "../plugin-root"

/** Recognized subagent roles the plugin configures; there is no task reviewer. */
export type SubagentRole =
  | typeof SUBAGENT_ROLE_REVIEWER
  | typeof SUBAGENT_ROLE_WORKER
  | typeof SUBAGENT_ROLE_ERRAND_RUNNER

/** Every subagent role to configure, in registration order. */
export const SUBAGENT_ROLES: readonly SubagentRole[] = [
  SUBAGENT_ROLE_WORKER,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
]

const BRIEF_ASSETS: Record<SubagentRole, string> = {
  [SUBAGENT_ROLE_REVIEWER]: REVIEWER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_WORKER]: WORKER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_ERRAND_RUNNER]: ERRAND_RUNNER_BRIEF_RELATIVE_PATH,
}

/** Resolves an agent name to a configured subagent role, if any. */
export function resolveSubagentRole(agent: string): SubagentRole | undefined {
  switch (agent) {
    case SUBAGENT_ROLE_WORKER:
      return SUBAGENT_ROLE_WORKER
    case SUBAGENT_ROLE_ERRAND_RUNNER:
    case "errand":
      return SUBAGENT_ROLE_ERRAND_RUNNER
    case SUBAGENT_ROLE_REVIEWER:
    case "pr-reviewer":
      return SUBAGENT_ROLE_REVIEWER
    default:
      return agent.startsWith(`${SUBAGENT_ROLE_REVIEWER}-`) ? SUBAGENT_ROLE_REVIEWER : undefined
  }
}

/** Reads one bundled prompt asset from the plugin package, naming the file on failure. */
export function readPromptAsset(pluginRoot: string, relativePath: string): string {
  const path = resolve(pluginRoot, relativePath)
  try {
    return readFileSync(path, FILE_ENCODING)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new HarnessError(`cannot load bundled prompt asset ${relativePath} (${detail})`)
  }
}

/** Loads the bundled brief text for one subagent role. */
export function loadSubagentBrief(role: SubagentRole, pluginRoot?: string): string {
  return readPromptAsset(pluginRoot ?? getPluginRoot(), BRIEF_ASSETS[role]).trimEnd()
}

/** Loads the bundled coding-rules prompt assets injected into build and review sessions. */
export function loadCodingRulesInstructions(pluginRoot?: string): string {
  const root = pluginRoot ?? getPluginRoot()
  const codingRules = readPromptAsset(root, CODING_RULES_PROMPT_RELATIVE_PATH)
  const rustRules = readPromptAsset(root, CODING_RULES_RUST_RELATIVE_PATH)
  return `${codingRules.trimEnd()}${NOTE_SEPARATOR}${rustRules.trimEnd()}${LINE_SEPARATOR}`
}

/** Creates a warn-once cached loader for a bundled text asset; failures warn once and yield empty text. */
export function createCachedAssetLoader(load: () => string, assetLabel: string): () => string {
  let cache: string | undefined
  let unavailable = false
  return () => {
    if (cache !== undefined) return cache
    if (unavailable) return ""
    try {
      cache = load()
    } catch (error) {
      // Bundled assets ship with the package; warn once and continue without the injected
      // text instead of failing every prompt in the session.
      unavailable = true
      console.warn(
        `${LOG_PREFIX} bundled ${assetLabel} unavailable (${error instanceof Error ? error.message : String(error)}); continuing without them`,
      )
      return ""
    }
    return cache
  }
}

/** Creates a warn-once cached loader for the bundled coding-rules assets. */
export function createCodingRulesLoader(): () => string {
  return createCachedAssetLoader(loadCodingRulesInstructions, "coding rules")
}
