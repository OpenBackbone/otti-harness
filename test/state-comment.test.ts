import { describe, expect, test } from "bun:test"
import {
  FORGE_GITHUB,
  TASK_STATE_COMMENT_MARKER,
  TASK_STATE_JSON_END,
  TASK_STATE_JSON_START,
  TASK_STATE_SCHEMA_VERSION,
  TODO_KIND_IMPL,
  TODO_KIND_STUB,
  TODO_SOURCE_ISSUE,
  TODO_SOURCE_PLAN,
  TODO_STATUS_BLOCKED,
  TODO_STATUS_DONE,
} from "../src/constants"
import {
  buildPersistedTaskState,
  findLatestStateComment,
  formatStateComment,
  parseStateComment,
} from "../src/task/state-comment"
import { createTaskState, type TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_LATER,
  TEST_NOW,
  TEST_OTHER_TASK_REF,
  TEST_PULL_REQUEST,
  TEST_REPO_LABEL,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_TODO_ID_1,
  TEST_TODO_ID_2,
  TEST_WORKTREE_PATH,
} from "./constants"

function createSampleState(): TaskState {
  const base = createTaskState({
    taskRef: TEST_TASK_REF,
    issueForge: FORGE_GITHUB,
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    worktrees: [
      {
        repo: TEST_REPO_LABEL,
        path: TEST_WORKTREE_PATH,
        sourceRepo: TEST_SOURCE_REPO,
        forge: FORGE_GITHUB,
      },
    ],
    requirePlan: false,
    relatedIssues: [
      {
        taskRef: TEST_OTHER_TASK_REF,
        issueForge: FORGE_GITHUB,
        issueCwd: TEST_SOURCE_REPO,
      },
    ],
    todos: [
      {
        id: TEST_TODO_ID_1,
        title: "Merge stubs",
        status: TODO_STATUS_DONE,
        source: TODO_SOURCE_PLAN,
        kind: TODO_KIND_STUB,
        prKey: TEST_PULL_REQUEST.key,
        evidence: "Merged PR #7",
      },
      {
        id: TEST_TODO_ID_2,
        title: "Deploy config",
        status: TODO_STATUS_BLOCKED,
        source: TODO_SOURCE_ISSUE,
        kind: TODO_KIND_IMPL,
        blockedBy: "Owner approval",
      },
    ],
    notes: [{ at: TEST_NOW, text: "Keep Auto-Plan unedited" }],
    manualMode: true,
    now: TEST_NOW,
  })
  return {
    ...base,
    plan: "Ship feature",
    pullRequests: [{ ...TEST_PULL_REQUEST, state: "merged", todoIds: [TEST_TODO_ID_1] }],
    updatedAt: TEST_LATER,
  }
}

describe("issue state comment codec", () => {
  test("formats and parses a full task state comment round-trip", () => {
    const state = createSampleState()
    const payload = buildPersistedTaskState(state)
    expect(payload).toEqual({ version: TASK_STATE_SCHEMA_VERSION, state })

    const comment = formatStateComment(state)
    expect(comment).toContain(TASK_STATE_COMMENT_MARKER)
    expect(comment).toContain(TEST_OTHER_TASK_REF)
    expect(comment).toContain("`[stub]`")
    expect(comment).toContain("Keep Auto-Plan unedited")
    expect(comment).toContain("Owner approval")

    const parsed = parseStateComment(comment)
    expect(parsed).toEqual({ version: TASK_STATE_SCHEMA_VERSION, state })
  })

  test("returns undefined for non-state comments and picks the latest state comment", () => {
    expect(parseStateComment("Auto-Plan\n\nJust a plan")).toBeUndefined()
    const older = createSampleState()
    const newer = { ...older, manualMode: false, updatedAt: "2026-01-03T00:00:00.000Z" }
    const found = findLatestStateComment([
      { id: 1, body: "Auto-Plan\n\nInitial plan" },
      { id: 2, body: formatStateComment(older) },
      { id: 3, body: "Human comment" },
      { id: 4, body: formatStateComment(newer) },
    ])
    expect(found).toEqual({
      commentId: 4,
      version: TASK_STATE_SCHEMA_VERSION,
      state: newer,
    })
    expect(findLatestStateComment([{ id: 1, body: "Plain comment" }])).toBeUndefined()
  })

  test("rejects corrupted markers, JSON, schema versions, and task state payloads", () => {
    expect(() => parseStateComment(`${TASK_STATE_COMMENT_MARKER}\nno payload`)).toThrow(
      /missing JSON payload markers/,
    )
    expect(() =>
      parseStateComment(`${TASK_STATE_COMMENT_MARKER}\n${TASK_STATE_JSON_START}\nnot-json\n${TASK_STATE_JSON_END}`),
    ).toThrow(/invalid JSON/)
    expect(() =>
      parseStateComment(
        `${TASK_STATE_COMMENT_MARKER}\n${TASK_STATE_JSON_START}\n{"version":999,"state":{}}\n${TASK_STATE_JSON_END}`,
      ),
    ).toThrow(/unsupported task state schema version/)
    expect(() =>
      parseStateComment(
        `${TASK_STATE_COMMENT_MARKER}\n${TASK_STATE_JSON_START}\n{"version":${TASK_STATE_SCHEMA_VERSION},"state":{"stage":"bad"}}\n${TASK_STATE_JSON_END}`,
      ),
    ).toThrow(/stored task state is invalid/)
  })
})
