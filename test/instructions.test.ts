import { describe, expect, spyOn, test } from "bun:test"
import {
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
} from "../src/constants"
import { createCachedAssetLoader, loadCodingRulesInstructions, loadSubagentBrief, readPromptAsset, resolveSubagentRole, type SubagentRole } from "../src/task/instructions"

describe("resolveSubagentRole", () => {
  test("maps the configured agent names to their roles", () => {
    expect(resolveSubagentRole(SUBAGENT_ROLE_WORKER)).toBe(SUBAGENT_ROLE_WORKER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_ERRAND_RUNNER)).toBe(SUBAGENT_ROLE_ERRAND_RUNNER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_REVIEWER)).toBe(SUBAGENT_ROLE_REVIEWER)
    expect(resolveSubagentRole("errand")).toBe(SUBAGENT_ROLE_ERRAND_RUNNER)
    expect(resolveSubagentRole("pr-reviewer")).toBe(SUBAGENT_ROLE_REVIEWER)
    expect(resolveSubagentRole("reviewer-astra")).toBe(SUBAGENT_ROLE_REVIEWER)
  })

  test("leaves primary and unknown agents without a role", () => {
    expect(resolveSubagentRole("build")).toBeUndefined()
    expect(resolveSubagentRole("plan")).toBeUndefined()
    expect(resolveSubagentRole("custom-agent")).toBeUndefined()
    expect(resolveSubagentRole("")).toBeUndefined()
  })
})

describe("loadSubagentBrief", () => {
  test("loads each role brief without placeholders", () => {
    expect(loadSubagentBrief(SUBAGENT_ROLE_WORKER)).toContain("one briefed subtask")
    expect(loadSubagentBrief(SUBAGENT_ROLE_ERRAND_RUNNER)).toContain("one read-only shell errand")
    expect(loadSubagentBrief(SUBAGENT_ROLE_REVIEWER)).toContain("cross-family reviewer")
    const roles: SubagentRole[] = [SUBAGENT_ROLE_WORKER, SUBAGENT_ROLE_ERRAND_RUNNER, SUBAGENT_ROLE_REVIEWER]
    for (const role of roles) {
      expect(loadSubagentBrief(role)).not.toContain("{taskLine}")
      expect(loadSubagentBrief(role)).not.toContain("{statusTool}")
    }
  })

  test("names the missing asset when a brief cannot be loaded", () => {
    expect(() => loadSubagentBrief(SUBAGENT_ROLE_WORKER, "/nonexistent-plugin-root")).toThrow("worker.md")
  })
})

describe("readPromptAsset", () => {
  test("names the relative path on failure", () => {
    expect(() => readPromptAsset("/nonexistent-plugin-root", "src/task/prompts/worker.md")).toThrow("src/task/prompts/worker.md")
  })
})

describe("loadCodingRulesInstructions", () => {
  test("loads the coding-rules and Rust assets from the default plugin root", () => {
    const instructions = loadCodingRulesInstructions()
    expect(instructions).toContain("# Coding rules")
    expect(instructions).toContain("# Rust")
    expect(instructions.endsWith("\n")).toBe(true)
  })
})

describe("createCachedAssetLoader", () => {
  test("warns once and yields empty text when the asset cannot load", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      let loads = 0
      const load = createCachedAssetLoader(() => {
        loads++
        throw new Error("missing asset")
      }, "test asset")
      expect(load()).toBe("")
      expect(load()).toBe("")
      expect(loads).toBe(1)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("test asset unavailable"))
    } finally {
      warn.mockRestore()
    }
  })

  test("caches a successful load", () => {
    let loads = 0
    const load = createCachedAssetLoader(() => {
      loads++
      return "asset text"
    }, "test asset")
    expect(load()).toBe("asset text")
    expect(load()).toBe("asset text")
    expect(loads).toBe(1)
  })
})
