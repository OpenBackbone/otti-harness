import { describe, expect, test } from "bun:test"
import { buildGuidelineInstruction, loadBehaviourGuidelines } from "../src/agents/format"

describe("buildGuidelineInstruction", () => {
  test("heads both guideline sections", () => {
    const value = buildGuidelineInstruction("behave well\n", "code well\n")
    expect(value).toContain("## Behaviour guidelines\nbehave well")
    expect(value).toContain("## Coding guidelines\ncode well")
  })

  test("omits empty sources", () => {
    expect(buildGuidelineInstruction("", "")).toBe("")
    expect(buildGuidelineInstruction("  \n", "code well")).toBe("## Coding guidelines\ncode well")
    expect(buildGuidelineInstruction("behave well", "")).toBe("## Behaviour guidelines\nbehave well")
  })
})

describe("loadBehaviourGuidelines", () => {
  test("loads the bundled asset with a trailing newline", () => {
    const guidelines = loadBehaviourGuidelines()
    expect(guidelines).toContain("# Behaviour guidelines")
    expect(guidelines.endsWith("\n")).toBe(true)
    expect(guidelines).not.toContain("## Task groups")
  })
})
