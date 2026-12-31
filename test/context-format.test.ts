import { describe, expect, test } from "bun:test"
import {
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  VERDICT_APPROVE,
} from "../src/constants"
import {
  appendContextNote,
  applyContextGroup,
  createSessionContext,
} from "../src/agents/context"
import {
  buildGuidelineInstruction,
  formatContextTruncation,
  loadBehaviourGuidelines,
} from "../src/agents/format"
import { loadCodingRulesInstructions } from "../src/task/instructions"
import { applyGroupTaskReview, requestGroupTaskFinish } from "../src/agents/group"
import {
  TEST_BEHAVIOUR_GUIDELINES,
  TEST_CODING_GUIDELINES,
  TEST_CONTEXT_NOTE,
  TEST_DEFINITION_OF_DONE,
  TEST_FAMILY_A,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TASK_TITLE_B,
  TEST_GROUP_TITLE,
  TEST_LATER,
  TEST_NOW,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
} from "./constants"
import { buildDraftGroup, buildLockedGroup, buildReviewerReview } from "./helpers"

describe("Context truncation formatting", () => {
  test("summarizes an empty Context without a group", () => {
    const summary = formatContextTruncation(createSessionContext(TEST_NOW))
    expect(summary.startsWith("Deterministic session-context compaction")).toBe(true)
    expect(summary).toContain("Task group: none")
    expect(summary).toContain("Next: no task group recorded")
    expect(summary).toContain("Resume from this state")
  })

  test("keeps a notes-only discussion optional instead of directing task creation", () => {
    const context = appendContextNote(createSessionContext(TEST_NOW), TEST_CONTEXT_NOTE, TEST_LATER)
    const summary = formatContextTruncation(context)
    expect(summary).toContain(TEST_CONTEXT_NOTE)
    expect(summary).toContain("a group is optional, so proceed directly")
    expect(summary).not.toContain("draft one in plan mode, then start it")
  })

  test("directs a newly locked pending group to finish the work before requesting review", () => {
    const context = applyContextGroup(createSessionContext(TEST_NOW), buildLockedGroup(), TEST_NOW)
    const summary = formatContextTruncation(context)
    expect(summary).toContain(
      "Next: implement the pending task until its definition of done is met, then request finish; only the reviewer closes tasks",
    )
  })

  test("summarizes a locked group with task states, definitions of done, and notes", () => {
    const verifying = requestGroupTaskFinish(buildLockedGroup(), TEST_TODO_ID_1, TEST_LATER)
    const context = appendContextNote(
      applyContextGroup(createSessionContext(TEST_NOW), verifying, TEST_NOW),
      TEST_CONTEXT_NOTE,
      TEST_LATER,
    )
    const summary = formatContextTruncation(context)
    expect(summary).toContain(
      `Task group: ${TEST_GROUP_TITLE} | state: ${GROUP_STATE_LOCKED} | tasks: 2 (0 closed, 2 open)`,
    )
    expect(summary).toContain(`[${GROUP_TASK_STATE_VERIFYING}] ${TEST_TODO_ID_1} ${TEST_GROUP_TASK_TITLE}`)
    expect(summary).toContain(`[${GROUP_TASK_STATE_PENDING}] ${TEST_TODO_ID_2} ${TEST_GROUP_TASK_TITLE_B}`)
    expect(summary).toContain(`definition of done: ${TEST_DEFINITION_OF_DONE}`)
    expect(summary).toContain(TEST_CONTEXT_NOTE)
    expect(summary).toContain(`task ${TEST_TODO_ID_1} awaits a reviewer verdict`)
  })

  test("reports a draft group as awaiting build-mode start", () => {
    const draft = buildDraftGroup()
    const context = applyContextGroup(createSessionContext(TEST_NOW), draft, TEST_NOW)
    const summary = formatContextTruncation(context)
    expect(summary).toContain(`state: ${GROUP_STATE_DRAFT}`)
    expect(summary).toContain("Next: group is drafted; start it in build mode to lock it")
  })

  test("reports a finished group with every task closed", () => {
    const verifying = requestGroupTaskFinish(buildLockedGroup(), TEST_TODO_ID_1, TEST_LATER)
    const oneClosed = applyGroupTaskReview(verifying, TEST_TODO_ID_1, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    const verifyingSecond = requestGroupTaskFinish(oneClosed, TEST_TODO_ID_2, TEST_LATER)
    const finished = applyGroupTaskReview(verifyingSecond, TEST_TODO_ID_2, buildReviewerReview(VERDICT_APPROVE), TEST_FAMILY_A, TEST_LATER)
    expect(finished.state).toBe(GROUP_STATE_FINISHED)
    const context = applyContextGroup(createSessionContext(TEST_NOW), finished, TEST_NOW)
    const summary = formatContextTruncation(context)
    expect(summary).toContain(`state: ${GROUP_STATE_FINISHED} | tasks: 2 (2 closed, 0 open)`)
    expect(summary).toContain(`[${GROUP_TASK_STATE_CLOSED}] ${TEST_TODO_ID_1}`)
    expect(summary).toContain("Next: all tasks are closed; the group is finished")
  })
})

describe("guideline instruction formatting", () => {
  test("places trimmed behaviour guidelines before coding guidelines", () => {
    const instruction = buildGuidelineInstruction(
      `  ${TEST_BEHAVIOUR_GUIDELINES}  `,
      TEST_CODING_GUIDELINES,
    )
    expect(instruction.indexOf(TEST_BEHAVIOUR_GUIDELINES)).toBeLessThan(
      instruction.indexOf(TEST_CODING_GUIDELINES),
    )
    expect(instruction).toContain("## Behaviour guidelines")
    expect(instruction).toContain("## Coding guidelines")
    expect(instruction.startsWith("  ")).toBe(false)
  })

  test("composes the real bundled behaviour asset with the real coding guidelines", () => {
    const instruction = buildGuidelineInstruction(loadBehaviourGuidelines(), loadCodingRulesInstructions())
    expect(instruction.indexOf("## Behaviour guidelines")).toBeLessThan(
      instruction.indexOf("## Coding guidelines"),
    )
    expect(loadBehaviourGuidelines().startsWith("# Behaviour guidelines")).toBe(true)
    expect(instruction).toContain("Understand before adding")
    expect(instruction).toContain("search prior")
    expect(instruction).toContain("knowledge-base")
    expect(instruction).toContain("user declines the search")
    expect(instruction).toContain("# Coding rules")
  })

  test("omits blank guideline sections and returns empty when both are blank", () => {
    expect(buildGuidelineInstruction(" ", TEST_CODING_GUIDELINES)).toBe(
      `## Coding guidelines\n${TEST_CODING_GUIDELINES}`,
    )
    expect(buildGuidelineInstruction(TEST_BEHAVIOUR_GUIDELINES, "")).toBe(
      `## Behaviour guidelines\n${TEST_BEHAVIOUR_GUIDELINES}`,
    )
    expect(buildGuidelineInstruction("", " ")).toBe("")
  })
})
