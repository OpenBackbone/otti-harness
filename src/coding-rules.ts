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
  TASK_SKILL_AUTOINVOKE,
  TASK_SKILL_DESCRIPTION,
  TASK_SKILL_ID,
  TASK_SKILL_NAME,
  TASK_SKILL_RELATIVE_PATH,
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

/** Static metadata identifying a skill bundled in the plugin package. */
export interface BundledSkillDefinition {
  id: string
  name: string
  description: string
  autoinvoke: boolean
  relativePath: string
}

const CODING_RULES_SKILL: BundledSkillDefinition = {
  id: CODING_RULES_SKILL_ID,
  name: CODING_RULES_SKILL_NAME,
  description: CODING_RULES_SKILL_DESCRIPTION,
  autoinvoke: CODING_RULES_SKILL_AUTOINVOKE,
  relativePath: CODING_RULES_SKILL_RELATIVE_PATH,
}

const TASK_SKILL: BundledSkillDefinition = {
  id: TASK_SKILL_ID,
  name: TASK_SKILL_NAME,
  description: TASK_SKILL_DESCRIPTION,
  autoinvoke: TASK_SKILL_AUTOINVOKE,
  relativePath: TASK_SKILL_RELATIVE_PATH,
}

/** Returns the plugin package root directory. */
export function getPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..")
}

/** Reads a bundled skill definition from the plugin package directory. */
export function buildBundledSkill(
  definition: BundledSkillDefinition,
  pluginRoot = getPluginRoot(),
): SkillRegistration {
  const path = resolve(pluginRoot, definition.relativePath)
  const content = readFileSync(path, FILE_ENCODING)
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    autoinvoke: definition.autoinvoke,
    path,
    content,
  }
}

/** Reads the bundled coding-rules skill from the plugin directory. */
export function buildCodingRulesSkill(pluginRoot = getPluginRoot()): SkillRegistration {
  return buildBundledSkill(CODING_RULES_SKILL, pluginRoot)
}

/** Reads the bundled task workflow skill from the plugin directory. */
export function buildTaskSkill(pluginRoot = getPluginRoot()): SkillRegistration {
  return buildBundledSkill(TASK_SKILL, pluginRoot)
}
