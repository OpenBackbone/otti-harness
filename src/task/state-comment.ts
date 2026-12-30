import { NOT_IMPLEMENTED_MESSAGE } from "../constants"
import { HarnessError } from "../errors"
import type { TaskState } from "./workflow"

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

/** Builds the versioned persisted payload from an in-memory task state. */
export function buildPersistedTaskState(_state: TaskState): PersistedTaskState {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Formats a task state as a human-readable Markdown comment with an embedded JSON block. */
export function formatStateComment(_state: TaskState): string {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Extracts and validates a harness task state from a single issue comment body. */
export function parseStateComment(_body: string): ParsedStateComment | undefined {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}

/** Finds and parses the latest harness-managed state comment in an issue comment list. */
export function findLatestStateComment(
  _comments: ReadonlyArray<{ id?: number | string; body: string }>,
): ParsedStateComment | undefined {
  throw new HarnessError(NOT_IMPLEMENTED_MESSAGE)
}
