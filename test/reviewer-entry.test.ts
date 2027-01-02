import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CODING_RULES_HEADING,
  REQUEST_REVIEW_TOOL,
  REVIEWER_DEFAULT_AGENT_ID,
  REVIEWER_PERMISSIONS,
  REVIEWER_PROMPT_HEADING,
  REVIEWER_SUBAGENT_MODE,
  REVIEW_FAILED_MESSAGE,
  REVIEW_MISSING_REPLY_MESSAGE,
} from "../src/constants"
import { extractLatestAssistantText } from "../src/reviewer/tool"
import reviewerPlugin from "../src/reviewer/index"
import {
  TEMPORARY_DIRECTORY_PREFIX,
  TEST_CODING_RULES_PRIMARY,
  TEST_CODING_RULES_SECONDARY,
  TEST_PARENT_SESSION_ID,
  TEST_REVIEWER_MODEL_SPEC,
  TEST_REVIEW_ERROR_MESSAGE,
  TEST_REVIEW_GOAL,
  TEST_REVIEW_NOTES,
  TEST_REVIEW_OUT_OF_SCOPE,
  TEST_REVIEW_REPLY,
  TEST_REVIEW_SESSION_ID,
  TEST_REVIEW_TARGET,
  TEST_REVIEW_WORKTREE,
} from "./constants"
import { createFakeContext } from "./helpers"

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

/** Creates a temp directory containing two synthetic coding-rules files. */
function createRulesFiles(): { primary: string; secondary: string } {
  const dir = mkdtempSync(join(tmpdir(), TEMPORARY_DIRECTORY_PREFIX))
  tempDirs.push(dir)
  const primary = join(dir, "core.md")
  const secondary = join(dir, "lang.md")
  writeFileSync(primary, TEST_CODING_RULES_PRIMARY)
  writeFileSync(secondary, TEST_CODING_RULES_SECONDARY)
  return { primary, secondary }
}

describe("otti-reviewer entrypoint", () => {
  test("registers a read-only subagent with baked-in prompt and ordered codingRules", async () => {
    const rules = createRulesFiles()
    const fake = createFakeContext({
      rawOptions: {
        reviewer: {
          model: TEST_REVIEWER_MODEL_SPEC,
          codingRules: [rules.primary, rules.secondary],
        },
      },
      createdSessionID: TEST_REVIEW_SESSION_ID,
      sessionMessages: [
        { type: "assistant", content: [{ type: "text", text: TEST_REVIEW_REPLY }] },
      ],
    })
    await reviewerPlugin.setup(fake.context as never)

    const agent = fake.agents.get(REVIEWER_DEFAULT_AGENT_ID)
    expect(agent).toBeDefined()
    expect(agent?.mode).toBe(REVIEWER_SUBAGENT_MODE)
    expect(agent?.permissions).toEqual(REVIEWER_PERMISSIONS.map((permission) => ({ ...permission })))
    expect(agent?.model).toEqual({
      providerID: "example-provider",
      id: "example-model",
      variant: "low",
    })
    expect(agent?.instructions).toContain(REVIEWER_PROMPT_HEADING)
    expect(agent?.instructions).toContain("Coding rules first.")
    expect(agent?.instructions).toContain(CODING_RULES_HEADING)
    const primaryIndex = agent?.instructions?.indexOf(rules.primary) ?? -1
    const secondaryIndex = agent?.instructions?.indexOf(rules.secondary) ?? -1
    expect(primaryIndex).toBeGreaterThan(-1)
    expect(secondaryIndex).toBeGreaterThan(primaryIndex)
    expect(agent?.instructions).toContain("Use named constants.")
    expect(agent?.instructions).toContain("Keep branches flat.")
  })

  test("fails loudly naming the missing codingRules file", async () => {
    const missing = join(tmpdir(), "does-not-exist-coding-rules.md")
    const fake = createFakeContext({
      rawOptions: {
        reviewer: { codingRules: [missing] },
      },
    })
    await expect(reviewerPlugin.setup(fake.context as never)).rejects.toThrow(missing)
  })

  test("requestReview creates a child session, waits, and returns sessionID plus review", async () => {
    const rules = createRulesFiles()
    const fake = createFakeContext({
      rawOptions: {
        reviewer: {
          model: TEST_REVIEWER_MODEL_SPEC,
          codingRules: [rules.primary],
        },
      },
      createdSessionID: TEST_REVIEW_SESSION_ID,
      sessionMessages: [
        { type: "user", content: [{ type: "text", text: "ignored" }] },
        { type: "assistant", content: [{ type: "text", text: TEST_REVIEW_REPLY }] },
      ],
    })
    await reviewerPlugin.setup(fake.context as never)

    expect(fake.tools.map((tool) => tool.name)).toEqual([REQUEST_REVIEW_TOOL])
    const tool = fake.tools[0]!
    expect(tool.options).toEqual({ codemode: true })
    const result = (await tool.execute(
      {
        target: TEST_REVIEW_TARGET,
        worktree: TEST_REVIEW_WORKTREE,
        goal: TEST_REVIEW_GOAL,
        outOfScope: TEST_REVIEW_OUT_OF_SCOPE,
      },
      { sessionID: TEST_PARENT_SESSION_ID },
    )) as { content: string }

    expect(fake.sessionCalls.created).toEqual([
      {
        parentID: TEST_PARENT_SESSION_ID,
        title: `Review: ${TEST_REVIEW_TARGET}`,
        agent: REVIEWER_DEFAULT_AGENT_ID,
        model: {
          providerID: "example-provider",
          id: "example-model",
          variant: "low",
        },
        location: { directory: TEST_REVIEW_WORKTREE },
      },
    ])
    expect(fake.sessionCalls.prompted).toHaveLength(1)
    expect(fake.sessionCalls.prompted[0]?.sessionID).toBe(TEST_REVIEW_SESSION_ID)
    expect(fake.sessionCalls.prompted[0]?.text).toContain(TEST_REVIEW_TARGET)
    expect(fake.sessionCalls.prompted[0]?.text).toContain(TEST_REVIEW_WORKTREE)
    expect(fake.sessionCalls.prompted[0]?.text).toContain(TEST_REVIEW_GOAL)
    expect(fake.sessionCalls.prompted[0]?.text).toContain(TEST_REVIEW_OUT_OF_SCOPE)
    expect(fake.sessionCalls.waited).toEqual([{ sessionID: TEST_REVIEW_SESSION_ID }])
    expect(fake.sessionCalls.context).toEqual([{ sessionID: TEST_REVIEW_SESSION_ID }])
    expect(result.content).toBe(`sessionID: ${TEST_REVIEW_SESSION_ID}\n\n${TEST_REVIEW_REPLY}`)
  })

  test("requestReview reuses sessionID for re-review", async () => {
    const rules = createRulesFiles()
    const fake = createFakeContext({
      rawOptions: {
        reviewer: { codingRules: [rules.primary] },
      },
      sessionMessages: [
        { type: "assistant", content: [{ type: "text", text: TEST_REVIEW_REPLY }] },
      ],
    })
    await reviewerPlugin.setup(fake.context as never)

    const result = (await fake.tools[0]!.execute({
      target: TEST_REVIEW_TARGET,
      worktree: TEST_REVIEW_WORKTREE,
      goal: TEST_REVIEW_GOAL,
      notes: TEST_REVIEW_NOTES,
      sessionID: TEST_REVIEW_SESSION_ID,
    })) as { content: string }

    expect(fake.sessionCalls.created).toEqual([])
    expect(fake.sessionCalls.prompted[0]?.sessionID).toBe(TEST_REVIEW_SESSION_ID)
    expect(fake.sessionCalls.prompted[0]?.text).toContain(TEST_REVIEW_NOTES)
    expect(result.content).toBe(`sessionID: ${TEST_REVIEW_SESSION_ID}\n\n${TEST_REVIEW_REPLY}`)
  })

  test("stays inactive when options are invalid", async () => {
    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (message?: unknown) => {
      warnings.push(String(message))
    }
    try {
      const fake = createFakeContext({
        rawOptions: { reviewer: { codingRules: ["/abs/rules.md"], permissions: [] } },
      })
      await reviewerPlugin.setup(fake.context as never)
      expect(fake.agents.size).toBe(0)
      expect(fake.tools).toEqual([])
      expect(warnings.some((warning) => warning.includes("invalid options"))).toBe(true)
    } finally {
      console.warn = originalWarn
    }
  })
})

describe("extractLatestAssistantText", () => {
  test("throws when the latest assistant message errored", () => {
    expect(() =>
      extractLatestAssistantText([
        { type: "assistant", error: { message: TEST_REVIEW_ERROR_MESSAGE } },
      ]),
    ).toThrow(`${REVIEW_FAILED_MESSAGE}: ${TEST_REVIEW_ERROR_MESSAGE}`)
  })

  test("throws when no assistant text reply exists", () => {
    expect(() => extractLatestAssistantText([{ type: "user", content: [] }])).toThrow(
      REVIEW_MISSING_REPLY_MESSAGE,
    )
  })
})
