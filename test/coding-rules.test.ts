import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  CODING_RULES_SKILL_DESCRIPTION,
  CODING_RULES_SKILL_ID,
  CODING_RULES_SKILL_NAME,
  CODING_RULES_SKILL_RELATIVE_PATH,
} from "../src/constants"
import { buildCodingRulesSkill, getPluginRoot } from "../src/coding-rules"

describe("bundled coding-rules skill", () => {
  test("loads the skill from the plugin package", () => {
    const root = getPluginRoot()
    const skill = buildCodingRulesSkill(root)
    expect(skill.id).toBe(CODING_RULES_SKILL_ID)
    expect(skill.name).toBe(CODING_RULES_SKILL_NAME)
    expect(skill.description).toBe(CODING_RULES_SKILL_DESCRIPTION)
    expect(skill.autoinvoke).toBe(true)
    expect(skill.path).toBe(join(root, CODING_RULES_SKILL_RELATIVE_PATH))
    expect(skill.content).toBe(readFileSync(skill.path, "utf8"))
    expect(skill.content).toContain("coding-rules")
  })
})
