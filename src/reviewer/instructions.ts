import {
  CODING_RULES_FILE_HEADING_PREFIX,
  CODING_RULES_HEADING,
  PARAGRAPH_SEPARATOR,
  REVIEWER_OPTIONS_FIELD,
  REVIEWER_CODING_RULES_FIELD,
  REVIEWER_PROMPT_HEADING,
  REVIEWER_PROMPT_RELATIVE_PATH,
} from "../constants"
import { readPromptAsset, readTextFileWithContext } from "../task/instructions"

/** Loads all configured coding-rules files in order and formats them under labeled sections. */
export function loadCodingRules(paths: readonly string[]): string {
  const labelPrefix = `${REVIEWER_OPTIONS_FIELD}.${REVIEWER_CODING_RULES_FIELD} file`
  return paths
    .map((filePath) => {
      const content = readTextFileWithContext(filePath, `${labelPrefix} ${filePath}`).trim()
      return `${CODING_RULES_FILE_HEADING_PREFIX}${filePath}${PARAGRAPH_SEPARATOR}${content}`
    })
    .join(PARAGRAPH_SEPARATOR)
}

/** Builds the combined reviewer subagent instructions from the baked-in prompt and configured coding rules. */
export function buildReviewerInstructions(pluginRoot: string, codingRulesPaths: readonly string[]): string {
  const reviewerPrompt = readPromptAsset(pluginRoot, REVIEWER_PROMPT_RELATIVE_PATH).trim()
  const codingRules = loadCodingRules(codingRulesPaths)
  return [
    `${REVIEWER_PROMPT_HEADING}${PARAGRAPH_SEPARATOR}${reviewerPrompt}`,
    `${CODING_RULES_HEADING}${PARAGRAPH_SEPARATOR}${codingRules}`,
  ].join(PARAGRAPH_SEPARATOR)
}
