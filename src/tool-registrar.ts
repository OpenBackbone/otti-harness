import { TOOL_NAMESPACE, fullToolName } from "./constants"
import { HarnessError } from "./errors"
import { isRecord } from "./validation"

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

/** Reads a raw tool input as a record, failing on non-object input. */
export function readInputObject(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) throw new HarnessError("tool input must be an object")
  return input
}

/** Reads an optional string field, failing when present but not a string. */
export function getOptionalString(input: Record<string, unknown>, field: string): string | undefined {
  const value = input[field]
  if (value === undefined) return undefined
  if (typeof value !== "string") throw new HarnessError(`${field} must be a string`)
  return value
}

/** Reads a required string field, failing when absent or not a string. */
export function getRequiredString(input: Record<string, unknown>, field: string): string {
  const value = getOptionalString(input, field)
  if (value === undefined) throw new HarnessError(`${field} is required`)
  return value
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
