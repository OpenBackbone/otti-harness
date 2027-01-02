import { readFileSync } from "node:fs"
import {
  CODING_RULES_HEADING,
  FILE_ENCODING,
  REVIEWER_PROMPT_HEADING,
  REVIEWER_PROMPT_RELATIVE_PATH,
  REVIEWER_SECTION_SEPARATOR,
} from "../constants"
import { HarnessError } from "../errors"
import { readPromptAsset } from "../task/instructions"

/** Reads one user-configured coding-rules file, naming the path on failure. */
function readCodingRulesFile(filePath: string): string {
  try {
    return readFileSync(filePath, FILE_ENCODING).trim()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new HarnessError(`cannot load codingRules file ${filePath} (${detail})`)
  }
}

/** Loads all configured coding-rules files in order and formats them under labeled sections. */
export function loadCodingRules(paths: readonly string[]): string {
  return paths
    .map((filePath) => `### ${filePath}\n\n${readCodingRulesFile(filePath)}`)
    .join(REVIEWER_SECTION_SEPARATOR)
}

/** Builds the combined reviewer subagent instructions from the baked-in prompt and configured coding rules. */
export function buildReviewerInstructions(pluginRoot: string, codingRulesPaths: readonly string[]): string {
  const reviewerPrompt = readPromptAsset(pluginRoot, REVIEWER_PROMPT_RELATIVE_PATH).trim()
  const codingRules = loadCodingRules(codingRulesPaths)
  return [
    `${REVIEWER_PROMPT_HEADING}\n\n${reviewerPrompt}`,
    `${CODING_RULES_HEADING}\n\n${codingRules}`,
  ].join(REVIEWER_SECTION_SEPARATOR)
}
