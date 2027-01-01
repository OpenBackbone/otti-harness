import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  CODING_RULES_RUST_RELATIVE_PATH,
  CODING_RULES_PROMPT_RELATIVE_PATH,
  PR_REVIEW_PROMPT_MARKER,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_PR_REVIEWER,
  SUBAGENT_ROLE_REVIEWER,
  SUBAGENT_ROLE_WORKER,
  TOOL_NAMES,
  fullToolName,
} from "../src/constants"
import {
  formatSubagentBrief,
  loadCodingRulesInstructions,
  promptMarksPrReview,
  resolveSubagentRole,
} from "../src/task/instructions"
import {
  TEST_CUSTOM_REVIEWER_AGENT,
  TEST_FAMILY_B,
  TEST_IMPLEMENTER_AGENT,
  TEST_PR_REVIEWER_AGENT,
  TEST_REVIEWER_AGENT,
  TEST_TASK_REF,
  TEST_TEMP_PREFIX,
  TEST_WORKTREE_PATH,
} from "./constants"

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

describe("resolveSubagentRole", () => {
  test("resolves built-in roles and configured reviewer agents only", () => {
    const configured = { [TEST_REVIEWER_AGENT]: TEST_FAMILY_B }
    expect(resolveSubagentRole(SUBAGENT_ROLE_WORKER, {})).toBe(SUBAGENT_ROLE_WORKER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_ERRAND_RUNNER, {})).toBe(SUBAGENT_ROLE_ERRAND_RUNNER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_REVIEWER, {})).toBe(SUBAGENT_ROLE_REVIEWER)
    expect(resolveSubagentRole(SUBAGENT_ROLE_PR_REVIEWER, {})).toBe(SUBAGENT_ROLE_PR_REVIEWER)
    expect(resolveSubagentRole(TEST_REVIEWER_AGENT, configured)).toBe(SUBAGENT_ROLE_REVIEWER)
    expect(resolveSubagentRole(TEST_IMPLEMENTER_AGENT, configured)).toBeUndefined()
    expect(resolveSubagentRole("plan", configured)).toBeUndefined()
  })

  test("resolves configured pr reviewer agents distinctly from task reviewers", () => {
    const prConfigured = { [TEST_PR_REVIEWER_AGENT]: TEST_FAMILY_B }
    expect(resolveSubagentRole(TEST_PR_REVIEWER_AGENT, {}, prConfigured)).toBe(SUBAGENT_ROLE_PR_REVIEWER)
    expect(resolveSubagentRole(TEST_PR_REVIEWER_AGENT, {})).toBeUndefined()
    const both = { [TEST_PR_REVIEWER_AGENT]: TEST_FAMILY_B }
    expect(resolveSubagentRole(TEST_PR_REVIEWER_AGENT, both, prConfigured)).toBe(SUBAGENT_ROLE_REVIEWER)
  })

  test("resolves a marked prompt to the pr-reviewer role for a task-mapped agent", () => {
    const taskConfigured = { [TEST_CUSTOM_REVIEWER_AGENT]: TEST_FAMILY_B }
    const markedPrompt = `${PR_REVIEW_PROMPT_MARKER} Review PR ${TEST_TASK_REF}`
    expect(promptMarksPrReview(markedPrompt)).toBe(true)
    expect(promptMarksPrReview(TEST_TASK_REF)).toBe(false)
    expect(promptMarksPrReview(undefined)).toBe(false)
    expect(resolveSubagentRole(TEST_CUSTOM_REVIEWER_AGENT, taskConfigured, {}, markedPrompt)).toBe(
      SUBAGENT_ROLE_PR_REVIEWER,
    )
    expect(
      resolveSubagentRole(
        TEST_CUSTOM_REVIEWER_AGENT,
        taskConfigured,
        { [TEST_CUSTOM_REVIEWER_AGENT]: TEST_FAMILY_B },
        markedPrompt,
      ),
    ).toBe(SUBAGENT_ROLE_PR_REVIEWER)
    expect(resolveSubagentRole(TEST_CUSTOM_REVIEWER_AGENT, taskConfigured, {}, TEST_TASK_REF)).toBe(
      SUBAGENT_ROLE_REVIEWER,
    )
    expect(
      resolveSubagentRole(TEST_CUSTOM_REVIEWER_AGENT, taskConfigured, {}, TEST_TASK_REF, SUBAGENT_ROLE_PR_REVIEWER),
    ).toBe(SUBAGENT_ROLE_PR_REVIEWER)
    expect(resolveSubagentRole(TEST_IMPLEMENTER_AGENT, taskConfigured, {}, markedPrompt)).toBeUndefined()
  })
})

describe("formatSubagentBrief", () => {
  const taskLine = `Task: ${TEST_TASK_REF} (branch main); worktrees: ${TEST_WORKTREE_PATH}.`

  test("briefs the pr reviewer with status-first checks and the Auto-Review comment post", () => {
    const brief = formatSubagentBrief(SUBAGENT_ROLE_PR_REVIEWER, { taskLine })
    expect(brief).toContain(TEST_TASK_REF)
    expect(brief).toContain(fullToolName(TOOL_NAMES.taskStatus))
    expect(brief).toContain("Return CHANGES")
    expect(brief).toContain("Auto-Review: <full head SHA>")
    expect(brief).toContain("gt pr comment")
    expect(brief).toContain("close no task")
    expect(brief).not.toContain("{reviewTool}")
    expect(brief).not.toContain(fullToolName(TOOL_NAMES.taskReview))
  })

  test("briefs the worker with edit scope and no-commit rules", () => {
    const brief = formatSubagentBrief(SUBAGENT_ROLE_WORKER, { taskLine })
    expect(brief).toContain(TEST_WORKTREE_PATH)
    expect(brief).toContain("enough to compile; no logic")
    expect(brief).toContain("Do not commit, push, run forge commands")
  })

  test("briefs the errand runner with read-only distilled output rules", () => {
    const brief = formatSubagentBrief(SUBAGENT_ROLE_ERRAND_RUNNER, { taskLine })
    expect(brief).toContain("one per shell call")
    expect(brief).toContain("not-found")
    expect(brief).toContain("Do not edit files")
  })

  test("stays usable without a task line override", () => {
    expect(formatSubagentBrief(SUBAGENT_ROLE_WORKER)).toContain("Task: (none recorded).")
  })
})

