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
  isStateCommentBody,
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

const SAMPLE_WORKTREE = {
  repo: TEST_REPO_LABEL,
  path: TEST_WORKTREE_PATH,
  sourceRepo: TEST_SOURCE_REPO,
  forge: FORGE_GITHUB,
}

const SAMPLE_TODOS: TaskState["todos"] = [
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
]

function createSampleState(): TaskState {
  const base = createTaskState({
    taskRef: TEST_TASK_REF,
    issueForge: FORGE_GITHUB,
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    worktrees: [SAMPLE_WORKTREE],
    requirePlan: false,
    relatedIssues: [{ taskRef: TEST_OTHER_TASK_REF, issueForge: FORGE_GITHUB, issueCwd: TEST_SOURCE_REPO }],
    todos: SAMPLE_TODOS,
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

  test("returns undefined for non-state comments and ignores prose quoting the marker", () => {
    const planQuotingMarker = `Auto-Plan\n\nUpsert one comment marked with ${TASK_STATE_COMMENT_MARKER} in place.`
    expect(isStateCommentBody(planQuotingMarker)).toBe(false)
    expect(parseStateComment(planQuotingMarker)).toBeUndefined()
    const older = createSampleState()
    const newer = { ...older, manualMode: false, updatedAt: "2026-01-03T00:00:00.000Z" }
    const found = findLatestStateComment([
      { id: 1, body: planQuotingMarker },
      { id: 2, body: formatStateComment(older) },
      { id: 3, body: "Human comment" },
      { id: 4, body: formatStateComment(newer) },
      { id: 5, body: planQuotingMarker },
    ])
    expect(found).toEqual({
      commentId: 4,
      version: TASK_STATE_SCHEMA_VERSION,
      state: newer,
    })
    expect(findLatestStateComment([{ id: 1, body: planQuotingMarker }])).toBeUndefined()
  })

  test("round-trips notes that quote JSON payload delimiters and fences", () => {
    const trickyNote = [
      `Quoted start: ${TASK_STATE_JSON_START}`,
      "```json",
      '{"fake": true}',
      "```",
      `Quoted end: ${TASK_STATE_JSON_END}`,
      "</details>",
    ].join("\n")
    const base = createSampleState()
    const withTrickyNote: TaskState = {
      ...base,
      notes: [...(base.notes ?? []), { at: TEST_LATER, text: trickyNote }],
    }
    const rendered = formatStateComment(withTrickyNote)
    expect(isStateCommentBody(rendered)).toBe(true)
    expect(parseStateComment(rendered)).toEqual({
      version: TASK_STATE_SCHEMA_VERSION,
      state: withTrickyNote,
    })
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
