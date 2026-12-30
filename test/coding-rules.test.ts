import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import {
  CODING_RULES_SKILL_DESCRIPTION,
  CODING_RULES_SKILL_ID,
  CODING_RULES_SKILL_NAME,
  CODING_RULES_SKILL_RELATIVE_PATH,
  TASK_SKILL_DESCRIPTION,
  TASK_SKILL_ID,
  TASK_SKILL_NAME,
  TASK_SKILL_RELATIVE_PATH,
} from "../src/constants"
import { buildCodingRulesSkill, buildTaskSkill, getPluginRoot } from "../src/coding-rules"

const TASK_COMPANION_FILES = ["reviewer.md", "worker.md", "errand-runner.md"] as const

describe("bundled skills", () => {
  test("loads the coding-rules skill from the plugin package", () => {
    const root = getPluginRoot()
    const skill = buildCodingRulesSkill(root)
    expect(skill.id).toBe(CODING_RULES_SKILL_ID)
    expect(skill.name).toBe(CODING_RULES_SKILL_NAME)
    expect(skill.description).toBe(CODING_RULES_SKILL_DESCRIPTION)
    expect(skill.autoinvoke).toBe(true)
    expect(skill.path).toBe(join(root, CODING_RULES_SKILL_RELATIVE_PATH))
    expect(skill.content).toBe(readFileSync(skill.path, "utf8"))
    expect(skill.content).toContain("Names a stranger can read")
  })

  test("loads the task skill and its companion briefs from the plugin package", () => {
    const root = getPluginRoot()
    const skill = buildTaskSkill(root)
    expect(skill.id).toBe(TASK_SKILL_ID)
    expect(skill.name).toBe(TASK_SKILL_NAME)
    expect(skill.description).toBe(TASK_SKILL_DESCRIPTION)
    expect(skill.autoinvoke).toBe(true)
    expect(skill.path).toBe(join(root, TASK_SKILL_RELATIVE_PATH))
    expect(skill.content).toBe(readFileSync(skill.path, "utf8"))
    expect(skill.content).toContain("anti-deferral")
    expect(skill.content).toContain("otti_task_start")
    expect(skill.content).toContain("otti_task_status")
    expect(skill.content).toContain("otti_task_finish")
    expect(skill.content).toContain("owner-authored")
    expect(skill.content).toContain("Stub PR first")
    expect(skill.content).toContain("Fresh verification")
    expect(skill.content).not.toContain("auto_merge.py")
    expect(skill.content).not.toContain("homelab")

    const skillDirectory = dirname(skill.path)
    for (const file of TASK_COMPANION_FILES) {
      const companionPath = join(skillDirectory, file)
      expect(existsSync(companionPath)).toBe(true)
      expect(skill.content).toContain(`(${file})`)
    }

    const reviewerBrief = readFileSync(join(skillDirectory, "reviewer.md"), "utf8")
    expect(reviewerBrief).toContain("otti_task_status")
    expect(reviewerBrief).toContain("read the original task issue")
    expect(reviewerBrief).toContain("Return CHANGES")
    expect(reviewerBrief).toContain("follow-up")
    expect(reviewerBrief).toContain("Do not post a duplicate manual comment")
  })
})
