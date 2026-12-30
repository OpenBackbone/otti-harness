import {
  TASK_STATE_COMMENT_MARKER,
  TASK_STATE_HEADING,
  TASK_STATE_JSON_END,
  TASK_STATE_JSON_START,
  TASK_STATE_SCHEMA_VERSION,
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

function formatTodoLine(todo: TaskTodo): string {
  const box = todo.status === TODO_STATUS_DONE ? "x" : " "
  const kindTag = todo.kind === TODO_KIND_STUB ? " `[stub]`" : ""
  const detail = todo.evidence
    ? ` — _${todo.evidence}_`
    : todo.blockedBy
      ? ` — _Blocked: ${todo.blockedBy}_`
      : ""
  return `- [${box}] **${todo.id}**${kindTag} (\`${todo.status}\`) — ${todo.title}${detail}`
}

/** Builds the versioned persisted payload from an in-memory task state. */
export function buildPersistedTaskState(state: TaskState): PersistedTaskState {
  return { version: TASK_STATE_SCHEMA_VERSION, state }
}

/** Formats a task state as a human-readable Markdown comment with an embedded JSON block. */
export function formatStateComment(state: TaskState): string {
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
  const todos = state.todos ?? []
  if (todos.length > 0) {
    lines.push("", "#### Todos", ...todos.map(formatTodoLine))
  }
  if (state.pullRequests.length > 0) {
    lines.push(
      "",
      "#### Pull Requests",
      ...state.pullRequests.map((pr) => {
        const review = pr.review ? `, review: ${pr.review.verdict}` : ""
        const link = pr.url ? ` — ${pr.url}` : ""
        return `- **${pr.key}** (\`${pr.state}\`, \`${pr.headSHA.slice(0, 12)}\`${review})${link}`
      }),
    )
  }
  const notes = state.notes ?? []
  if (notes.length > 0) {
    lines.push("", "#### Notes", ...notes.map((note) => `- [${note.at}] ${note.text}`))
  }
  const payload = JSON.stringify(buildPersistedTaskState(state), null, 2)
  lines.push(
    "",
    "<details>",
    "<summary>State data</summary>",
    "",
    TASK_STATE_JSON_START,
    "```json",
    payload,
    "```",
    TASK_STATE_JSON_END,
    "</details>",
  )
  return lines.join("\n")
}

function extractJsonPayload(body: string): string {
  const start = body.indexOf(TASK_STATE_JSON_START)
  const end = body.lastIndexOf(TASK_STATE_JSON_END)
  if (start === -1 || end === -1 || end <= start) {
    throw new HarnessError("task state comment is missing JSON payload markers")
  }
  const inner = body.slice(start + TASK_STATE_JSON_START.length, end).trim()
  const unwrapped = inner.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim()
  if (unwrapped.length === 0) {
    throw new HarnessError("task state comment contains an empty JSON payload")
  }
  return unwrapped
}

/** Extracts and validates a harness task state from a single issue comment body. */
export function parseStateComment(body: string): ParsedStateComment | undefined {
  if (!body.includes(TASK_STATE_COMMENT_MARKER)) return undefined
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
