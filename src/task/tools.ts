import {
  TODO_ACTIONS,
  TODO_KINDS,
  TODO_SOURCES,
  TODO_STATUSES,
  TOOL_DESCRIPTIONS,
  TOOL_NAMES,
  TOOL_NAMESPACE,
  TOOL_NAMESPACE_DESCRIPTION,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import { isRecord } from "../validation"
import type { CreateIssueInput } from "./forge"
import type {
  CheckpointInput,
  FinishInput,
  NoteInput,
  OpenPullRequestInput,
  PlanInput,
  ReviewInput,
  StartInput,
  TaskService,
  TodoInput,
} from "./service"
import type { AddTodoInput, TodoKind, TodoSource, TodoStatus } from "./workflow"

/** The subset of the OpenCode tool editor the task tools need. */
export interface TaskToolEditor {
  namespace(namespace: { name: string; description: string }): void
  add(tool: TaskToolDefinition): void
}

/** The context fields a task tool reads from OpenCode. */
export interface TaskToolCallContext {
  sessionID: string
  agent: string
}

/** The result shape a task tool returns. */
export interface TaskToolResult {
  content: string
  metadata?: Record<string, unknown>
}

/** One tool definition registered by the plugin. */
export interface TaskToolDefinition {
  name: string
  description: string
  input: Record<string, unknown>
  options: { namespace: string }
  execute: (input: unknown, context: TaskToolCallContext) => Promise<TaskToolResult>
}

export const EMPTY_INPUT_SCHEMA = {
  type: "object",
  properties: {},
  additionalProperties: false,
}

const START_INPUT_SCHEMA = {
  type: "object",
  properties: {
    issue: {
      type: "string",
      description: "Primary task issue as owner/repo#N or an issue URL; optional for the local forge",
    },
    issues: {
      type: "array",
      items: { type: "string" },
      description: "Multiple task issues as owner/repo#N or issue URLs; the first is primary and the rest are linked",
    },
    create: {
      type: "object",
      description: "Create a new task issue on the primary repository forge instead of referencing an existing issue",
      properties: {
        title: { type: "string", description: "New issue title" },
        body: { type: "string", description: "New issue specification body" },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional labels applied to the created issue",
        },
      },
      required: ["title", "body"],
      additionalProperties: false,
    },
    branch: {
      type: "string",
      description: "Branch name shared by all touched repos; derived from the issue number and title when omitted",
    },
    repos: {
      type: "array",
      items: { type: "string" },
      description: "Checkout paths relative to the workspace root; defaults to the workspace root",
    },
  },
  additionalProperties: false,
}

const PLAN_INPUT_SCHEMA = {
  type: "object",
  properties: {
    plan: {
      type: "string",
      description: "Implementation plan; posted as an Auto-Plan comment on the task issue",
    },
    repos: {
      type: "array",
      items: { type: "string" },
      description: "Checkout paths relative to the workspace root to create worktrees for",
    },
    todos: {
      type: "array",
      description: "Initial plan todos as strings or objects; mark stub-PR todos with kind \"stub\" to enforce the stub-first merge gate",
      items: {
        anyOf: [
          { type: "string", description: "Concise todo description" },
          {
            type: "object",
            properties: {
              title: { type: "string", description: "Concise todo description" },
              kind: {
                type: "string",
                enum: [...TODO_KINDS],
                description: "Todo kind: \"stub\" (must merge before implementation PRs) or \"impl\"",
              },
              source: {
                type: "string",
                enum: [...TODO_SOURCES],
                description: "Origin of the todo item",
              },
              status: {
                type: "string",
                enum: [...TODO_STATUSES],
                description: "Initial todo status",
              },
              blockedBy: { type: "string", description: "Todo ID that must finish first" },
            },
            required: ["title"],
            additionalProperties: false,
          },
        ],
      },
    },
  },
  required: ["plan"],
  additionalProperties: false,
}

const TODO_INPUT_SCHEMA = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: [...TODO_ACTIONS],
      description: "Todo action: \"add\" to create a new todo or \"update\" to change an existing todo's status",
    },
    id: { type: "string", description: "Todo ID such as T1; required for update" },
    title: { type: "string", description: "Todo description; required for add" },
    source: {
      type: "string",
      enum: [...TODO_SOURCES],
      description: "Origin of the todo item",
    },
    kind: {
      type: "string",
      enum: [...TODO_KINDS],
      description: "Todo kind: \"stub\" or \"impl\"",
    },
    status: {
      type: "string",
      enum: [...TODO_STATUSES],
      description: "Target status; required for update",
    },
    evidence: {
      type: "string",
      description: "Concrete verification evidence; required when marking a todo done",
    },
    blockedBy: {
      type: "string",
      description: "Blocker description; required when marking a todo blocked",
    },
  },
  required: ["action"],
  additionalProperties: false,
}

const NOTE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    note: {
      type: "string",
      description: "Durable note saved to task state so key findings survive context truncation",
    },
  },
  required: ["note"],
  additionalProperties: false,
}

const CHECKPOINT_INPUT_SCHEMA = {
  type: "object",
  properties: {
    note: {
      type: "string",
      description: "Optional durable note saved before syncing state and triggering deterministic truncation",
    },
  },
  additionalProperties: false,
}

const OPEN_PR_INPUT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Pull request title" },
    body: { type: "string", description: "Pull request body; the Auto-Task marker is added automatically" },
    repo: {
      type: "string",
      description: "Task worktree repo label, checkout path, or directory name; defaults to the first worktree",
    },
    todoIds: {
      type: "array",
      items: { type: "string" },
      description: "Todo IDs addressed by this pull request; required when stub todos are pending",
    },
  },
  required: ["title", "body"],
  additionalProperties: false,
}

const REVIEW_INPUT_SCHEMA = {
  type: "object",
  properties: {
    verdict: {
      type: "string",
      enum: [VERDICT_APPROVE, VERDICT_CHANGES],
      description: "Reviewer verdict for the current pull request head",
    },
    findings: {
      type: "string",
      description: "Review findings; required for a changes verdict",
    },
    followups: {
      type: "array",
      items: { type: "string" },
      description: "Follow-up items recorded as first-class review todos",
    },
  },
  required: ["verdict"],
  additionalProperties: false,
}

const FINISH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    report: {
      type: "string",
      description: "Optional final summary report posted when closing the linked task issue(s)",
    },
  },
  additionalProperties: false,
}

/** Reads a raw tool input as a record, failing on non-object input. */
export function readInputObject(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) throw new HarnessError("tool input must be an object")
  return input
}

export function getOptionalString(input: Record<string, unknown>, field: string): string | undefined {
  const value = input[field]
  if (value === undefined) return undefined
  if (typeof value !== "string") throw new HarnessError(`${field} must be a string`)
  return value
}

export function getRequiredString(input: Record<string, unknown>, field: string): string {
  const value = getOptionalString(input, field)
  if (value === undefined) throw new HarnessError(`${field} is required`)
  return value
}

function getOptionalStringArray(input: Record<string, unknown>, field: string): string[] | undefined {
  const value = input[field]
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new HarnessError(`${field} must be a list of strings`)
  }
  return [...value]
}

function readCreateIssueInput(value: unknown): CreateIssueInput | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new HarnessError("create must be an object")
  return {
    title: getRequiredString(value, "title"),
    body: getRequiredString(value, "body"),
    labels: getOptionalStringArray(value, "labels"),
  }
}

function readPlanTodos(value: unknown): Array<string | AddTodoInput> | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new HarnessError("todos must be an array")
  return value.map((item, index) => {
    if (typeof item === "string") return item
    if (!isRecord(item)) throw new HarnessError(`todos[${index}] must be a string or object`)
    const todo: AddTodoInput = { title: getRequiredString(item, "title") }
    const kind = getOptionalString(item, "kind")
    if (kind !== undefined) todo.kind = kind as TodoKind
    const source = getOptionalString(item, "source")
    if (source !== undefined) todo.source = source as TodoSource
    const status = getOptionalString(item, "status")
    if (status !== undefined) todo.status = status as TodoStatus
    const blockedBy = getOptionalString(item, "blockedBy")
    if (blockedBy !== undefined) todo.blockedBy = blockedBy
    return todo
  })
}

function readStartInput(input: Record<string, unknown>): StartInput {
  return {
    issue: getOptionalString(input, "issue"),
    issues: getOptionalStringArray(input, "issues"),
    create: readCreateIssueInput(input.create),
    branch: getOptionalString(input, "branch"),
    repos: getOptionalStringArray(input, "repos"),
  }
}

function readPlanInput(input: Record<string, unknown>): PlanInput {
  return {
    plan: getRequiredString(input, "plan"),
    repos: getOptionalStringArray(input, "repos"),
    todos: readPlanTodos(input.todos),
  }
}

function readTodoInput(input: Record<string, unknown>): TodoInput {
  return {
    action: getRequiredString(input, "action"),
    id: getOptionalString(input, "id"),
    title: getOptionalString(input, "title"),
    source: getOptionalString(input, "source"),
    kind: getOptionalString(input, "kind"),
    status: getOptionalString(input, "status"),
    evidence: getOptionalString(input, "evidence"),
    blockedBy: getOptionalString(input, "blockedBy"),
  }
}

function readNoteInput(input: Record<string, unknown>): NoteInput {
  return { note: getRequiredString(input, "note") }
}

function readCheckpointInput(input: Record<string, unknown>): CheckpointInput {
  return { note: getOptionalString(input, "note") }
}

function readOpenPullRequestInput(input: Record<string, unknown>): OpenPullRequestInput {
  return {
    title: getRequiredString(input, "title"),
    body: getRequiredString(input, "body"),
    repo: getOptionalString(input, "repo"),
    todoIds: getOptionalStringArray(input, "todoIds"),
  }
}

function readReviewInput(input: Record<string, unknown>): ReviewInput {
  return {
    verdict: getRequiredString(input, "verdict"),
    findings: getOptionalString(input, "findings"),
    followups: getOptionalStringArray(input, "followups"),
  }
}

function readFinishInput(input: Record<string, unknown>): FinishInput {
  return { report: getOptionalString(input, "report") }
}

/** Called after a task tool succeeds, so the host can refresh session instructions. */
export type TaskToolCompletedHook = (context: TaskToolCallContext) => Promise<void> | void

/** Builds the shared add-tool closure used by every otti tool registrar. */
export function createToolRegistrar(
  editor: TaskToolEditor,
  onCompleted?: TaskToolCompletedHook,
): (
  name: string,
  description: string,
  input: Record<string, unknown>,
  handler: (rawInput: Record<string, unknown>, context: TaskToolCallContext) => Promise<string>,
) => void {
  return (name, description, input, handler) => {
    editor.add({
      name,
      description,
      input,
      options: { namespace: TOOL_NAMESPACE },
      execute: async (rawInput, context) => {
        const content = await handler(readInputObject(rawInput), context)
        await onCompleted?.(context)
        return { content, metadata: { tool: fullToolName(name) } }
      },
    })
  }
}

/** Registers the deterministic task workflow tools under the `otti` namespace. */
export function registerTaskTools(
  editor: TaskToolEditor,
  service: TaskService,
  onCompleted?: TaskToolCompletedHook,
): void {
  editor.namespace({ name: TOOL_NAMESPACE, description: TOOL_NAMESPACE_DESCRIPTION })

  const addTool = createToolRegistrar(editor, onCompleted)

  addTool(TOOL_NAMES.taskStart, TOOL_DESCRIPTIONS.taskStart, START_INPUT_SCHEMA, async (input, context) =>
    service.start(readStartInput(input), context),
  )
  addTool(TOOL_NAMES.taskPlan, TOOL_DESCRIPTIONS.taskPlan, PLAN_INPUT_SCHEMA, async (input, context) =>
    service.plan(readPlanInput(input), context),
  )
  addTool(TOOL_NAMES.taskTodo, TOOL_DESCRIPTIONS.taskTodo, TODO_INPUT_SCHEMA, async (input, context) =>
    service.todo(readTodoInput(input), context),
  )
  addTool(TOOL_NAMES.taskNote, TOOL_DESCRIPTIONS.taskNote, NOTE_INPUT_SCHEMA, async (input, context) =>
    service.note(readNoteInput(input), context),
  )
  addTool(
    TOOL_NAMES.taskCheckpoint,
    TOOL_DESCRIPTIONS.taskCheckpoint,
    CHECKPOINT_INPUT_SCHEMA,
    async (input, context) => service.checkpoint(readCheckpointInput(input), context),
  )
  addTool(
    TOOL_NAMES.taskOpenPr,
    TOOL_DESCRIPTIONS.taskOpenPr,
    OPEN_PR_INPUT_SCHEMA,
    async (input, context) => service.openPullRequest(readOpenPullRequestInput(input), context),
  )
  addTool(
    TOOL_NAMES.taskReview,
    TOOL_DESCRIPTIONS.taskReview,
    REVIEW_INPUT_SCHEMA,
    async (input, context) => service.review(readReviewInput(input), context),
  )
  addTool(TOOL_NAMES.taskMerge, TOOL_DESCRIPTIONS.taskMerge, EMPTY_INPUT_SCHEMA, async (_input, context) =>
    service.merge(context),
  )
  addTool(TOOL_NAMES.taskFinish, TOOL_DESCRIPTIONS.taskFinish, FINISH_INPUT_SCHEMA, async (input, context) =>
    service.finish(context, readFinishInput(input)),
  )
  addTool(TOOL_NAMES.taskStatus, TOOL_DESCRIPTIONS.taskStatus, EMPTY_INPUT_SCHEMA, async (_input, context) =>
    service.status(context),
  )
}
