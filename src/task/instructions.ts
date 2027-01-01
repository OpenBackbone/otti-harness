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
  PR_REVIEW_PROMPT_MARKER,
  REVIEWER_BRIEF_RELATIVE_PATH,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_PR_REVIEWER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  TOOL_NAMES,
  WORKER_BRIEF_RELATIVE_PATH,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import { getPluginRoot } from "../plugin-root"

export { getPluginRoot } from "../plugin-root"

/** Recognized subagent roles that receive harness-injected briefs. */
export type SubagentRole =
  | typeof SUBAGENT_ROLE_REVIEWER
  | typeof SUBAGENT_ROLE_PR_REVIEWER
  | typeof SUBAGENT_ROLE_WORKER
  | typeof SUBAGENT_ROLE_ERRAND_RUNNER

const TASK_LINE_PLACEHOLDER = "{taskLine}"
const STATUS_TOOL_PLACEHOLDER = "{statusTool}"
const REVIEW_TOOL_PLACEHOLDER = "{reviewTool}"
const BRIEF_ASSETS: Record<SubagentRole, string> = {
  [SUBAGENT_ROLE_REVIEWER]: REVIEWER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_PR_REVIEWER]: REVIEWER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_WORKER]: WORKER_BRIEF_RELATIVE_PATH,
  [SUBAGENT_ROLE_ERRAND_RUNNER]: ERRAND_RUNNER_BRIEF_RELATIVE_PATH,
}

/** Formats a role-specific brief injected into a reviewer, worker, or errand-runner subagent. */
export function formatSubagentBrief(role: SubagentRole, overrides?: { taskLine?: string; statusTool?: string; reviewTool?: string; template?: string }): string {
  const taskLine = overrides?.taskLine ?? "Task: (none recorded)."
  const template = (overrides?.template ?? readPromptAsset(getPluginRoot(), BRIEF_ASSETS[role])).trimEnd()
  return template
    .replaceAll(TASK_LINE_PLACEHOLDER, taskLine)
    .replaceAll(STATUS_TOOL_PLACEHOLDER, overrides?.statusTool ?? fullToolName(TOOL_NAMES.taskStatus))
    .replaceAll(REVIEW_TOOL_PLACEHOLDER, overrides?.reviewTool ?? fullToolName(TOOL_NAMES.taskReview))
}

/** Returns whether a spawn prompt declares pull-request review as the session purpose. */
export function promptMarksPrReview(promptText: string | undefined): boolean {
  return promptText !== undefined && promptText.includes(PR_REVIEW_PROMPT_MARKER)
}

/**
 * Resolves an agent identifier to a known subagent role, if any. A prompt carrying the
 * pr-review marker resolves a configured reviewer agent to the pr-reviewer role for that
 * session, even when the same agent is also (or only) mapped as a task reviewer; without
 * the marker a configured task reviewer wins over the pr-reviewer map. A previously
 * resolved pr-reviewer role is sticky: unmarked follow-up prompts in the same session
 * (the same-session re-review flow) keep the pr-reviewer role.
 */
export function resolveSubagentRole(
  agent: string,
  configuredReviewerAgents: Readonly<Record<string, string>>,
  configuredPrReviewerAgents: Readonly<Record<string, string>> = {},
  promptText?: string,
  previousRole?: SubagentRole,
): SubagentRole | undefined {
  switch (agent) {
    case SUBAGENT_ROLE_WORKER:
      return SUBAGENT_ROLE_WORKER
    case SUBAGENT_ROLE_ERRAND_RUNNER:
      return SUBAGENT_ROLE_ERRAND_RUNNER
    case SUBAGENT_ROLE_PR_REVIEWER:
      return SUBAGENT_ROLE_PR_REVIEWER
    case SUBAGENT_ROLE_REVIEWER:
      return SUBAGENT_ROLE_REVIEWER
  }
  const inReviewerMap = Object.prototype.hasOwnProperty.call(configuredReviewerAgents, agent)
  const inPrReviewerMap = Object.prototype.hasOwnProperty.call(configuredPrReviewerAgents, agent)
  if (promptMarksPrReview(promptText) && (inReviewerMap || inPrReviewerMap)) return SUBAGENT_ROLE_PR_REVIEWER
  if (inReviewerMap) {
    return previousRole === SUBAGENT_ROLE_PR_REVIEWER ? SUBAGENT_ROLE_PR_REVIEWER : SUBAGENT_ROLE_REVIEWER
  }
  return inPrReviewerMap ? SUBAGENT_ROLE_PR_REVIEWER : undefined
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
