import { describe, expect, test } from "bun:test"
import {
  FORGE_GITHUB,
  STAGE_APPROVED,
  STAGE_STARTED,
  STORAGE_KEY_TASK,
  TODO_KIND_STUB,
  TODO_SOURCE_PLAN,
  TODO_STATUS_BLOCKED,
  TODO_STATUS_PENDING,
  VERDICT_APPROVE,
} from "../src/constants"
import {
  getSessionManualModeKey,
  getSessionTaskStorageKey,
  parseTaskState,
  TaskStore,
  type KeyValueStorage,
} from "../src/task/store"
import type { TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_CHILD_SESSION_ID,
  TEST_CYCLE_SESSION_A,
  TEST_CYCLE_SESSION_B,
  TEST_GRANDCHILD_SESSION_ID,
  TEST_NOW,
  TEST_OTHER_TASK_REF,
  TEST_PULL_REQUEST,
  TEST_REPO_LABEL,
  TEST_SESSION_ID_A,
  TEST_SESSION_ID_B,
  TEST_SHA_A,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_TODO_ID_1,
  TEST_WORKTREE_PATH,
} from "./constants"
import { computeSpecHash } from "../src/task/policy"

function createState(): TaskState {
  return {
    taskRef: TEST_TASK_REF,
    issueForge: FORGE_GITHUB,
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    stage: STAGE_APPROVED,
    worktrees: [
      {
        repo: TEST_REPO_LABEL,
        path: TEST_WORKTREE_PATH,
        sourceRepo: TEST_SOURCE_REPO,
        forge: FORGE_GITHUB,
      },
    ],
    plan: "Plan",
    pullRequests: [
      {
        ...TEST_PULL_REQUEST,
        review: {
          sha: TEST_SHA_A,
          reviewer: "reviewer",
          family: "openai",
          verdict: VERDICT_APPROVE,
          findings: "Looks good",
        },
      },
    ],
    activePullRequestKey: `${TEST_REPO_LABEL}#7`,
    implementerFamily: "deepseek",
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  }
}

function memoryStorage(initial?: unknown): KeyValueStorage & { value?: unknown } {
  const store = {
    value: initial as unknown,
    async get(_key: string) {
      return store.value
    },
    async set(_key: string, value: unknown) {
      store.value = value
    },
  }
  return store
}

function createMapStorage(): { storage: KeyValueStorage; data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    storage: {
      async get(key) {
        return data.get(key)
      },
      async set(key, value) {
        data.set(key, value)
      },
    },
  }
}

describe("task store", () => {
  test("round-trips a valid task state", async () => {
    const storage = memoryStorage()
    const store = new TaskStore(storage)
    const state = createState()
    await store.save(state)
    expect(await store.load()).toEqual(state)
    expect(await new TaskStore(memoryStorage(undefined)).load()).toBeUndefined()
  })

  test("uses the configured storage key", async () => {
    const keys: string[] = []
    const storage = {
      async get(key: string) {
        keys.push(key)
        return undefined
      },
      async set(key: string) {
        keys.push(key)
      },
    }
    const store = new TaskStore(storage)
    await store.load()
    await store.save(createState())
    expect(keys).toEqual([STORAGE_KEY_TASK, STORAGE_KEY_TASK])
  })

  test("isolates tasks per session and resolves ancestor tasks with cycle safety", async () => {
    const { storage, data } = createMapStorage()
    const store = new TaskStore(storage)
    const stateA = createState()
    const stateB = { ...createState(), taskRef: TEST_OTHER_TASK_REF }
    await store.save(stateA, TEST_SESSION_ID_A)
    await store.save(stateB, TEST_SESSION_ID_B)
    expect(data.has(getSessionTaskStorageKey(TEST_SESSION_ID_A))).toBe(true)
    expect(data.has(getSessionTaskStorageKey(TEST_SESSION_ID_B))).toBe(true)
    expect((await store.load(TEST_SESSION_ID_A))?.taskRef).toBe(TEST_TASK_REF)
    expect((await store.load(TEST_SESSION_ID_B))?.taskRef).toBe(TEST_OTHER_TASK_REF)

    const parents: Record<string, string | undefined> = {
      [TEST_CHILD_SESSION_ID]: TEST_SESSION_ID_A,
      [TEST_GRANDCHILD_SESSION_ID]: TEST_CHILD_SESSION_ID,
      [TEST_CYCLE_SESSION_A]: TEST_CYCLE_SESSION_B,
      [TEST_CYCLE_SESSION_B]: TEST_CYCLE_SESSION_A,
    }
    const resolveParent = async (id: string) => parents[id]
    expect(await store.resolve(TEST_GRANDCHILD_SESSION_ID, resolveParent)).toEqual({
      sessionID: TEST_SESSION_ID_A,
      state: stateA,
    })
    expect(await store.resolve(TEST_CYCLE_SESSION_A, resolveParent)).toBeUndefined()
  })

  test("round-trips issue snapshots and rejects malformed or tampered ones", () => {
    const title = "Add widget"
    const body = "- [ ] first"
    const snapshot = {
      title,
      body,
      author: "owner",
      hash: computeSpecHash(title, body),
      capturedAt: TEST_NOW,
    }
    const withSnapshot = { ...createState(), issueSnapshot: snapshot }
    expect(parseTaskState(withSnapshot).issueSnapshot).toEqual(snapshot)
    expect(() => parseTaskState({ ...createState(), issueSnapshot: { title: 1 } })).toThrow(
      /stored task state is invalid/,
    )
    expect(() =>
      parseTaskState({
        ...createState(),
        issueSnapshot: { ...snapshot, hash: "abc123" },
      }),
    ).toThrow(/issueSnapshot\.hash mismatch/)
  })

  test("rejects malformed stored states", () => {
    const valid = createState() as unknown as Record<string, unknown>
    const cases: unknown[] = [
      null,
      [],
      { ...valid, stage: "unknown" },
      { ...valid, taskRef: "" },
      { ...valid, worktrees: [] },
      { ...valid, worktrees: [{ repo: "a" }] },
      { ...valid, pullRequests: "none" },
      { ...valid, pullRequests: [{ ...createState().pullRequests[0], number: "7" }] },
      { ...valid, pullRequests: [{ ...createState().pullRequests[0], state: "closed" }] },
      {
        ...valid,
        pullRequests: [
          { ...createState().pullRequests[0], review: { sha: TEST_SHA_A, reviewer: "r", verdict: "maybe" } },
        ],
      },
      { ...valid, stage: "finished", activePullRequestKey: "acme/widget#7" },
    ]
    for (const invalid of cases) {
      expect(() => parseTaskState(invalid)).toThrow(/stored task state is invalid/)
    }
  })

  test("round-trips todos, notes, manualMode, and empty worktrees in started stage", async () => {
    const { storage, data } = createMapStorage()
    const store = new TaskStore(storage)
    const extended: TaskState = {
      ...createState(),
      stage: STAGE_STARTED,
      worktrees: [],
      relatedIssues: [
        {
          taskRef: TEST_OTHER_TASK_REF,
          issueForge: FORGE_GITHUB,
          issueCwd: TEST_SOURCE_REPO,
        },
      ],
      pullRequests: [{ ...TEST_PULL_REQUEST, todoIds: [TEST_TODO_ID_1] }],
      todos: [
        {
          id: TEST_TODO_ID_1,
          title: "Stub PR",
          status: TODO_STATUS_BLOCKED,
          source: TODO_SOURCE_PLAN,
          kind: TODO_KIND_STUB,
          blockedBy: "Owner merge",
        },
      ],
      notes: [{ at: TEST_NOW, text: "Decision captured" }],
      manualMode: true,
    }
    await store.save(extended, TEST_SESSION_ID_A)
    expect(await store.load(TEST_SESSION_ID_A)).toEqual(extended)

    expect(await store.loadManualMode(TEST_SESSION_ID_A)).toBe(false)
    await store.saveManualMode(TEST_SESSION_ID_A, true)
    expect(data.get(getSessionManualModeKey(TEST_SESSION_ID_A))).toBe(true)
    expect(await store.loadManualMode(TEST_SESSION_ID_A)).toBe(true)

    const invalidCases: unknown[] = [
      { ...createState(), relatedIssues: "not-a-list" },
      { ...createState(), relatedIssues: [{ taskRef: "" }] },
      { ...createState(), todos: "not-a-list" },
      { ...createState(), todos: [{ id: TEST_TODO_ID_1, title: "x", status: "bogus", source: TODO_SOURCE_PLAN }] },
      {
        ...createState(),
        todos: [{ id: TEST_TODO_ID_1, title: "x", status: TODO_STATUS_PENDING, source: "bogus" }],
      },
      {
        ...createState(),
        todos: [{ id: TEST_TODO_ID_1, title: "x", status: TODO_STATUS_PENDING, source: TODO_SOURCE_PLAN, kind: "bogus" }],
      },
      {
        ...createState(),
        todos: [
          { id: TEST_TODO_ID_1, title: "first", status: TODO_STATUS_PENDING, source: TODO_SOURCE_PLAN },
          { id: TEST_TODO_ID_1, title: "duplicate", status: TODO_STATUS_PENDING, source: TODO_SOURCE_PLAN },
        ],
      },
      { ...createState(), notes: [{ at: TEST_NOW, text: "" }] },
      { ...createState(), manualMode: "yes" },
      { ...createState(), pullRequests: [{ ...TEST_PULL_REQUEST, todoIds: [""] }] },
    ]
    for (const invalid of invalidCases) {
      expect(() => parseTaskState(invalid)).toThrow(/stored task state is invalid/)
    }
  })
})
