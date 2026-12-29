import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  CODING_RULES_SKILL_AUTOINVOKE,
  CODING_RULES_SKILL_DESCRIPTION,
  CODING_RULES_SKILL_ID,
  CODING_RULES_SKILL_NAME,
  CODING_RULES_SKILL_RELATIVE_PATH,
  FILE_ENCODING,
} from "./constants"

/** The fields of a registered OpenCode skill. */
export interface SkillRegistration {
  id: string
  name: string
  description: string
  autoinvoke: boolean
  path: string
  content: string
}

/** Returns the plugin package root directory. */
export function getPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..")
}

/** Reads the bundled coding-rules skill from the plugin directory. */
export function buildCodingRulesSkill(pluginRoot = getPluginRoot()): SkillRegistration {
  const path = resolve(pluginRoot, CODING_RULES_SKILL_RELATIVE_PATH)
  const content = readFileSync(path, FILE_ENCODING)
  return {
    id: CODING_RULES_SKILL_ID,
    name: CODING_RULES_SKILL_NAME,
    description: CODING_RULES_SKILL_DESCRIPTION,
    autoinvoke: CODING_RULES_SKILL_AUTOINVOKE,
    path,
    content,
  }
}
