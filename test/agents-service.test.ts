import { describe, expect, test } from "bun:test"
import {
  DEFAULT_DISCUSSION_AGENTS,
  GROUP_REPLAN_DECISION_CLOSE_GROUP,
  GROUP_REPLAN_DECISION_DENY,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  GROUP_TOOL_NAMES,
  SUBAGENT_ROLE_PR_REVIEWER,
    SUBAGENT_ROLE_WORKER,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../src/constants"
import agentsPlugin from "../src/agents/index"
import { ContextStore } from "../src/agents/context"
import { GroupService, type GroupToolContext } from "../src/agents/service"
import type { SubagentRole } from "../src/task/instructions"
import { buildPrDeliveryGroupInput, createFakeContext, createMapStorage } from "./helpers"
import {
  TEST_CHILD_SESSION_ID,
  TEST_CONTEXT_NOTE,
  TEST_DEFINITION_OF_DONE,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TITLE,
  TEST_NOW,
  TEST_PR_REFERENCE,
  TEST_PR_REVIEWER_AGENT,
  TEST_REPLAN_REASON,
  TEST_REVIEWER_AGENT,
  TEST_SESSION_ID,
  TEST_SESSION_ID_B,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
} from "./constants"

const BUILD_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID, agent: "build" }
const PLAN_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID, agent: "plan" }
const REVIEWER_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID_B, agent: TEST_REVIEWER_AGENT }
const WORKER_CONTEXT: GroupToolContext = { sessionID: TEST_SESSION_ID_B, agent: SUBAGENT_ROLE_WORKER }

/** Builds a group service over in-memory storage with a fixed clock and session families. */
function buildService(
  families: Record<string, string> = {},
  agents: Record<string, string> = {},
  sessionRoles: Record<string, SubagentRole> = {},
) {
  const { storage } = createMapStorage()
  const store = new ContextStore(storage)
  const parents: Record<string, string> = {
    [TEST_SESSION_ID_B]: TEST_SESSION_ID,
    [TEST_CHILD_SESSION_ID]: TEST_SESSION_ID_B,
  }
  const sessionAgents: Record<string, string> = {
    [TEST_SESSION_ID]: "build",
    [TEST_SESSION_ID_B]: TEST_REVIEWER_AGENT,
    [TEST_CHILD_SESSION_ID]: SUBAGENT_ROLE_WORKER,
    ...agents,
  }
  const service = new GroupService({
    store,
    discussionAgents: DEFAULT_DISCUSSION_AGENTS,
    reviewerAgents: { [TEST_REVIEWER_AGENT]: TEST_FAMILY_B },
    prReviewerAgents: { [TEST_PR_REVIEWER_AGENT]: TEST_FAMILY_B },
    getParentSessionID: async (id) => parents[id],
    getSessionAgent: async (id) => sessionAgents[id],
    getSessionFamily: async (id) => families[id],
    getSessionRole: (id) => sessionRoles[id],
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


/** Builds the standard root/reviewer family assignments used across service tests. */
function standardFamilies(): Record<string, string> {
  return { [TEST_SESSION_ID]: TEST_FAMILY_A, [TEST_SESSION_ID_B]: TEST_FAMILY_B }
}

/** Builds family assignments where a child worker shares the reviewer family. */
function workerFamilies(): Record<string, string> {
  return {
    [TEST_SESSION_ID]: TEST_FAMILY_A,
    [TEST_CHILD_SESSION_ID]: TEST_FAMILY_B,
    [TEST_SESSION_ID_B]: TEST_FAMILY_B,
  }
}

/** Builds a started standard group whose first task awaits reviewer verification. */
async function buildVerifyingService(families: Record<string, string>) {
  const { service, store } = buildService(families)
  await draftStandardGroup(service)
  await service.startGroup(BUILD_CONTEXT)
  await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
  return { service, store }
}

/** Asserts the reviewer verdict is denied for matching implementer family. */
async function expectSameFamilyDenial(service: GroupService, taskID: string): Promise<void> {
  await expect(
    service.reviewTask({ taskID, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT),
  ).rejects.toThrow("matches implementer family")
}

describe("group service", () => {
  test("drafts in plan mode, denies start there, and locks the group in build mode", async () => {
    const { service, store } = buildService()
    await draftStandardGroup(service, PLAN_CONTEXT)
    await expect(service.startGroup(PLAN_CONTEXT)).rejects.toThrow("requires build mode")
    const report = await service.startGroup(BUILD_CONTEXT)
    expect(report).toContain(TEST_GROUP_TITLE)
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.state).toBe(GROUP_STATE_LOCKED)
  })

  test("appends to a locked group only in build mode and keeps appended tasks pending", async () => {
    const { service, store } = buildService()
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await expect(
      service.addTask({ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, PLAN_CONTEXT),
    ).rejects.toThrow("requires build mode")
    await service.addTask({ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, BUILD_CONTEXT)
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.tasks).toHaveLength(2)
    expect(stored?.group?.tasks[1]?.state).toBe("pending")
  })

  test("requests finish and closes the task only for an independent reviewer", async () => {
    const { service, store } = buildService({ [TEST_SESSION_ID]: TEST_FAMILY_A, [TEST_SESSION_ID_B]: TEST_FAMILY_B })
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await expect(service.requestFinish({ taskID: TEST_TODO_ID_1 }, PLAN_CONTEXT)).rejects.toThrow("requires build mode")
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_VERIFYING)
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, WORKER_CONTEXT),
    ).rejects.toThrow("only a reviewer may adjudicate")
    const report = await service.reviewTask(
      { taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE, findings: TEST_CONTEXT_NOTE },
      REVIEWER_CONTEXT,
    )
    expect(report).toContain("Findings saved")
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
    expect(stored?.notes[0]?.text).toBe(TEST_CONTEXT_NOTE)
    expect(stored?.updatedAt).toBe(TEST_NOW)
  })

  test("denies a reviewer from the implementer's family and unknown verdicts", async () => {
    const { service } = buildService({ [TEST_SESSION_ID]: TEST_FAMILY_A, [TEST_SESSION_ID_B]: TEST_FAMILY_A })
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT),
    ).rejects.toThrow(
      `reviewer family '${TEST_FAMILY_A}' matches implementer family '${TEST_FAMILY_A}'`,
    )
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: "maybe" }, REVIEWER_CONTEXT),
    ).rejects.toThrow("unknown group task verdict: maybe")
  })

  test("denies task adjudication to a reviewer session marked for pr review", async () => {
    const { service } = buildService(standardFamilies(), {}, { [TEST_SESSION_ID_B]: SUBAGENT_ROLE_PR_REVIEWER })
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT),
    ).rejects.toThrow(`has role '${SUBAGENT_ROLE_PR_REVIEWER}'; only a reviewer may adjudicate`)
  })

  test("fails without a group, saves notes, and reports status from the Context", async () => {
    const { service } = buildService()
    await expect(service.startGroup(BUILD_CONTEXT)).rejects.toThrow("no task group")
    await service.addNote({ note: TEST_CONTEXT_NOTE }, BUILD_CONTEXT)
    const status = await service.status(BUILD_CONTEXT)
    expect(status).toContain(TEST_CONTEXT_NOTE)
    expect(status).toContain("a group is optional")
    await draftStandardGroup(service)
    expect(await service.status({ sessionID: TEST_SESSION_ID_B, agent: "build" })).toContain(TEST_GROUP_TITLE)
  })
})

describe("group service concurrency and lifecycle edge cases", () => {
  test("serializes concurrent appends so every acknowledged task persists once", async () => {
    const { service, store } = buildService()
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await Promise.all([
      service.addTask({ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, BUILD_CONTEXT),
      service.addTask({ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, BUILD_CONTEXT),
    ])
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.tasks).toHaveLength(3)
    expect(new Set(stored?.group?.tasks.map((task) => task.id)).size).toBe(3)
  })

  test("drafts a new group after finishing one, retaining Context notes", async () => {
    const { service, store } = await buildVerifyingService(standardFamilies())
    await service.addNote({ note: TEST_CONTEXT_NOTE }, BUILD_CONTEXT)
    await service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.state).toBe("finished")
    await service.draftGroup(
      { title: TEST_GROUP_TASK_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] },
      PLAN_CONTEXT,
    )
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.state).toBe(GROUP_STATE_DRAFT)
    expect(stored?.group?.title).toBe(TEST_GROUP_TASK_TITLE)
    expect(stored?.notes.map((note) => note.text)).toContain(TEST_CONTEXT_NOTE)
    expect(stored?.group?.tasks[0]?.implementerFamily).toBeUndefined()
  })

  test("judges independence against the family recorded at request time, not a later model switch", async () => {
    const families = standardFamilies()
    const { service, store } = await buildVerifyingService(families)
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.implementerFamily).toBe(TEST_FAMILY_A)
    families[TEST_SESSION_ID_B] = TEST_FAMILY_A
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT),
    ).rejects.toThrow("matches implementer family")
    families[TEST_SESSION_ID_B] = TEST_FAMILY_B
    families[TEST_SESSION_ID] = TEST_FAMILY_B
    await service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
  })

  test("keeps implementer families per task when several tasks await review", async () => {
    const families = workerFamilies()
    const { service, store } = buildService(families)
    await draftStandardGroup(service)
    await service.addTask({ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }, BUILD_CONTEXT)
    await service.startGroup(BUILD_CONTEXT)
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    await service.requestFinish(
      { taskID: TEST_TODO_ID_2 },
      { sessionID: TEST_CHILD_SESSION_ID, agent: SUBAGENT_ROLE_WORKER },
    )
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.tasks[0]?.implementerFamily).toBe(TEST_FAMILY_A)
    expect(stored?.group?.tasks[1]?.implementerFamily).toBe(TEST_FAMILY_B)
    await service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT)
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_2, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT),
    ).rejects.toThrow("matches implementer family")
  })

  test("denies same-family approval when a worker requested finish under a different-family parent", async () => {
    const families = workerFamilies()
    const { service } = buildService(families)
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await service.requestFinish(
      { taskID: TEST_TODO_ID_1 },
      { sessionID: TEST_CHILD_SESSION_ID, agent: SUBAGENT_ROLE_WORKER },
    )
    await expectSameFamilyDenial(service, TEST_TODO_ID_1)
  })

  test("rejects a finish request when the implementer family is unknown", async () => {
    const { service, store } = buildService({ [TEST_SESSION_ID_B]: TEST_FAMILY_B })
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await expect(service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)).rejects.toThrow(
      "cannot request task finish: implementer family is unknown",
    )
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_PENDING)
  })

  test("clears the family binding on changes and rebinds independently on retry", async () => {
    const families = standardFamilies()
    const { service, store } = await buildVerifyingService(families)
    await service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_CHANGES }, REVIEWER_CONTEXT)
    const returned = await store.load(TEST_SESSION_ID)
    expect(returned?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_PENDING)
    expect(returned?.group?.tasks[0]?.implementerFamily).toBeUndefined()
    families[TEST_SESSION_ID] = TEST_FAMILY_B
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.implementerFamily).toBe(TEST_FAMILY_B)
    await expectSameFamilyDenial(service, TEST_TODO_ID_1)
  })
})

describe("group service ancestry mode gate", () => {
  test("denies group start for a descendant of a discussion owner", async () => {
    const { service } = buildService({}, { [TEST_SESSION_ID]: "plan", [TEST_SESSION_ID_B]: SUBAGENT_ROLE_WORKER })
    await draftStandardGroup(service, { sessionID: TEST_SESSION_ID_B, agent: SUBAGENT_ROLE_WORKER })
    await expect(
      service.startGroup({ sessionID: TEST_CHILD_SESSION_ID, agent: SUBAGENT_ROLE_WORKER }),
    ).rejects.toThrow("requires build mode")
  })
})

describe("group service delivery kinds, replan, and manual merge", () => {
  test("closes a pr-delivery task only after its PR merged is recorded, and never via the pr reviewer", async () => {
    const { service, store } = buildService(standardFamilies())
    await service.draftGroup(buildPrDeliveryGroupInput(TEST_PR_REFERENCE), BUILD_CONTEXT)
    await service.startGroup(BUILD_CONTEXT)
    await expect(service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)).rejects.toThrow("has not merged")
    await expect(
      service.recordPrMerged({ taskID: TEST_TODO_ID_1, prRef: TEST_PR_REFERENCE }, PLAN_CONTEXT),
    ).rejects.toThrow("requires build mode")
    const mergedReport = await service.recordPrMerged({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    expect(mergedReport).toContain("may now request finish")
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    const prReviewerContext = { sessionID: TEST_CHILD_SESSION_ID, agent: TEST_PR_REVIEWER_AGENT }
    await expect(
      service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, prReviewerContext),
    ).rejects.toThrow(`has role '${SUBAGENT_ROLE_PR_REVIEWER}'; only a reviewer may adjudicate`)
    await service.reviewTask({ taskID: TEST_TODO_ID_1, verdict: VERDICT_APPROVE }, REVIEWER_CONTEXT)
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_CLOSED)
    expect(stored?.group?.tasks[0]?.prMerged).toBe(true)
    expect(stored?.group?.state).toBe(GROUP_STATE_FINISHED)
  })

  test("blocks progress during an owner replan, resumes on deny, and closes abandoned on permit", async () => {
    const { service, store } = buildService(standardFamilies())
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    const report = await service.requestReplan({ reason: TEST_REPLAN_REASON }, BUILD_CONTEXT)
    expect(report).toContain("Report this to the owner")
    await expect(service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)).rejects.toThrow(
      "awaits the owner's replan decision",
    )
    await expect(service.decideReplan({ decision: "maybe" }, BUILD_CONTEXT)).rejects.toThrow("unknown replan decision: maybe")
    const denied = await service.decideReplan({ decision: GROUP_REPLAN_DECISION_DENY }, BUILD_CONTEXT)
    expect(denied).toContain("continues locked")
    await service.requestFinish({ taskID: TEST_TODO_ID_1 }, BUILD_CONTEXT)
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_VERIFYING)
    await service.requestReplan({ reason: TEST_REPLAN_REASON }, BUILD_CONTEXT)
    const closed = await service.decideReplan({ decision: GROUP_REPLAN_DECISION_CLOSE_GROUP }, BUILD_CONTEXT)
    expect(closed).toContain("open tasks are abandoned")
    const stored = await store.load(TEST_SESSION_ID)
    expect(stored?.group?.state).toBe(GROUP_STATE_FINISHED)
    expect(stored?.group?.closedViaOwnerReplan).toBe(true)
    expect(stored?.group?.manualMerge).toBe(false)
  })

  test("records the owner manual merge relay in build mode only", async () => {
    const { service, store } = buildService()
    await draftStandardGroup(service)
    await service.startGroup(BUILD_CONTEXT)
    await expect(service.setManualMerge({ enabled: true }, PLAN_CONTEXT)).rejects.toThrow("requires build mode")
    const report = await service.setManualMerge({ enabled: true }, BUILD_CONTEXT)
    expect(report).toContain("the human merges pull requests; do not merge them yourself")
    expect((await store.load(TEST_SESSION_ID))?.group?.manualMerge).toBe(true)
    const off = await service.setManualMerge({ enabled: false }, BUILD_CONTEXT)
    expect(off).toContain("Manual merge off")
    expect((await store.load(TEST_SESSION_ID))?.group?.manualMerge).toBe(false)
  })
})

describe("otti-agents entrypoint", () => {
  test("registers the group tools and drafts a group through the tool surface", async () => {
    const fake = createFakeContext({ sessions: { [TEST_SESSION_ID]: { agent: "build" } } })
    await agentsPlugin.setup(fake.context as never)
    const draftTool = fake.tools.get(fullToolName(GROUP_TOOL_NAMES.groupDraft))
    expect(draftTool).toBeDefined()
    expect(fake.tools.has(fullToolName(GROUP_TOOL_NAMES.groupReview))).toBe(true)
    expect(fake.tools.has(fullToolName(GROUP_TOOL_NAMES.groupRecordPrMerged))).toBe(true)
    expect(fake.tools.has(fullToolName(GROUP_TOOL_NAMES.groupRequestReplan))).toBe(true)
    expect(fake.tools.has(fullToolName(GROUP_TOOL_NAMES.groupDecideReplan))).toBe(true)
    expect(fake.tools.has(fullToolName(GROUP_TOOL_NAMES.groupSetManualMerge))).toBe(true)
    const result = (await draftTool!.execute(
      {
        title: TEST_GROUP_TITLE,
        tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }],
      },
      BUILD_CONTEXT,
    )) as { content: string }
    expect(result.content).toContain(TEST_GROUP_TITLE)
    const stored = [...fake.storage.values()].find((value) => typeof value === "object" && value !== null && "group" in value) as
      | { group?: { title: string } }
      | undefined
    expect(stored?.group?.title).toBe(TEST_GROUP_TITLE)
  })
})
