import {
  BEHAVIOUR_GUIDELINES_HEADING,
  BEHAVIOUR_GUIDELINES_RELATIVE_PATH,
  CODING_GUIDELINES_HEADING,
  LINE_SEPARATOR,
  NOTE_SEPARATOR,
} from "../constants"
import { getPluginRoot, readPromptAsset } from "../task/instructions"

/**
 * Builds the guideline sections of the session instruction: behaviour and
 * coding guidelines under their headings; empty sources contribute nothing.
 */
export function buildGuidelineInstruction(behaviourGuidelines: string, codingGuidelines: string): string {
  const sections: string[] = []
  const behaviour = behaviourGuidelines.trim()
  if (behaviour.length > 0) sections.push(`${BEHAVIOUR_GUIDELINES_HEADING}${LINE_SEPARATOR}${behaviour}`)
  const coding = codingGuidelines.trim()
  if (coding.length > 0) sections.push(`${CODING_GUIDELINES_HEADING}${LINE_SEPARATOR}${coding}`)
  return sections.join(NOTE_SEPARATOR)
}

/** Loads the bundled behaviour-guidelines asset injected into every session. */
export function loadBehaviourGuidelines(pluginRoot?: string): string {
  const root = pluginRoot ?? getPluginRoot()
  return `${readPromptAsset(root, BEHAVIOUR_GUIDELINES_RELATIVE_PATH).trimEnd()}${LINE_SEPARATOR}`
}
