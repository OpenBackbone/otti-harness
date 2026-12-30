import {
  TASK_STATE_COMMENT_MARKER,
  TASK_STATE_DETAILS_CLOSE,
  TASK_STATE_DETAILS_OPEN,
  TASK_STATE_DETAILS_SUMMARY,
  TASK_STATE_HEADING,
  TASK_STATE_JSON_END,
  TASK_STATE_JSON_FENCE_CLOSE,
  TASK_STATE_JSON_FENCE_OPEN,
  TASK_STATE_JSON_START,
  TASK_STATE_NOTES_HEADING,
  TASK_STATE_PRS_HEADING,
  TASK_STATE_SCHEMA_VERSION,
  TASK_STATE_STUB_BADGE,
  TASK_STATE_TODOS_HEADING,
  TODO_KIND_STUB,
  TODO_STATUS_DONE,
} from "../constants"
import { HarnessError } from "../errors"
import { isRecord } from "../validation"
import { parseTaskState } from "./store"
import type { TaskState, TaskTodo } from "./workflow"

/** Versioned task state payload embedded in the harness-managed issue comment. */
export interface PersistedTaskState {
  version: number
  state: TaskState
}

/** Parsed harness state comment extracted from a forge issue comment body. */
export interface ParsedStateComment {
  commentId?: number | string
  version: number
  state: TaskState
}

/** Reports whether a comment body starts with the harness-managed state marker on its first line. */
export function isStateCommentBody(body: string, marker = TASK_STATE_COMMENT_MARKER): boolean {
  const firstLine = body.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0]?.trim()
  return firstLine === marker
}

function formatTodoLine(todo: TaskTodo): string {
  const box = todo.status === TODO_STATUS_DONE ? "x" : " "
  const kindTag = todo.kind === TODO_KIND_STUB ? TASK_STATE_STUB_BADGE : ""
  const detail = todo.evidence
    ? ` — _${todo.evidence}_`
    : todo.blockedBy
      ? ` — _Blocked: ${todo.blockedBy}_`
      : ""
  return `- [${box}] **${todo.id}**${kindTag} (\`${todo.status}\`) — ${todo.title}${detail}`
}

function formatHeaderLines(state: TaskState): string[] {
  const lines = [
    TASK_STATE_COMMENT_MARKER,
    TASK_STATE_HEADING,
    "",
    `- **Stage:** \`${state.stage}\` · **Branch:** \`${state.branch}\` · **Manual oversight:** \`${state.manualMode ? "on" : "off"}\``,
  ]
  if (state.relatedIssues && state.relatedIssues.length > 0) {
    const refs = state.relatedIssues.map((issue) => `\`${issue.taskRef}\``).join(", ")
    lines.push(`- **Related issues:** ${refs}`)
  }
  if (state.worktrees.length > 0) {
    const worktrees = state.worktrees.map((worktree) => `\`${worktree.repo}\` (${worktree.path})`).join(", ")
    lines.push(`- **Worktrees:** ${worktrees}`)
  }
  return lines
}

function formatTodosSection(state: TaskState): string[] {
  const todos = state.todos ?? []
  if (todos.length === 0) return []
  return ["", TASK_STATE_TODOS_HEADING, ...todos.map(formatTodoLine)]
}

function formatPullRequestsSection(state: TaskState): string[] {
  if (state.pullRequests.length === 0) return []
  return [
    "",
    TASK_STATE_PRS_HEADING,
    ...state.pullRequests.map((pr) => {
      const review = pr.review ? `, review: ${pr.review.verdict}` : ""
      const link = pr.url ? ` — ${pr.url}` : ""
      return `- **${pr.key}** (\`${pr.state}\`, \`${pr.headSHA.slice(0, 12)}\`${review})${link}`
    }),
  ]
}

function formatNotesSection(state: TaskState): string[] {
  const notes = state.notes ?? []
  if (notes.length === 0) return []
  return ["", TASK_STATE_NOTES_HEADING, ...notes.map((note) => `- [${note.at}] ${note.text}`)]
}

function encodeSafeJsonPayload(state: TaskState): string {
  return JSON.stringify(buildPersistedTaskState(state), null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
}

function formatPayloadDetails(state: TaskState): string[] {
  return [
    "",
    TASK_STATE_DETAILS_OPEN,
    TASK_STATE_DETAILS_SUMMARY,
    "",
    TASK_STATE_JSON_START,
    TASK_STATE_JSON_FENCE_OPEN,
    encodeSafeJsonPayload(state),
    TASK_STATE_JSON_FENCE_CLOSE,
    TASK_STATE_JSON_END,
    TASK_STATE_DETAILS_CLOSE,
  ]
}

/** Builds the versioned persisted payload from an in-memory task state. */
export function buildPersistedTaskState(state: TaskState): PersistedTaskState {
  return { version: TASK_STATE_SCHEMA_VERSION, state }
}

/** Formats a task state as a human-readable Markdown comment with an embedded JSON block. */
export function formatStateComment(state: TaskState): string {
  return [
    ...formatHeaderLines(state),
    ...formatTodosSection(state),
    ...formatPullRequestsSection(state),
    ...formatNotesSection(state),
    ...formatPayloadDetails(state),
  ].join("\n")
}

function extractJsonPayload(body: string): string {
  const lines = body.split(/\r?\n/)
  let endLine = -1
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index]?.trim() === TASK_STATE_JSON_END) {
      endLine = index
      break
    }
  }
  let startLine = -1
  for (let index = endLine - 1; index >= 0; index -= 1) {
    if (lines[index]?.trim() === TASK_STATE_JSON_START) {
      startLine = index
      break
    }
  }
  if (startLine === -1 || endLine === -1 || endLine <= startLine) {
    throw new HarnessError("task state comment is missing JSON payload markers")
  }
  const innerLines = lines.slice(startLine + 1, endLine)
  if (innerLines[0]?.trim().toLowerCase() === TASK_STATE_JSON_FENCE_OPEN) innerLines.shift()
  if (innerLines[innerLines.length - 1]?.trim() === TASK_STATE_JSON_FENCE_CLOSE) innerLines.pop()
  const unwrapped = innerLines.join("\n").trim()
  if (unwrapped.length === 0) {
    throw new HarnessError("task state comment contains an empty JSON payload")
  }
  return unwrapped
}

/** Extracts and validates a harness task state from a single issue comment body. */
export function parseStateComment(body: string): ParsedStateComment | undefined {
  if (!isStateCommentBody(body)) return undefined
  const rawJson = extractJsonPayload(body)
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new HarnessError("task state comment contains invalid JSON")
  }
  if (!isRecord(parsed)) {
    throw new HarnessError("task state comment payload must be an object")
  }
  if (parsed.version !== TASK_STATE_SCHEMA_VERSION) {
    throw new HarnessError(
      `unsupported task state schema version: ${String(parsed.version)}; expected ${TASK_STATE_SCHEMA_VERSION}`,
    )
  }
  return {
    version: parsed.version,
    state: parseTaskState(parsed.state),
  }
}

/** Finds and parses the latest harness-managed state comment in an issue comment list. */
export function findLatestStateComment(
  comments: ReadonlyArray<{ id?: number | string; body: string }>,
): ParsedStateComment | undefined {
  for (let index = comments.length - 1; index >= 0; index -= 1) {
    const comment = comments[index]
    const parsed = parseStateComment(comment.body)
    if (parsed) return { ...parsed, commentId: comment.id }
  }
  return undefined
}
