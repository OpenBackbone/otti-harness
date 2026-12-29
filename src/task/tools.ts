import {
  TOOL_DESCRIPTIONS,
  TOOL_NAMES,
  TOOL_NAMESPACE,
  TOOL_NAMESPACE_DESCRIPTION,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import type { OpenPullRequestInput, ReviewInput, StartInput, TaskService } from "./service"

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
  },
  required: ["plan"],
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
  },
  required: ["verdict"],
  additionalProperties: false,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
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

function readStartInput(input: Record<string, unknown>): StartInput {
  return {
    issue: getOptionalString(input, "issue"),
    branch: getOptionalString(input, "branch"),
    repos: getOptionalStringArray(input, "repos"),
  }
}

function readOpenPullRequestInput(input: Record<string, unknown>): OpenPullRequestInput {
  return {
    title: getRequiredString(input, "title"),
    body: getRequiredString(input, "body"),
    repo: getOptionalString(input, "repo"),
  }
}

function readReviewInput(input: Record<string, unknown>): ReviewInput {
  return {
    verdict: getRequiredString(input, "verdict"),
    findings: getOptionalString(input, "findings"),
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
    async (input) => service.plan({ plan: getRequiredString(input, "plan") }),
  )
  addTool(
    TOOL_NAMES.taskOpenPr,
    TOOL_DESCRIPTIONS.taskOpenPr,
    OPEN_PR_INPUT_SCHEMA,
    async (input) => service.openPullRequest(readOpenPullRequestInput(input)),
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
  addTool(TOOL_NAMES.taskFinish, TOOL_DESCRIPTIONS.taskFinish, EMPTY_INPUT_SCHEMA, async () => service.finish())
  addTool(TOOL_NAMES.taskStatus, TOOL_DESCRIPTIONS.taskStatus, EMPTY_INPUT_SCHEMA, async () => service.status())
}
