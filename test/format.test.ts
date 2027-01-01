import { describe, expect, test } from "bun:test"
import { buildGuidelineInstruction, formatContextTruncation, loadBehaviourGuidelines } from "../src/agents/format"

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
    expect(guidelines).toContain("## Procedures")
    expect(guidelines).not.toContain("## Task groups")
    expect(guidelines).not.toContain("group_add_task")
    expect(guidelines).not.toContain("group_note")
    expect(guidelines).not.toContain("task reviewer")
  })

  test("includes the required workflow rules", () => {
    const guidelines = loadBehaviourGuidelines()
    expect(guidelines).toContain("search the Internet for best practices")
    expect(guidelines).toContain("a todo is either a PR or a step to perform")
    expect(guidelines).toMatch(/a PR todo is finished only after it\s+merges/)
    expect(guidelines).toContain("Steps can go straight without a review")
    expect(guidelines).toContain("Auto-Review: <full head SHA>")
    expect(guidelines).toContain("Close the list once everything is checked")
  })
})

describe("formatContextTruncation", () => {
  test("renders the deterministic heading and resume line for an empty record", () => {
    const summary = formatContextTruncation({ notes: [], todos: [] })
    expect(summary).toContain("Deterministic session-context compaction (harness-generated; no model summary).")
    expect(summary).toContain("Next: no open todo recorded; proceed directly")
    expect(summary).toContain("Resume from this state; reread the Context after compaction.")
  })

  test("renders active notes and todos, deriving the next step from the first open todo", () => {
    const summary = formatContextTruncation({
      notes: [
        { id: "N1", at: "2027-01-01T00:00:00.000Z", text: "kept", kind: "note", status: "active" },
        { id: "N2", at: "2027-01-01T00:00:00.000Z", text: "dropped", kind: "note", status: "superseded" },
      ],
      todos: [
        { id: "T1", at: "2027-01-01T00:00:00.000Z", text: "finished", status: "done" },
        { id: "T2", at: "2027-01-01T00:00:00.000Z", text: "the open one", status: "pending" },
      ],
    })
    expect(summary).toContain("- N1 [note] kept")
    expect(summary).not.toContain("dropped")
    expect(summary).toContain("- T1 [done] finished")
    expect(summary).toContain("Next: work on todo T2: the open one")
  })
})
