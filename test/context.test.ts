import { describe, expect, test } from "bun:test"
import {
  DELIVERY_DEPLOYED,
  DELIVERY_MERGED,
  DELIVERY_READY_FOR_REVIEW,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_STATE_LOCKED,
  GROUP_TASK_KIND_OPERATION,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  NOTE_KIND_BLOCKER,
  NOTE_KIND_NOTE,
  NOTE_KIND_OWNER_INSTRUCTION,
  NOTE_STATUS_ACTIVE,
  NOTE_STATUS_SUPERSEDED,
  STORAGE_KEY_CONTEXT,
  WAIT_CONDITION_CI,
  WAIT_STATE_COMPLETED,
  WAIT_STATE_WAITING,
} from "../src/constants"
import {
  ContextStore,
  appendContextNote,
  applyContextGroup,
  createSessionContext,
  getSessionContextStorageKey,
  parseSessionContext,
  type SessionContext,
} from "../src/agents/context"
import { addGroupTask, createTaskGroup, type GroupTask, type TaskGroup } from "../src/agents/group"
import { buildLockedGroup, buildLockedPrDeliveryGroup, createMapStorage } from "./helpers"
import {
  TEST_CHILD_SESSION_ID,
  TEST_CONTEXT_NOTE,
  TEST_CYCLE_SESSION_A,
  TEST_CYCLE_SESSION_B,
  TEST_DEFINITION_OF_DONE,
  TEST_GROUP_TASK_ID_3,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TASK_TITLE_B,
  TEST_GROUP_TITLE,
  TEST_BRANCH_NAME,
  TEST_CI_URL,
  TEST_LATER,
  TEST_NOTE_ID_1,
  TEST_NOTE_ID_2,
  TEST_NOTE_ID_3,
  TEST_NOW,
  TEST_PR_REFERENCE,
  TEST_SESSION_ID,
  TEST_SESSION_ID_A,
  TEST_STOP_REASON,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
  TEST_WAIT_ID_1,
  TEST_WAIT_ID_2,
  TEST_WORKTREE_PATH,
} from "./constants"

/** Builds a drafted one-task group for Context tests. */
function createDraftGroup(): TaskGroup {
  return createTaskGroup(
    { title: TEST_GROUP_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] },
    TEST_NOW,
  )
}

/** Builds a Context holding the drafted group and one note. */
function createContextWithGroup(): SessionContext {
  return appendContextNote(
    applyContextGroup(createSessionContext(TEST_NOW), createDraftGroup(), TEST_NOW),
    TEST_CONTEXT_NOTE,
    TEST_NOW,
  )
}

/** Builds one stored group task literal for malformed-shape tests. */
function storedGroupTask(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: TEST_TODO_ID_1,
    title: TEST_GROUP_TASK_TITLE,
    definitionOfDone: TEST_DEFINITION_OF_DONE,
    state: GROUP_TASK_STATE_PENDING,
    ...overrides,
  }
}

/** Wraps stored group fields in a minimal stored Context envelope. */
function storedContextWithGroup(group: Record<string, unknown>): Record<string, unknown> {
  return { createdAt: TEST_NOW, updatedAt: TEST_NOW, group }
}

/** Builds stored group fields with the given task list and state. */
function storedGroup(tasks: Record<string, unknown>[], state: string = GROUP_STATE_DRAFT): Record<string, unknown> {
  return { title: TEST_GROUP_TITLE, state, tasks, createdAt: TEST_NOW, updatedAt: TEST_NOW }
}

describe("session Context", () => {
  test("creates an empty Context with no group and no notes", () => {
    expect(createSessionContext(TEST_NOW)).toEqual({
      notes: [],
      waits: [],
      allocations: [],
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    })
  })

  test("appends a trimmed note without mutating the prior Context", () => {
    const initial = createSessionContext(TEST_NOW)
    const noted = appendContextNote(initial, `  ${TEST_CONTEXT_NOTE}  `, TEST_LATER)
    expect(noted.notes).toEqual([
      { at: TEST_LATER, text: TEST_CONTEXT_NOTE, id: TEST_NOTE_ID_1, kind: NOTE_KIND_NOTE, status: NOTE_STATUS_ACTIVE },
    ])
    expect(noted.updatedAt).toBe(TEST_LATER)
    expect(initial.notes).toEqual([])
    const mutableNotes = noted as unknown as { notes: unknown[] }
    mutableNotes.notes.push({ at: TEST_LATER, text: TEST_CONTEXT_NOTE })
    expect(initial.notes).toEqual([])
  })

  test("rejects an empty note", () => {
    expect(() => appendContextNote(createSessionContext(TEST_NOW), " ", TEST_LATER)).toThrow(
      "note must not be empty",
    )
  })

  test("reads legacy freeform notes and worktreePath as typed defaults with one allocation", () => {
    const parsed = parseSessionContext({
      notes: [
        { at: TEST_NOW, text: TEST_CONTEXT_NOTE },
        { at: TEST_LATER, text: TEST_CONTEXT_NOTE },
      ],
      worktreePath: TEST_WORKTREE_PATH,
      createdAt: TEST_NOW,
      updatedAt: TEST_LATER,
    })
    expect(parsed.notes.map((note) => note.id)).toEqual([TEST_NOTE_ID_1, TEST_NOTE_ID_2])
    expect(parsed.notes.map((note) => note.kind)).toEqual([NOTE_KIND_NOTE, NOTE_KIND_NOTE])
    expect(parsed.notes.map((note) => note.status)).toEqual([NOTE_STATUS_ACTIVE, NOTE_STATUS_ACTIVE])
    expect(parsed.allocations).toEqual([{ path: TEST_WORKTREE_PATH, allocatedAt: TEST_NOW }])
    expect(parsed.waits).toEqual([])
    expect(appendContextNote(parsed, TEST_CONTEXT_NOTE, TEST_LATER).notes[2]?.id).toBe(TEST_NOTE_ID_3)
  })

  test("round-trips the full state vocabulary through parse and save", () => {
    const stored = {
      notes: [
        { at: TEST_NOW, text: TEST_CONTEXT_NOTE, id: TEST_NOTE_ID_1, kind: NOTE_KIND_OWNER_INSTRUCTION, status: NOTE_STATUS_SUPERSEDED },
        {
          at: TEST_LATER,
          text: TEST_CONTEXT_NOTE,
          id: TEST_NOTE_ID_2,
          kind: NOTE_KIND_BLOCKER,
          status: NOTE_STATUS_ACTIVE,
          supersedes: TEST_NOTE_ID_1,
        },
      ],
      waits: [
        {
          id: TEST_WAIT_ID_1,
          condition: WAIT_CONDITION_CI,
          state: WAIT_STATE_COMPLETED,
          requestedAt: TEST_NOW,
          href: TEST_CI_URL,
          completedAt: TEST_LATER,
        },
        { id: TEST_WAIT_ID_2, condition: WAIT_CONDITION_CI, state: WAIT_STATE_WAITING, requestedAt: TEST_NOW },
      ],
      allocations: [{ path: TEST_WORKTREE_PATH, allocatedAt: TEST_NOW, branch: TEST_BRANCH_NAME }],
      worktreePath: TEST_WORKTREE_PATH,
      group: storedGroup(
        [
          storedGroupTask({
            kind: GROUP_TASK_KIND_PR_DELIVERY,
            prRef: TEST_PR_REFERENCE,
            prMerged: true,
            delivery: DELIVERY_MERGED,
          }),
        ],
        GROUP_STATE_LOCKED,
      ),
      createdAt: TEST_NOW,
      updatedAt: TEST_LATER,
    }
    stored.group.stopRequest = { reason: TEST_STOP_REASON, requestedAt: TEST_LATER }
    const parsed = parseSessionContext(stored)
    expect(parsed.group?.stopRequest).toEqual({ reason: TEST_STOP_REASON, requestedAt: TEST_LATER })
    expect(parsed.group?.tasks[0]?.delivery).toBe(DELIVERY_MERGED)
    expect(parsed.waits[0]).toEqual({
      id: TEST_WAIT_ID_1,
      condition: WAIT_CONDITION_CI,
      state: WAIT_STATE_COMPLETED,
      requestedAt: TEST_NOW,
      href: TEST_CI_URL,
      completedAt: TEST_LATER,
    })
    expect(parsed.allocations[0]).toEqual({
      path: TEST_WORKTREE_PATH,
      allocatedAt: TEST_NOW,
      branch: TEST_BRANCH_NAME,
    })
    expect(parseSessionContext(JSON.parse(JSON.stringify(parsed)) as unknown)).toEqual(parsed)
  })

  test("rejects malformed vocabulary in stored records", () => {
    const base = { createdAt: TEST_NOW, updatedAt: TEST_NOW }
    expect(() =>
      parseSessionContext({ ...base, notes: [{ at: TEST_NOW, text: TEST_CONTEXT_NOTE, kind: "magic" }] }),
    ).toThrow("notes[0].kind")
    expect(() =>
      parseSessionContext({ ...base, notes: [{ at: TEST_NOW, text: TEST_CONTEXT_NOTE, status: "magic" }] }),
    ).toThrow("notes[0].status")
    expect(() =>
      parseSessionContext({
        ...base,
        notes: [
          { at: TEST_NOW, text: TEST_CONTEXT_NOTE, id: TEST_NOTE_ID_1 },
          { at: TEST_NOW, text: TEST_CONTEXT_NOTE, id: TEST_NOTE_ID_1 },
        ],
      }),
    ).toThrow("duplicates an earlier note")
    expect(() =>
      parseSessionContext({
        ...base,
        waits: [{ id: TEST_WAIT_ID_1, condition: "magic", state: WAIT_STATE_WAITING, requestedAt: TEST_NOW }],
      }),
    ).toThrow("waits[0].condition")
    expect(() =>
      parseSessionContext(storedContextWithGroup(storedGroup([storedGroupTask({ delivery: "magic" })]))),
    ).toThrow("group.tasks[0].delivery")
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(
          storedGroup([storedGroupTask({ delivery: DELIVERY_READY_FOR_REVIEW })], GROUP_STATE_LOCKED),
        ),
      ),
    ).toThrow("cannot record a delivery state")
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(
          storedGroup(
            [storedGroupTask({ kind: GROUP_TASK_KIND_PR_DELIVERY, prMerged: true, delivery: DELIVERY_DEPLOYED })],
            GROUP_STATE_LOCKED,
          ),
        ),
      ),
    ).not.toThrow()
    const draftWithStop = storedGroup([storedGroupTask()])
    draftWithStop.stopRequest = { reason: TEST_STOP_REASON, requestedAt: TEST_NOW }
    expect(() => parseSessionContext(storedContextWithGroup(draftWithStop))).toThrow(
      "stop request is only valid on a locked group",
    )
  })

  test("refuses delivery regression and stop request rewrites in successor snapshots", () => {
    const locked = buildLockedPrDeliveryGroup(TEST_PR_REFERENCE)
    const deployedTask: GroupTask = { ...locked.tasks[0]!, prMerged: true, delivery: DELIVERY_DEPLOYED }
    const deployed: TaskGroup = { ...locked, tasks: locked.tasks.map((task) => (task.id === deployedTask.id ? deployedTask : task)) }
    const context = applyContextGroup(createSessionContext(TEST_NOW), deployed, TEST_NOW)
    const regressed: TaskGroup = {
      ...deployed,
      tasks: deployed.tasks.map((task) => (task.id === deployedTask.id ? { ...task, delivery: DELIVERY_MERGED } : task)),
    }
    expect(() => applyContextGroup(context, regressed, TEST_LATER)).toThrow("delivery cannot regress")
    const stopped: TaskGroup = { ...locked, stopRequest: { reason: TEST_STOP_REASON, requestedAt: TEST_NOW } }
    const stoppedContext = applyContextGroup(createSessionContext(TEST_NOW), stopped, TEST_NOW)
    expect(() =>
      applyContextGroup(stoppedContext, { ...stopped, stopRequest: { reason: TEST_CONTEXT_NOTE, requestedAt: TEST_NOW } }, TEST_LATER),
    ).toThrow("recorded stop request cannot change")
  })

  test("appending a note does not alias the prior group snapshot", () => {
    const context = applyContextGroup(createSessionContext(TEST_NOW), buildLockedGroup(), TEST_NOW)
    const noted = appendContextNote(context, TEST_CONTEXT_NOTE, TEST_LATER)
    const mutableTask = context.group!.tasks[0] as { definitionOfDone: string }
    mutableTask.definitionOfDone = "mutated definition"
    expect(noted.group?.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)
  })

  test("stores a copied group snapshot, replacing any previous group", () => {
    const group = createDraftGroup()
    const context = applyContextGroup(createSessionContext(TEST_NOW), group, TEST_NOW)
    expect(context.group?.title).toBe(TEST_GROUP_TITLE)
    expect(context.group?.state).toBe(GROUP_STATE_DRAFT)
    const mutableTask = group.tasks[0] as { definitionOfDone: string }
    mutableTask.definitionOfDone = "mutated definition"
    expect(context.group?.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)
    const replaced = applyContextGroup(context, createDraftGroup(), TEST_LATER)
    expect(replaced.group?.tasks).toHaveLength(1)
    expect(replaced.updatedAt).toBe(TEST_LATER)
  })

  test("accepts legal successor snapshots and rejects replacement of a locked group", () => {
    const locked = buildLockedGroup()
    const context = applyContextGroup(createSessionContext(TEST_NOW), locked, TEST_NOW)
    const appended = addGroupTask(
      locked,
      { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE },
      TEST_LATER,
    )
    const successor = applyContextGroup(context, appended, TEST_LATER)
    expect(successor.group?.tasks).toHaveLength(3)
    expect(successor.group?.tasks[2]?.id).toBe(TEST_GROUP_TASK_ID_3)
    expect(() => applyContextGroup(context, { ...locked, state: GROUP_STATE_DRAFT }, TEST_LATER)).toThrow(
      `locked group cannot move back to ${GROUP_STATE_DRAFT}`,
    )
    const editedDoD = {
      ...locked,
      tasks: locked.tasks.map((task, index) =>
        index === 0 ? { ...task, definitionOfDone: "mutated definition" } : task,
      ),
    }
    expect(() => applyContextGroup(context, editedDoD, TEST_LATER)).toThrow(
      "definition of done cannot change once stored",
    )
    expect(() => applyContextGroup(context, { ...locked, tasks: locked.tasks.slice(1) }, TEST_LATER)).toThrow(
      "tasks cannot be removed from a stored group",
    )
    expect(() => applyContextGroup(context, { ...locked, title: TEST_GROUP_TASK_TITLE_B }, TEST_LATER)).toThrow(
      "task group title cannot change once stored",
    )
    const appendedClosed = {
      ...appended,
      tasks: appended.tasks.map((task, index): GroupTask =>
        index === 2 ? { ...task, state: GROUP_TASK_STATE_CLOSED } : task,
      ),
    }
    expect(() => applyContextGroup(context, appendedClosed, TEST_LATER)).toThrow(
      `appended group task ${TEST_GROUP_TASK_ID_3} must start ${GROUP_TASK_STATE_PENDING}`,
    )
    const draft = createDraftGroup()
    const verifyingDraft = {
      ...draft,
      tasks: draft.tasks.map((task): GroupTask => ({ ...task, state: GROUP_TASK_STATE_VERIFYING })),
    }
    expect(() => applyContextGroup(createSessionContext(TEST_NOW), verifyingDraft, TEST_NOW)).toThrow(
      `draft group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_VERIFYING}`,
    )
  })

  test("rejects any successor of a finished group", () => {
    const finished: TaskGroup = {
      title: TEST_GROUP_TITLE,
      state: GROUP_STATE_FINISHED,
      tasks: [
        {
          id: TEST_TODO_ID_1,
          title: TEST_GROUP_TASK_TITLE,
          definitionOfDone: TEST_DEFINITION_OF_DONE,
          state: GROUP_TASK_STATE_CLOSED,
          kind: GROUP_TASK_KIND_OPERATION,
          prMerged: false,
        },
      ],
      manualMerge: false,
      closedViaOwnerReplan: false,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    }
    const context = applyContextGroup(createSessionContext(TEST_NOW), finished, TEST_NOW)
    expect(() => applyContextGroup(context, buildLockedGroup(), TEST_LATER)).toThrow(
      `group task ${TEST_TODO_ID_1} cannot move from ${GROUP_TASK_STATE_CLOSED} to ${GROUP_TASK_STATE_PENDING}`,
    )
    expect(() => applyContextGroup(context, { ...finished, state: GROUP_STATE_LOCKED }, TEST_LATER)).toThrow(
      `finished group cannot move to ${GROUP_STATE_LOCKED}`,
    )
    const grownFinished: TaskGroup = {
      ...finished,
      tasks: [
        ...finished.tasks,
        {
          id: TEST_TODO_ID_2,
          title: TEST_GROUP_TASK_TITLE_B,
          definitionOfDone: TEST_DEFINITION_OF_DONE,
          state: GROUP_TASK_STATE_CLOSED,
          kind: GROUP_TASK_KIND_OPERATION,
          prMerged: false,
        },
      ],
    }
    expect(() => applyContextGroup(context, grownFinished, TEST_LATER)).toThrow(
      "tasks cannot be appended to a finished group",
    )
  })

  test("parses a stored Context round-trip, group included", () => {
    const context = createContextWithGroup()
    const parsed = parseSessionContext(JSON.parse(JSON.stringify(context)) as unknown)
    expect(parsed).toEqual(context)
    expect(parsed.group?.tasks[0]?.state).toBe(GROUP_TASK_STATE_PENDING)
  })

  test("reads legacy stored groups without delivery fields as operation tasks", () => {
    const parsed = parseSessionContext(
      storedContextWithGroup(storedGroup([storedGroupTask({ state: GROUP_TASK_STATE_PENDING })], GROUP_STATE_LOCKED)),
    )
    expect(parsed.group?.tasks[0]?.kind).toBe(GROUP_TASK_KIND_OPERATION)
    expect(parsed.group?.tasks[0]?.prMerged).toBe(false)
    expect(parsed.group?.manualMerge).toBe(false)
    expect(parsed.group?.closedViaOwnerReplan).toBe(false)
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(
          storedGroup(
            [
              storedGroupTask({
                kind: GROUP_TASK_KIND_PR_DELIVERY,
                prRef: TEST_PR_REFERENCE,
                state: GROUP_TASK_STATE_VERIFYING,
              }),
            ],
            GROUP_STATE_LOCKED,
          ),
        ),
      ),
    ).toThrow("but its PR has not merged")
  })

  test("rejects malformed stored Contexts", () => {
    expect(() => parseSessionContext("nope")).toThrow("stored session context is invalid: expected an object")
    expect(() =>
      parseSessionContext({ notes: "nope", createdAt: TEST_NOW, updatedAt: TEST_NOW }),
    ).toThrow("notes must be a list")
    expect(() =>
      parseSessionContext({ notes: [{ at: TEST_NOW }], createdAt: TEST_NOW, updatedAt: TEST_NOW }),
    ).toThrow("notes[0].text must be a non-empty string")
    expect(() => parseSessionContext(storedContextWithGroup(storedGroup([], "bogus")))).toThrow("group.state")
    expect(() =>
      parseSessionContext(storedContextWithGroup(storedGroup([storedGroupTask({ definitionOfDone: undefined })]))),
    ).toThrow("group.tasks[0].definitionOfDone must be a non-empty string")
    const storedTask = storedGroupTask()
    expect(() =>
      parseSessionContext(storedContextWithGroup(storedGroup([storedTask, storedTask]))),
    ).toThrow(`duplicate group task id ${TEST_TODO_ID_1}`)
  })

  test("rejects stored groups whose task states contradict the group state", () => {
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(storedGroup([storedGroupTask({ state: GROUP_TASK_STATE_VERIFYING })])),
      ),
    ).toThrow(`draft group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_VERIFYING}`)
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(
          storedGroup([storedGroupTask({ state: GROUP_TASK_STATE_PENDING })], GROUP_STATE_FINISHED),
        ),
      ),
    ).toThrow(`finished group task ${TEST_TODO_ID_1} is ${GROUP_TASK_STATE_PENDING}`)
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(
          storedGroup([storedGroupTask({ state: GROUP_TASK_STATE_CLOSED })], GROUP_STATE_LOCKED),
        ),
      ),
    ).toThrow(`group in state ${GROUP_STATE_LOCKED} has all tasks closed`)
    expect(() =>
      parseSessionContext(
        storedContextWithGroup(storedGroup([storedGroupTask({ definitionOfDone: "  " })])),
      ),
    ).toThrow(`group task ${TEST_TODO_ID_1} definition of done must not be blank`)
    expect(() =>
      parseSessionContext(storedContextWithGroup(storedGroup([storedGroupTask({ title: " " })]))),
    ).toThrow(`group task ${TEST_TODO_ID_1} title must not be blank`)
  })

  test("accepts a stored locked group with mixed task states", () => {
    const parsed = parseSessionContext(
      storedContextWithGroup(
        storedGroup(
          [
            storedGroupTask({ state: GROUP_TASK_STATE_CLOSED }),
            storedGroupTask({ id: TEST_TODO_ID_2, state: GROUP_TASK_STATE_VERIFYING }),
          ],
          GROUP_STATE_LOCKED,
        ),
      ),
    )
    expect(parsed.group?.state).toBe(GROUP_STATE_LOCKED)
    expect(parsed.group?.tasks).toHaveLength(2)
  })

  test("derives the per-session storage key from the Context key", () => {
    expect(getSessionContextStorageKey(TEST_SESSION_ID)).toBe(`${STORAGE_KEY_CONTEXT}:${TEST_SESSION_ID}`)
  })
})

describe("ContextStore", () => {
  test("saves a copied Context under its session key, and the default key without one", async () => {
    const { storage, data } = createMapStorage()
    const store = new ContextStore(storage)
    const context = createContextWithGroup()
    await store.save(context, TEST_SESSION_ID)
    const stored = data.get(getSessionContextStorageKey(TEST_SESSION_ID)) as SessionContext
    expect(stored).toEqual(context)
    expect(stored).not.toBe(context)
    const mutableTask = context.group!.tasks[0] as { definitionOfDone: string }
    mutableTask.definitionOfDone = "mutated definition"
    expect((await store.load(TEST_SESSION_ID))?.group?.tasks[0]?.definitionOfDone).toBe(TEST_DEFINITION_OF_DONE)
    expect(await store.load(TEST_SESSION_ID_A)).toBeUndefined()
    await store.save(createContextWithGroup())
    expect(await store.load()).toEqual(createContextWithGroup())
  })

  test("fails loudly on a malformed stored Context", async () => {
    const { storage, data } = createMapStorage()
    data.set(getSessionContextStorageKey(TEST_SESSION_ID), { notes: [] })
    const store = new ContextStore(storage)
    await expect(store.load(TEST_SESSION_ID)).rejects.toThrow("stored session context is invalid")
  })

  test("resolves a subagent session to its owning ancestor Context", async () => {
    const { storage } = createMapStorage()
    const store = new ContextStore(storage)
    const context = createContextWithGroup()
    await store.save(context, TEST_SESSION_ID_A)
    const parents: Record<string, string> = { [TEST_CHILD_SESSION_ID]: TEST_SESSION_ID_A }
    const resolved = await store.resolve(TEST_CHILD_SESSION_ID, async (id) => parents[id])
    expect(resolved?.sessionID).toBe(TEST_SESSION_ID_A)
    expect(resolved?.context).toEqual(context)
    expect(await store.resolve(TEST_CHILD_SESSION_ID)).toBeUndefined()
  })

  test("terminates on a parent cycle without finding a Context", async () => {
    const { storage } = createMapStorage()
    const store = new ContextStore(storage)
    const parents: Record<string, string> = {
      [TEST_CYCLE_SESSION_A]: TEST_CYCLE_SESSION_B,
      [TEST_CYCLE_SESSION_B]: TEST_CYCLE_SESSION_A,
    }
    expect(await store.resolve(TEST_CYCLE_SESSION_A, async (id) => parents[id])).toBeUndefined()
  })
})
