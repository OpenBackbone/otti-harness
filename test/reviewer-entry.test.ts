import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CODING_RULES_HEADING,
  REQUEST_REVIEW_TOOL,
  REVIEWER_PLUGIN_ID,
  REVIEWER_PROMPT_HEADING,
  REVIEWER_SUBAGENT_MODE,
  REVIEW_FAILED_MESSAGE,
  REVIEW_INVALID_SESSION_PREFIX,
  REVIEW_MISSING_REPLY_MESSAGE,
  REVIEW_SESSION_PARENT_MISSING_DETAIL,
  REVIEW_TOOL_TRANSFORM_MISSING_MESSAGE,
} from "../src/constants"
import reviewerPlugin from "../src/reviewer/index"
import {
  TEMPORARY_DIRECTORY_PREFIX,
  TEST_CODING_RULES_PRIMARY,
  TEST_CODING_RULES_SECONDARY,
  TEST_MESSAGE_ID_ERROR,
  TEST_MESSAGE_ID_NEW,
  TEST_MESSAGE_ID_OLD,
  TEST_MESSAGE_ID_REPLY,
  TEST_MESSAGE_ID_USER,
  TEST_OTHER_AGENT_ID,
  TEST_OTHER_PARENT_SESSION_ID,
  TEST_PARENT_SESSION_ID,
  TEST_REVIEWER_MODEL_ID,
  TEST_REVIEWER_MODEL_SPEC,
  TEST_REVIEWER_MODEL_VARIANT,
  TEST_REVIEWER_PROVIDER_ID,
  TEST_REVIEW_ERROR_MESSAGE,
  TEST_REVIEW_GOAL,
  TEST_REVIEW_NOTES,
  TEST_REVIEW_OUT_OF_SCOPE,
  TEST_REVIEW_REPLY,
  TEST_REVIEW_SESSION_ID,
  TEST_REVIEW_TARGET,
  TEST_REVIEW_WORKTREE,
  TEST_RULES_PRIMARY_PATH,
  TEST_STALE_APPROVE_REPLY,
} from "./constants"
import { captureWarnings, createAssistantTextMessage, createFakeContext } from "./helpers"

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

/** Builds a review request fixture with optional overrides. */
function buildRequest(overrides: Record<string, unknown> = {}) {
  return {
    target: TEST_REVIEW_TARGET,
    worktree: TEST_REVIEW_WORKTREE,
    goal: TEST_REVIEW_GOAL,
    ...overrides,
  }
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
    })
    await reviewerPlugin.setup(fake.context as never)

    const agent = fake.agents.get(REVIEWER_PLUGIN_ID)
    expect(agent).toBeDefined()
    expect(agent?.mode).toBe(REVIEWER_SUBAGENT_MODE)
    expect(agent?.permissions).toEqual([{ action: "edit", resource: "*", effect: "deny" }])
    expect(agent?.model).toEqual({
      providerID: TEST_REVIEWER_PROVIDER_ID,
      id: TEST_REVIEWER_MODEL_ID,
      variant: TEST_REVIEWER_MODEL_VARIANT,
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
      rawOptions: { reviewer: { codingRules: [missing] } },
    })
    await expect(reviewerPlugin.setup(fake.context as never)).rejects.toThrow(missing)
  })

  test("fails loudly when tool.transform is unavailable", async () => {
    const rules = createRulesFiles()
    const fake = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      omitToolTransform: true,
    })
    await expect(reviewerPlugin.setup(fake.context as never)).rejects.toThrow(
      REVIEW_TOOL_TRANSFORM_MISSING_MESSAGE,
    )
  })

  test("requestReview creates a child session, waits, and returns structured output", async () => {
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
        { id: TEST_MESSAGE_ID_USER, type: "user", content: [{ type: "text", text: "ignored" }] },
        createAssistantTextMessage(TEST_MESSAGE_ID_REPLY, TEST_REVIEW_REPLY),
      ],
    })
    await reviewerPlugin.setup(fake.context as never)

    expect(fake.tools.map((tool) => tool.name)).toEqual([REQUEST_REVIEW_TOOL])
    const tool = fake.tools[0]!
    expect(tool.options).toEqual({ codemode: true })
    const result = (await tool.execute(
      buildRequest({ outOfScope: TEST_REVIEW_OUT_OF_SCOPE }),
      { sessionID: TEST_PARENT_SESSION_ID },
    )) as { output: { sessionID: string; review: string }; content: string }

    expect(fake.sessionCalls.created).toEqual([
      {
        parentID: TEST_PARENT_SESSION_ID,
        title: `Review: ${TEST_REVIEW_TARGET}`,
        agent: REVIEWER_PLUGIN_ID,
        model: {
          providerID: TEST_REVIEWER_PROVIDER_ID,
          id: TEST_REVIEWER_MODEL_ID,
          variant: TEST_REVIEWER_MODEL_VARIANT,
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
    expect(result.output).toEqual({ sessionID: TEST_REVIEW_SESSION_ID, review: TEST_REVIEW_REPLY })
    expect(result.content).toBe(`sessionID: ${TEST_REVIEW_SESSION_ID}\n\n${TEST_REVIEW_REPLY}`)
  })

  test("requestReview validates and reuses sessionID for re-review", async () => {
    const rules = createRulesFiles()
    const prior = createAssistantTextMessage(TEST_MESSAGE_ID_OLD, TEST_STALE_APPROVE_REPLY)
    const fresh = createAssistantTextMessage(TEST_MESSAGE_ID_NEW, TEST_REVIEW_REPLY)
    const fake = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      sessionRecord: {
        id: TEST_REVIEW_SESSION_ID,
        agent: REVIEWER_PLUGIN_ID,
        parentID: TEST_PARENT_SESSION_ID,
      },
      sessionMessages: [prior],
      sessionMessagesAfterPrompt: [prior, fresh],
    })
    await reviewerPlugin.setup(fake.context as never)

    const result = (await fake.tools[0]!.execute(
      buildRequest({ notes: TEST_REVIEW_NOTES, sessionID: TEST_REVIEW_SESSION_ID }),
      { sessionID: TEST_PARENT_SESSION_ID },
    )) as { output: { sessionID: string; review: string }; content: string }

    expect(fake.sessionCalls.created).toEqual([])
    expect(fake.sessionCalls.fetched).toEqual([{ sessionID: TEST_REVIEW_SESSION_ID }])
    expect(fake.sessionCalls.prompted[0]?.sessionID).toBe(TEST_REVIEW_SESSION_ID)
    expect(fake.sessionCalls.prompted[0]?.text).toContain(TEST_REVIEW_NOTES)
    expect(result.output).toEqual({ sessionID: TEST_REVIEW_SESSION_ID, review: TEST_REVIEW_REPLY })
  })

  test("requestReview rejects a reused session owned by another agent or parent", async () => {
    const rules = createRulesFiles()
    const wrongAgent = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      sessionRecord: {
        id: TEST_REVIEW_SESSION_ID,
        agent: TEST_OTHER_AGENT_ID,
        parentID: TEST_PARENT_SESSION_ID,
      },
    })
    await reviewerPlugin.setup(wrongAgent.context as never)
    await expect(
      wrongAgent.tools[0]!.execute(buildRequest({ sessionID: TEST_REVIEW_SESSION_ID }), {
        sessionID: TEST_PARENT_SESSION_ID,
      }),
    ).rejects.toThrow(REVIEW_INVALID_SESSION_PREFIX)

    const wrongParent = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      sessionRecord: {
        id: TEST_REVIEW_SESSION_ID,
        agent: REVIEWER_PLUGIN_ID,
        parentID: TEST_OTHER_PARENT_SESSION_ID,
      },
    })
    await reviewerPlugin.setup(wrongParent.context as never)
    await expect(
      wrongParent.tools[0]!.execute(buildRequest({ sessionID: TEST_REVIEW_SESSION_ID }), {
        sessionID: TEST_PARENT_SESSION_ID,
      }),
    ).rejects.toThrow(REVIEW_INVALID_SESSION_PREFIX)
    await expect(
      wrongParent.tools[0]!.execute(buildRequest({ sessionID: TEST_REVIEW_SESSION_ID }), {}),
    ).rejects.toThrow(REVIEW_SESSION_PARENT_MISSING_DETAIL)
  })

  test("requestReview does not return a stale approval when the new turn has no text", async () => {
    const rules = createRulesFiles()
    const prior = createAssistantTextMessage(TEST_MESSAGE_ID_OLD, TEST_STALE_APPROVE_REPLY)
    const emptyNew = createAssistantTextMessage(TEST_MESSAGE_ID_NEW, "")
    const fake = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      sessionRecord: {
        id: TEST_REVIEW_SESSION_ID,
        agent: REVIEWER_PLUGIN_ID,
        parentID: TEST_PARENT_SESSION_ID,
      },
      sessionMessages: [prior],
      sessionMessagesAfterPrompt: [prior, { id: TEST_MESSAGE_ID_USER, type: "user", content: [] }, emptyNew],
    })
    await reviewerPlugin.setup(fake.context as never)

    await expect(
      fake.tools[0]!.execute(buildRequest({ sessionID: TEST_REVIEW_SESSION_ID }), {
        sessionID: TEST_PARENT_SESSION_ID,
      }),
    ).rejects.toThrow(REVIEW_MISSING_REPLY_MESSAGE)
  })

  test("requestReview fails loudly on an assistant error or missing reply", async () => {
    const rules = createRulesFiles()
    const errored = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      sessionMessages: [
        { id: TEST_MESSAGE_ID_ERROR, type: "assistant", error: { message: TEST_REVIEW_ERROR_MESSAGE }, content: [] },
      ],
    })
    await reviewerPlugin.setup(errored.context as never)
    await expect(errored.tools[0]!.execute(buildRequest(), {})).rejects.toThrow(
      `${REVIEW_FAILED_MESSAGE}: ${TEST_REVIEW_ERROR_MESSAGE}`,
    )

    const missing = createFakeContext({
      rawOptions: { reviewer: { codingRules: [rules.primary] } },
      sessionMessages: [{ id: TEST_MESSAGE_ID_USER, type: "user", content: [] }],
    })
    await reviewerPlugin.setup(missing.context as never)
    await expect(missing.tools[0]!.execute(buildRequest(), {})).rejects.toThrow(REVIEW_MISSING_REPLY_MESSAGE)
  })

  test("stays inactive when options are invalid", async () => {
    let fake: ReturnType<typeof createFakeContext> | undefined
    const warnings = await captureWarnings(async () => {
      fake = createFakeContext({
        rawOptions: { reviewer: { codingRules: [TEST_RULES_PRIMARY_PATH], permissions: [] } },
      })
      await reviewerPlugin.setup(fake.context as never)
    })
    expect(fake?.agents.size).toBe(0)
    expect(fake?.tools).toEqual([])
    expect(warnings.some((warning) => warning.includes("invalid options"))).toBe(true)
  })
})
