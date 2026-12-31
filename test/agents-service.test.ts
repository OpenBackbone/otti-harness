import { describe, expect, test } from "bun:test"
import {
  DEFAULT_DISCUSSION_AGENTS,
  GROUP_STATE_LOCKED,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TOOL_NAMES,
  SUBAGENT_ROLE_WORKER,
  VERDICT_APPROVE,
  fullToolName,
} from "../src/constants"
import agentsPlugin from "../src/agents/index"
import { ContextStore } from "../src/agents/context"
import { GroupService, type GroupToolContext } from "../src/agents/service"
import { createFakeContext, createMapStorage } from "./helpers"
import {
  TEST_CONTEXT_NOTE,
  TEST_DEFINITION_OF_DONE,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TITLE,
  TEST_NOW,
  TEST_REVIEWER_AGENT,
  TEST_SESSION_ID,
  TEST_SESSION_ID_B,
  TEST_TODO_ID_1,
} from "./constants"

const BUILD_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID, agent: "build" }
const PLAN_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID, agent: "plan" }
const REVIEWER_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID_B, agent: TEST_REVIEWER_AGENT }

/** Builds a group service over in-memory storage with fixed families per session. */
function buildService(families: Record<string, string> = {}) {
  const store = new ContextStore(createMapStorage().storage)
  const service = new GroupService({
    store,
    discussionAgents: DEFAULT_DISCUSSION_AGENTS,
    reviewerAgents: { [TEST_REVIEWER_AGENT]: TEST_FAMILY_B },
    getParentSessionID: async (id) => (id === TEST_SESSION_ID_B ? TEST_SESSION_ID : undefined),
    getSessionFamily: async (id) => families[id],
    now: () => TEST_NOW,
  })
  return { service, store }
}

/** Drafts the standard one-task group through the service. */
async function draftStandardGroup(service: GroupService, context: GroupToolContext = BUILD_CONTEXT): Promise<void> {
  await service.draftGroup(
    { title: TEST_GROUP_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] },
    context,
  )
}

describe("group service", () => {
  test("drafts in plan mode, denies start there, locks in build mode, and gates locked appends", async () => {
    const { service, store } = buildService()
    await draftStandardGroup(service, PLAN_CONTEXT)
    await expect(service.startGroup(PLAN_CONTEXT)).rejects.toThrow("requires build mode")
    await service.startGroup(BUILD_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.state).toBe(GROUP_STATE_LOCKED)
    await service.addTask({ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, BUILD_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks).toHaveLength(2)
  })

  test("closes a task only for an independent reviewer and saves findings with the verdict", async () => {
    const families = { [TEST_SESSION_ID]: TEST_FAMILY_A, [TEST_SESSION_ID_B]: TEST_FAMILY_B }
    const { service, store } = buildService(families)
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    await expect(
      service.reviewTask(
        { taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE },
        { sessionID: TEST_SESSION_ID_B, agent: SUBAGENT_ROLE_WORKER },
      ),
    ).rejects.toThrow("only a reviewer may adjudicate")
    families[TEST_SESSION_ID_B] = TEST_FAMILY_A
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT),
    ).rejects.toThrow("matches implementer family")
    families[TEST_SESSION_ID_B] = TEST_FAMILY_B
    await service.reviewTask(
      { taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE, findings: TEST_CONTEXT_NOTE },
      REVIEWER_CONTEXT,
    )
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
    expect(stored?.group?.tasks[0]?.implementerFamily).toBe(TEST_FAMILY_A)
    expect(stored?.notes[0]?.text).toBe(TEST_CONTEXT_NOTE)
  })

  test("fails without a group, saves notes, and reports status from the Context", async () => {
    const { service } = buildService()
    await expect(service.startGroup(BUILD_CONTEXT)).rejects.toThrow("no task group")
    await service.addNote({ note: TEST_CONTEXT_NOTE }, BUILD_CONTEXT)
    const status = await service.status(BUILD_CONTEXT)
    expect(status).toContain(TEST_CONTEXT_NOTE)
    expect(status).toContain("a group is optional")
  })
})

describe("otti-agents entrypoint", () => {
  test("registers the group tools and drafts a group through the tool surface", async () => {
    const fake = createFakeContext({ sessions: { [TEST_SESSION_ID]: { agent: "build" } } })
    await agentsPlugin.setup(fake.context as never)
    const draftTool = fake.tools.get(fullToolName(GROUP_TOOL_NAMES.groupDraft))
    const result = (await draftTool!.execute(
      { title: TEST_GROUP_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] },
      BUILD_CONTEXT,
    )) as { content: string }
    expect(result.content).toContain(TEST_GROUP_TITLE)
  })
})
