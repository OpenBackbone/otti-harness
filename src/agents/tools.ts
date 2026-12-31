import { GROUP_TOOL_DESCRIPTIONS, GROUP_TOOL_NAMES, TOOL_NAMESPACE } from "../constants"
import { HarnessError } from "../errors"
import {
  EMPTY_INPUT_SCHEMA,
  createToolRegistrar,
  getOptionalString,
  getRequiredString,
  type TaskToolEditor,
} from "../tool-registrar"
import { isRecord } from "../validation"
import type { GroupService, GroupToolContext } from "./service"

export type GroupToolEditor = TaskToolEditor

/** Description of the otti-agents tool namespace shown to the model. */
export const GROUP_TOOL_NAMESPACE_DESCRIPTION = "otti-agents task-group tools over the session Context"

const GROUP_TASK_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Task title" },
    definitionOfDone: { type: "string", description: "Fixed definition of done for the task" },
  },
  required: ["title", "definitionOfDone"],
  additionalProperties: false,
}

const DRAFT_INPUT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Task-group title" },
    tasks: {
      type: "array",
      items: GROUP_TASK_SCHEMA,
      description: "Tasks with fixed definitions of done; each task starts pending",
    },
  },
  required: ["title", "tasks"],
  additionalProperties: false,
}

const ADD_TASK_INPUT_SCHEMA = GROUP_TASK_SCHEMA

const REQUEST_FINISH_INPUT_SCHEMA = {
  type: "object",
  properties: { taskId: { type: "string", description: "Pending task ID to mark verifying" } },
  required: ["taskId"],
  additionalProperties: false,
}

const REVIEW_INPUT_SCHEMA = {
  type: "object",
  properties: {
    taskId: { type: "string", description: "Verifying task ID under review" },
    verdict: { type: "string", description: "approve or changes" },
    findings: { type: "string", description: "Optional findings saved as a durable Context note" },
  },
  required: ["taskId", "verdict"],
  additionalProperties: false,
}

const NOTE_INPUT_SCHEMA = {
  type: "object",
  properties: { note: { type: "string", description: "Durable note text" } },
  required: ["note"],
  additionalProperties: false,
}

/** Reads the task list for a draft-group call. */
function readDraftTasks(input: Record<string, unknown>): Array<{ title: string; definitionOfDone: string }> {
  const tasks = input.tasks
  if (!Array.isArray(tasks)) throw new HarnessError("tool input tasks must be a list")
  return tasks.map((item, index) => {
    if (!isRecord(item)) throw new HarnessError(`tool input tasks[${index}] must be an object`)
    return {
      title: getRequiredString(item, "title"),
      definitionOfDone: getRequiredString(item, "definitionOfDone"),
    }
  })
}

/** Called after a group tool succeeds, so the host can refresh session instructions. */
export type GroupToolCompletedHook = (context: GroupToolContext) => Promise<void> | void

/** Registers the otti-agents task-group tools under the shared `otti` namespace. */
export function registerGroupTools(
  editor: GroupToolEditor,
  service: GroupService,
  onCompleted?: GroupToolCompletedHook,
): void {
  editor.namespace({ name: TOOL_NAMESPACE, description: GROUP_TOOL_NAMESPACE_DESCRIPTION })

  const addTool = createToolRegistrar(editor, onCompleted)

  addTool(GROUP_TOOL_NAMES.groupDraft, GROUP_TOOL_DESCRIPTIONS.groupDraft, DRAFT_INPUT_SCHEMA, async (input, context) =>
    service.draftGroup(
      { title: getRequiredString(input, "title"), tasks: readDraftTasks(input) },
      context,
    ),
  )
  addTool(GROUP_TOOL_NAMES.groupStart, GROUP_TOOL_DESCRIPTIONS.groupStart, EMPTY_INPUT_SCHEMA, async (_input, context) =>
    service.startGroup(context),
  )
  addTool(GROUP_TOOL_NAMES.groupAddTask, GROUP_TOOL_DESCRIPTIONS.groupAddTask, ADD_TASK_INPUT_SCHEMA, async (input, context) =>
    service.addTask(
      {
        title: getRequiredString(input, "title"),
        definitionOfDone: getRequiredString(input, "definitionOfDone"),
      },
      context,
    ),
  )
  addTool(
    GROUP_TOOL_NAMES.groupRequestFinish,
    GROUP_TOOL_DESCRIPTIONS.groupRequestFinish,
    REQUEST_FINISH_INPUT_SCHEMA,
    async (input, context) => service.requestFinish({ taskID: getRequiredString(input, "taskId") }, context),
  )
  addTool(
    GROUP_TOOL_NAMES.groupReview,
    GROUP_TOOL_DESCRIPTIONS.groupReview,
    REVIEW_INPUT_SCHEMA,
    async (input, context) =>
      service.reviewTask(
        {
          taskID: getRequiredString(input, "taskId"),
          verdict: getRequiredString(input, "verdict"),
          findings: getOptionalString(input, "findings"),
        },
        context,
      ),
  )
  addTool(GROUP_TOOL_NAMES.groupNote, GROUP_TOOL_DESCRIPTIONS.groupNote, NOTE_INPUT_SCHEMA, async (input, context) =>
    service.addNote({ note: getRequiredString(input, "note") }, context),
  )
  addTool(GROUP_TOOL_NAMES.groupStatus, GROUP_TOOL_DESCRIPTIONS.groupStatus, EMPTY_INPUT_SCHEMA, async (_input, context) =>
    service.status(context),
  )
}
