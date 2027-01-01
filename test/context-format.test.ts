import { describe, expect, test } from "bun:test"
import {
  GROUP_REPLAN_DECISION_CLOSE_GROUP,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  PR_REVIEW_PROMPT_MARKER,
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
import {
  applyGroupTaskReview,
  decideGroupReplan,
  requestGroupReplan,
  requestGroupTaskFinish,
  setGroupManualMerge,
} from "../src/agents/group"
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
  TEST_PR_REFERENCE,
  TEST_REPLAN_REASON,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
} from "./constants"
import { buildDraftGroup, buildLockedGroup, buildLockedPrDeliveryGroup, buildReviewerReview } from "./helpers"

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
      "Next: implement the pending task until its definition of done is met, then request finish; only the task reviewer closes tasks",
    )
    expect(summary).toContain("manual merge: off")
    expect(summary).toContain(`(operation)`)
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
    expect(summary).toContain(`task ${TEST_TODO_ID_1} awaits a task reviewer verdict`)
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

  test("routes a pending pr-delivery task through PR review and the merge actor", () => {
    const locked = buildLockedPrDeliveryGroup(TEST_PR_REFERENCE)
    const summary = formatContextTruncation(applyContextGroup(createSessionContext(TEST_NOW), locked, TEST_NOW))
    expect(summary).toContain(`(pr-delivery, PR ${TEST_PR_REFERENCE}, unmerged)`)
    expect(summary).toContain("have a separate pr reviewer post its Auto-Review on the exact head before asking for a merge; merge it yourself after approval")
    const manual = formatContextTruncation(
      applyContextGroup(createSessionContext(TEST_NOW), setGroupManualMerge(locked, true, TEST_LATER), TEST_NOW),
    )
    expect(manual).toContain("manual merge: on")
    expect(manual).toContain("the human merges (manual merge on); do not merge it yourself")
  })

  test("reports a replan awaiting the owner and a group closed by replan permit", () => {
    const requested = requestGroupReplan(buildLockedGroup(), TEST_REPLAN_REASON, TEST_LATER)
    const awaiting = formatContextTruncation(applyContextGroup(createSessionContext(TEST_NOW), requested, TEST_NOW))
    expect(awaiting).toContain(`Replan requested: ${TEST_REPLAN_REASON} (at ${TEST_LATER}); awaiting the owner's decision`)
    expect(awaiting).toContain(`Next: replan requested: ${TEST_REPLAN_REASON}; report it to the owner`)
    const closed = decideGroupReplan(requested, GROUP_REPLAN_DECISION_CLOSE_GROUP, TEST_LATER)
    const summary = formatContextTruncation(applyContextGroup(createSessionContext(TEST_NOW), closed, TEST_NOW))
    expect(summary).toContain("Next: group closed by owner-permitted replan; draft a revised group if the owner wants one")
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
    expect(instruction).toContain("## Task groups")
    expect(instruction).toContain("append a new task first")
    expect(instruction).toContain("Auto-Plan comment on the group's linked issue")
    expect(instruction).toContain("separate pr-reviewer session to post its review verdict on the exact")
    expect(instruction).toContain(PR_REVIEW_PROMPT_MARKER)
    expect(instruction).toContain("ask for a merge")
    expect(instruction).toContain("never reviews its own PR")
    expect(instruction).toContain("task is not done until its PR has merged")
    expect(instruction).toContain("Only explicit owner")
    expect(instruction).toContain("approval moves in-scope work out")
    expect(instruction).toContain("reuse map")
    expect(instruction).toContain("enough to compile, no logic")
    expect(instruction).toContain("different model family")
    expect(instruction).toContain("## Prior art")
    expect(instruction).toContain("incident issue")
    expect(instruction).toContain("Waiting on you")
    expect(instruction).toContain("final report comment")
    expect(instruction).toContain("**Lessons**")
    expect(instruction).toContain("record its ref with group_note")
    expect(instruction).toContain("harness is forge-free")
    expect(instruction).toContain("milestone comments only")
    expect(instruction).not.toContain("🔵")
    expect(instruction).toContain("owner's explicit")
    expect(instruction).not.toContain("/manual")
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
