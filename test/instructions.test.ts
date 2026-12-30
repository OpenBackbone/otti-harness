import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  CODING_RULES_RUST_RELATIVE_PATH,
  CODING_RULES_PROMPT_RELATIVE_PATH,
  FORGE_GITHUB,
  STAGE_APPROVED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  TODO_KIND_STUB,
  TODO_SOURCE_PLAN,
  TODO_STATUS_DONE,
  TODO_STATUS_PENDING,
  TOOL_NAMES,
  fullToolName,
} from "../src/constants"
import {
  findCrossFamilyReviewers,
  formatRootInstruction,
  formatSubagentBrief,
  formatTruncationContext,
  loadCodingRulesInstructions,
  resolveSubagentRole,
} from "../src/task/instructions"
import {
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_IMPLEMENTER_AGENT,
  TEST_NOW,
  TEST_PLAN_TEXT,
  TEST_PULL_REQUEST,
  TEST_REPO_LABEL,
  TEST_REVIEWER_AGENT,
  TEST_TASK_REF,
  TEST_TEMP_PREFIX,
  TEST_WORKTREE_PATH,
} from "./constants"
import { buildTaskState } from "./helpers"

describe("loadCodingRulesInstructions", () => {
  test("loads the bundled coding-rules and Rust prompt assets from the default plugin root", () => {
    const instructions = loadCodingRulesInstructions()
    expect(instructions).toContain("# Coding rules")
    expect(instructions).toContain("Names a stranger can read")
    expect(instructions).toContain("Where the rules in [coding-rules.md](coding-rules.md) land in a Rust crate.")
    expect(instructions).toContain("No `.unwrap()` in non-test code")
    expect(instructions.endsWith("\n")).toBe(true)
  })

  test("reads assets under an explicit plugin root and names a missing asset on failure", () => {
    const root = mkdtempSync(join(tmpdir(), TEST_TEMP_PREFIX))
    try {
      const codingRulesPath = join(root, CODING_RULES_PROMPT_RELATIVE_PATH)
      mkdirSync(dirname(codingRulesPath), { recursive: true })
      writeFileSync(codingRulesPath, "# Fixture coding rules\n")
      expect(() => loadCodingRulesInstructions(root)).toThrow(
        new RegExp(`cannot load bundled prompt asset ${CODING_RULES_RUST_RELATIVE_PATH.replace(/\//g, "\\/")}`),
      )

      const rustPath = join(root, CODING_RULES_RUST_RELATIVE_PATH)
      mkdirSync(dirname(rustPath), { recursive: true })
      writeFileSync(rustPath, "# Fixture Rust rules\n")
      expect(loadCodingRulesInstructions(root)).toBe("# Fixture coding rules\n\n# Fixture Rust rules\n")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("resolveSubagentRole and findCrossFamilyReviewers", () => {
  test("resolves built-in roles and configured reviewer agents only", () => {
    const configured = { [TEST_REVIEWER_AGENT]: TEST_FAMILY_B }
    expect(resolveSubagentRole(SUBAGENT_ROLE_WORKER, {})).toBe(SUBAGENT_ROLE_WORKER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_ERRAND_RUNNER, {})).toBe(SUBAGENT_ROLE_ERRAND_RUNNER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_REVIEWER, {})).toBe(SUBAGENT_ROLE_REVIEWER)
    expect(resolveSubagentRole(TEST_REVIEWER_AGENT, configured)).toBe(SUBAGENT_ROLE_REVIEWER)
    expect(resolveSubagentRole(TEST_IMPLEMENTER_AGENT, configured)).toBeUndefined()
    expect(resolveSubagentRole("plan", configured)).toBeUndefined()
  })

  test("keeps only deduped candidates from another family and fails closed without a family", () => {
    const candidates = [
      { id: TEST_REVIEWER_AGENT, family: TEST_FAMILY_B },
      { id: TEST_IMPLEMENTER_AGENT, family: TEST_FAMILY_A },
      { id: TEST_REVIEWER_AGENT, family: TEST_FAMILY_B },
      { id: "other", family: "" },
    ]
    expect(findCrossFamilyReviewers(TEST_FAMILY_A, candidates)).toEqual([
      { id: TEST_REVIEWER_AGENT, family: TEST_FAMILY_B },
    ])
    expect(findCrossFamilyReviewers(undefined, candidates)).toEqual([])
    expect(findCrossFamilyReviewers("  ", candidates)).toEqual([])
    expect(
      findCrossFamilyReviewers(TEST_FAMILY_A, [
        { id: " ", family: TEST_FAMILY_B },
        { id: "blank-family", family: "  " },
        { id: TEST_REVIEWER_AGENT, family: ` ${TEST_FAMILY_B} ` },
      ]),
    ).toEqual([{ id: TEST_REVIEWER_AGENT, family: ` ${TEST_FAMILY_B} ` }])
  })
})

describe("formatRootInstruction", () => {
  test("gives read-only guidance without an active task", () => {
    const text = formatRootInstruction({
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
    })
    expect(text).toContain(fullToolName(TOOL_NAMES.taskStart))
    expect(text).toContain(fullToolName(TOOL_NAMES.taskPlan))
    expect(text).toContain("Never silently drop")

    const discussion = formatRootInstruction({
      agent: "plan",
      isDiscussionMode: true,
      manualMode: false,
    })
    expect(discussion).toContain("Discussion mode: read-only")
    expect(discussion).not.toContain(fullToolName(TOOL_NAMES.taskMerge))
    expect(discussion).not.toContain(fullToolName(TOOL_NAMES.taskPlan))
    expect(discussion).not.toContain("Merge approved PRs autonomously")
  })

  test("marks discussion mode read-only and build mode executable", () => {
    const state = buildTaskState()
    const discussion = formatRootInstruction({
      state,
      agent: "plan",
      isDiscussionMode: true,
      manualMode: false,
    })
    expect(discussion).toContain("Discussion mode: read-only")
    expect(discussion).toContain("do not edit, commit, push, open PRs, review, merge, or finish")
    expect(discussion).not.toContain("Next:")
    expect(discussion).not.toContain(fullToolName(TOOL_NAMES.taskMerge))
    expect(discussion).not.toContain(fullToolName(TOOL_NAMES.taskOpenPr))
    expect(discussion).not.toContain("Manual mode is off")
    const build = formatRootInstruction({
      state,
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
    })
    expect(build).toContain("Build mode: execute the task")
    expect(build).toContain(`Next: implement inside the task worktree, commit, then call ${fullToolName(TOOL_NAMES.taskOpenPr)}`)
  })

  test("surfaces the stub gate, pending todos, and the recorded plan", () => {
    const state = buildTaskState({
      plan: TEST_PLAN_TEXT,
      todos: [
        { id: "T1", title: "Add stubs", status: TODO_STATUS_PENDING, source: TODO_SOURCE_PLAN, kind: TODO_KIND_STUB },
        { id: "T2", title: "Build widget", status: TODO_STATUS_DONE, source: TODO_SOURCE_PLAN },
      ],
    })
    const text = formatRootInstruction({
      state,
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
    })
    expect(text).toContain("Stub gate: pending stub todos must merge before any implementation PR opens.")
    expect(text).toContain(`- [${TODO_STATUS_PENDING}] T1 Add stubs [stub]`)
    expect(text).toContain(`Recorded plan: ${TEST_PLAN_TEXT}`)
  })

  test("lists cross-family reviewers or warns when none is available", () => {
    const state = buildTaskState()
    const available = formatRootInstruction({
      state,
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
      reviewers: [
        { id: TEST_REVIEWER_AGENT, family: TEST_FAMILY_B },
        { id: TEST_IMPLEMENTER_AGENT, family: TEST_FAMILY_A },
      ],
    })
    expect(available).toContain(`Cross-family reviewers available: ${TEST_REVIEWER_AGENT}`)
    const none = formatRootInstruction({
      state,
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
      reviewers: [{ id: TEST_IMPLEMENTER_AGENT, family: TEST_FAMILY_A }],
    })
    expect(none).toContain("No cross-family reviewer is available")
    expect(none).not.toContain("Manual mode is off: merge approved PRs autonomously")
  })

  test("suppresses the Next step when no cross-family reviewer is available", () => {
    const sameFamilyOnly = [{ id: TEST_IMPLEMENTER_AGENT, family: TEST_FAMILY_A }]
    const approved = formatRootInstruction({
      state: buildTaskState({ stage: STAGE_APPROVED }),
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
      reviewers: sameFamilyOnly,
    })
    expect(approved).toContain("No cross-family reviewer is available")
    expect(approved).not.toContain("Next:")
    expect(approved).not.toContain(`merge with ${fullToolName(TOOL_NAMES.taskMerge)}`)

    const reviewing = formatRootInstruction({
      state: buildTaskState({ stage: STAGE_REVIEWING }),
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: false,
      reviewers: sameFamilyOnly,
    })
    expect(reviewing).toContain("No cross-family reviewer is available")
    expect(reviewing).not.toContain("Next:")
    expect(reviewing).not.toContain(`call ${fullToolName(TOOL_NAMES.taskReview)}`)
  })

  test("blocks autonomous merge guidance while manual mode is on", () => {
    const state = buildTaskState({ stage: STAGE_APPROVED, manualMode: true })
    const text = formatRootInstruction({
      state,
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: true,
    })
    expect(text).toContain("Manual mode is active: do not merge autonomously")
    expect(text).toContain("/manual off")

    // Session-only manual mode (recorded state still off) must not produce a merge Next step.
    const sessionManual = formatRootInstruction({
      state: buildTaskState({ stage: STAGE_APPROVED, manualMode: false }),
      agent: TEST_IMPLEMENTER_AGENT,
      isDiscussionMode: false,
      manualMode: true,
    })
    expect(sessionManual).toContain("manual mode is active (/manual)")
    expect(sessionManual).not.toContain(`merge with ${fullToolName(TOOL_NAMES.taskMerge)}`)
    expect(sessionManual).toContain("Manual mode is active: do not merge autonomously")
  })
})

describe("formatSubagentBrief", () => {
  const state = buildTaskState()

  test("briefs the reviewer with status-first checks and the review tool", () => {
    const brief = formatSubagentBrief(SUBAGENT_ROLE_REVIEWER, state)
    expect(brief).toContain(TEST_TASK_REF)
    expect(brief).toContain(fullToolName(TOOL_NAMES.taskStatus))
    expect(brief).toContain("Return CHANGES")
    expect(brief).toContain(fullToolName(TOOL_NAMES.taskReview))
    expect(brief).toContain("Do not edit files, commit, push, or contact servers.")
  })

  test("briefs the worker with edit scope and no-commit rules", () => {
    const brief = formatSubagentBrief(SUBAGENT_ROLE_WORKER, state)
    expect(brief).toContain(TEST_WORKTREE_PATH)
    expect(brief).toContain("enough to compile; no logic")
    expect(brief).toContain("Do not commit, push, run forge commands")
  })

  test("briefs the errand runner with read-only distilled output rules", () => {
    const brief = formatSubagentBrief(SUBAGENT_ROLE_ERRAND_RUNNER, state)
    expect(brief).toContain("one per shell call")
    expect(brief).toContain("not-found")
    expect(brief).toContain("Do not edit files")
  })

  test("stays usable without task state", () => {
    expect(formatSubagentBrief(SUBAGENT_ROLE_WORKER)).toContain("Task: (none recorded).")
  })
})

describe("formatTruncationContext", () => {
  test("renders stage, snapshot, todos, notes, PRs, worktrees, and next step deterministically", () => {
    const state = buildTaskState({
      plan: TEST_PLAN_TEXT,
      issueSnapshot: {
        title: "Add widget",
        body: "Spec body",
        author: "owner",
        hash: "abc123",
        capturedAt: TEST_NOW,
      },
      todos: [
        { id: "T1", title: "Add stubs", status: TODO_STATUS_DONE, source: TODO_SOURCE_PLAN, kind: TODO_KIND_STUB, evidence: "PR #1" },
      ],
      notes: [{ at: TEST_NOW, text: "Checked the parser" }],
      pullRequests: [{ ...TEST_PULL_REQUEST }],
    })
    const text = formatTruncationContext(state)
    expect(text).toContain("Deterministic task-state compaction")
    expect(text).toContain(`stage: ${STAGE_PLANNED}`)
    expect(text).toContain("Issue snapshot: Add widget (hash abc123")
    expect(text).toContain("Spec body")
    expect(text).toContain(`- [${TODO_STATUS_DONE}] T1 Add stubs [stub] evidence: PR #1`)
    expect(text).toContain(`- ${TEST_NOW}: Checked the parser`)
    expect(text).toContain(`${TEST_REPO_LABEL}#7 [${FORGE_GITHUB}, open]`)
    expect(text).toContain(TEST_WORKTREE_PATH)
    expect(text).toContain("Next:")
    expect(text).not.toContain("spec drift")
  })

  test("flags live-issue drift against the snapshot and stays silent when unchanged", () => {
    const state = buildTaskState({
      issueSnapshot: { title: "Add widget", body: "Spec body", author: "owner", hash: "abc123", capturedAt: TEST_NOW },
    })
    const drifted = formatTruncationContext(state, { title: "Add widget v2", body: "Spec body" })
    expect(drifted).toContain("Live issue differs from the initial snapshot (spec drift).")
    expect(drifted).toContain("Add widget v2")
    const unchanged = formatTruncationContext(state, { title: "Add widget", body: "Spec body" })
    expect(unchanged).not.toContain("spec drift")
  })
})
