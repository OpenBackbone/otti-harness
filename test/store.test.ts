import { describe, expect, test } from "bun:test"
import {
  FORGE_GITHUB,
  STAGE_APPROVED,
  STORAGE_KEY_TASK,
  VERDICT_APPROVE,
} from "../src/constants"
import { parseTaskState, TaskStore, type KeyValueStorage } from "../src/task/store"
import type { TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_NOW,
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
        key: `${TEST_REPO_LABEL}#7`,
        number: 7,
        url: "https://github.com/acme/widget/pull/7",
        forge: FORGE_GITHUB,
        repo: TEST_REPO_LABEL,
        worktreePath: TEST_WORKTREE_PATH,
        title: "Add widget",
        headSHA: TEST_SHA_A,
        state: "open",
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
