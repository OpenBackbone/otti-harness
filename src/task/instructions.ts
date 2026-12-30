import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  CODING_RULES_RUST_RELATIVE_PATH,
  CODING_RULES_SKILL_RELATIVE_PATH,
  FILE_ENCODING,
  LINE_SEPARATOR,
  NOTE_SEPARATOR,
  NOT_IMPLEMENTED_MESSAGE,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
} from "../constants"
import { getPluginRoot } from "../coding-rules"
import { HarnessError } from "../errors"
import type { TaskState } from "./workflow"

/** Recognized subagent roles that receive harness-injected briefs. */
export type SubagentRole =
  | typeof SUBAGENT_ROLE_REVIEWER
  | typeof SUBAGENT_ROLE_WORKER
  | typeof SUBAGENT_ROLE_ERRAND_RUNNER

/** One reviewer agent available for cross-family pull request review. */
export interface ReviewerCandidate {
  id: string
  family: string
}

/** Inputs needed to build mode- and stage-aware root session instructions. */
export interface InstructionContext {
  state?: TaskState
  agent: string
  isDiscussionMode: boolean
  manualMode: boolean
  reviewers?: readonly ReviewerCandidate[]
}

/** Formats mode- and stage-aware instructions injected into the root session. */
export function formatRootInstruction(_context: InstructionContext): string {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Formats a role-specific brief injected into a reviewer, worker, or errand-runner subagent. */
export function formatSubagentBrief(_role: SubagentRole, _state?: TaskState): string {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Formats the deterministic replacement summary returned by the compaction hook for active tasks. */
export function formatTruncationContext(
  _state: TaskState,
  _liveIssue?: { title: string; body: string },
): string {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Resolves an agent identifier to a known subagent role, if any. */
export function resolveSubagentRole(
  _agent: string,
  _configuredReviewerAgents: Readonly<Record<string, string>>,
): SubagentRole | undefined {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Filters reviewer candidates to those from a different model family than the implementer. */
export function findCrossFamilyReviewers(
  _implementerFamily: string | undefined,
  _candidates: readonly ReviewerCandidate[],
): ReviewerCandidate[] {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Reads one bundled prompt asset from the plugin package, naming the file on failure. */
function readPromptAsset(pluginRoot: string, relativePath: string): string {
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
  const codingRules = readPromptAsset(root, CODING_RULES_SKILL_RELATIVE_PATH)
  const rustRules = readPromptAsset(root, CODING_RULES_RUST_RELATIVE_PATH)
  return `${codingRules.trimEnd()}${NOTE_SEPARATOR}${rustRules.trimEnd()}${LINE_SEPARATOR}`
}
