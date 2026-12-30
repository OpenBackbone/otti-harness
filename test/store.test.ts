import { describe, expect, test } from "bun:test"
import {
  FORGE_GITHUB,
  STAGE_APPROVED,
  STORAGE_KEY_TASK,
  VERDICT_APPROVE,
} from "../src/constants"
import {
  getSessionTaskStorageKey,
  parseTaskState,
  TaskStore,
  type KeyValueStorage,
} from "../src/task/store"
import type { TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_NOW,
  TEST_PULL_REQUEST,
  TEST_REPO_LABEL,
  TEST_SHA_A,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_WORKTREE_PATH,
} from "./constants"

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
    const data = new Map<string, unknown>()
    const storage: KeyValueStorage = {
      async get(key) {
        return data.get(key)
      },
      async set(key, value) {
        data.set(key, value)
      },
    }
    const store = new TaskStore(storage)
    const stateA = createState()
    const stateB = { ...createState(), taskRef: "acme/widget#99" }
    await store.save(stateA, "session-a")
    await store.save(stateB, "session-b")
    expect(data.has(getSessionTaskStorageKey("session-a"))).toBe(true)
    expect(data.has(getSessionTaskStorageKey("session-b"))).toBe(true)
    expect((await store.load("session-a"))?.taskRef).toBe(TEST_TASK_REF)
    expect((await store.load("session-b"))?.taskRef).toBe("acme/widget#99")

    const parents: Record<string, string | undefined> = {
      "child-of-a": "session-a",
      "grandchild-of-a": "child-of-a",
      "cycle-1": "cycle-2",
      "cycle-2": "cycle-1",
    }
    const resolveParent = async (id: string) => parents[id]
    expect(await store.resolve("grandchild-of-a", resolveParent)).toEqual({
      sessionID: "session-a",
      state: stateA,
    })
    expect(await store.resolve("cycle-1", resolveParent)).toBeUndefined()
  })

  test("round-trips issue snapshots and rejects malformed ones", () => {
    const snapshot = {
      title: "Add widget",
      body: "- [ ] first",
      author: "owner",
      hash: "abc123",
      capturedAt: TEST_NOW,
    }
    const withSnapshot = { ...createState(), issueSnapshot: snapshot }
    expect(parseTaskState(withSnapshot).issueSnapshot).toEqual(snapshot)
    expect(() => parseTaskState({ ...createState(), issueSnapshot: { title: 1 } })).toThrow(
      /stored task state is invalid/,
    )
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
})
