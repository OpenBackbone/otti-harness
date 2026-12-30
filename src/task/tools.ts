import {
  TODO_ACTIONS,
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
import type {
  CheckpointInput,
  FinishInput,
  NoteInput,
  OpenPullRequestInput,
  PlanInput,
  ReviewInput,
  StartCreateIssueInput,
  StartInput,
  TaskService,
  TodoInput,
} from "./service"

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

const EMPTY_INPUT_SCHEMA = {
  type: "object",
  properties: {},
  additionalProperties: false,
}

const START_INPUT_SCHEMA = {
  type: "object",
  properties: {
    issue: {
      type: "string",
      description: "Task issue as owner/repo#N or an issue URL; optional for the local forge",
    },
    create: {
      type: "object",
      properties: {
        title: { type: "string", description: "Issue title when graduating a discussion into an issue" },
        body: { type: "string", description: "Issue body with proposal, goal, and initial checklist" },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional issue labels",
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

const FINISH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    report: {
      type: "string",
      description: "Optional final report and lessons comment posted before closing the issue",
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
      description: "Checkout paths relative to the workspace root for task worktrees",
    },
    todos: {
      type: "array",
      items: { type: "string" },
      description: "Deliverable checklist items registered as first-class task todos",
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
      description: "Add a new todo or update an existing todo's status",
    },
    id: { type: "string", description: "Todo ID (required when action is update)" },
    title: { type: "string", description: "Todo description (required when action is add)" },
    source: {
      type: "string",
      enum: [...TODO_SOURCES],
      description: "Origin of a newly added todo (defaults to followup)",
    },
    status: {
      type: "string",
      enum: [...TODO_STATUSES],
      description: "Target status for the todo",
    },
    evidence: {
      type: "string",
      description: "Verification output or PR reference required when marking a todo done",
    },
    blockedBy: {
      type: "string",
      description: "Human action or external dependency blocking this todo",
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
      description: "Concise research finding, decision, file pointer, or caveat to persist",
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
      description: "Optional note to persist before deterministic context truncation",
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
      description: "Todo IDs addressed by this pull request",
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
      description: "Non-trivial follow-up items recorded as new review todos",
    },
  },
  required: ["verdict"],
  additionalProperties: false,
}

function readInputObject(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) throw new HarnessError("tool input must be an object")
  return input
}

function getOptionalString(input: Record<string, unknown>, field: string): string | undefined {
  const value = input[field]
  if (value === undefined) return undefined
  if (typeof value !== "string") throw new HarnessError(`${field} must be a string`)
  return value
}

function getRequiredString(input: Record<string, unknown>, field: string): string {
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

function readStartCreateInput(value: unknown): StartCreateIssueInput | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new HarnessError("create must be an object")
  return {
    title: getRequiredString(value, "title"),
    body: getRequiredString(value, "body"),
    labels: getOptionalStringArray(value, "labels"),
  }
}

function readStartInput(input: Record<string, unknown>): StartInput {
  return {
    issue: getOptionalString(input, "issue"),
    create: readStartCreateInput(input.create),
    branch: getOptionalString(input, "branch"),
    repos: getOptionalStringArray(input, "repos"),
  }
}

function readFinishInput(input: Record<string, unknown>): FinishInput {
  return {
    report: getOptionalString(input, "report"),
  }
}

function readPlanInput(input: Record<string, unknown>): PlanInput {
  return {
    plan: getRequiredString(input, "plan"),
    repos: getOptionalStringArray(input, "repos"),
    todos: getOptionalStringArray(input, "todos"),
  }
}

function readTodoInput(input: Record<string, unknown>): TodoInput {
  return {
    action: getRequiredString(input, "action"),
    id: getOptionalString(input, "id"),
    title: getOptionalString(input, "title"),
    source: getOptionalString(input, "source"),
    status: getOptionalString(input, "status"),
    evidence: getOptionalString(input, "evidence"),
    blockedBy: getOptionalString(input, "blockedBy"),
  }
}

function readNoteInput(input: Record<string, unknown>): NoteInput {
  return {
    note: getRequiredString(input, "note"),
  }
}

function readCheckpointInput(input: Record<string, unknown>): CheckpointInput {
  return {
    note: getOptionalString(input, "note"),
  }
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

/** Called after a task tool succeeds, so the host can refresh session instructions. */
export type TaskToolCompletedHook = (context: TaskToolCallContext) => Promise<void> | void

/** Registers the deterministic task workflow tools under the `otti` namespace. */
export function registerTaskTools(
  editor: TaskToolEditor,
  service: TaskService,
  onCompleted?: TaskToolCompletedHook,
): void {
  editor.namespace({ name: TOOL_NAMESPACE, description: TOOL_NAMESPACE_DESCRIPTION })

  function addTool(
    name: string,
    description: string,
    input: Record<string, unknown>,
    handler: (rawInput: Record<string, unknown>, context: TaskToolCallContext) => Promise<string>,
  ): void {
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

  addTool(TOOL_NAMES.taskStart, TOOL_DESCRIPTIONS.taskStart, START_INPUT_SCHEMA, async (input, context) =>
    service.start(readStartInput(input), context),
  )
  addTool(
    TOOL_NAMES.taskPlan,
    TOOL_DESCRIPTIONS.taskPlan,
    PLAN_INPUT_SCHEMA,
    async (input, context) => service.plan(readPlanInput(input), context),
  )
  addTool(
    TOOL_NAMES.taskTodo,
    TOOL_DESCRIPTIONS.taskTodo,
    TODO_INPUT_SCHEMA,
    async (input, context) => service.todo(readTodoInput(input), context),
  )
  addTool(
    TOOL_NAMES.taskNote,
    TOOL_DESCRIPTIONS.taskNote,
    NOTE_INPUT_SCHEMA,
    async (input, context) => service.note(readNoteInput(input), context),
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
