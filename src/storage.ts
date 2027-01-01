import {
  NOTE_ID_PREFIX,
  NOTE_KINDS,
  NOTE_KIND_NOTE,
  NOTE_STATUSES,
  NOTE_STATUS_ACTIVE,
  TODO_ID_PREFIX,
  TODO_STATUSES,
  TODO_STATUS_PENDING,
} from "./constants"
import { HarnessError } from "./errors"
import { getNextSequentialId } from "./sequential-id"
import { isRecord } from "./validation"

/** The slice of OpenCode storage the session stores need. */
export interface KeyValueStorage {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

/** One durable note as persisted inside a stored session record. */
export interface StoredNote {
  at: string
  text: string
  /** Sequential note ID (N1, N2, ...), assigned at parse or append time. */
  id: string
  /** Note kind; legacy freeform notes read as the default kind. */
  kind: (typeof NOTE_KINDS)[number]
  /** Note lifecycle status; superseded notes stay stored but stop rendering active. */
  status: (typeof NOTE_STATUSES)[number]
  /** ID of the earlier note this note supersedes, when it replaces one. */
  supersedes?: string
}

/** Fails unless the value is a non-empty string, naming the stored field. */
export function requireStoredString(value: unknown, invalidPrefix: string, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new HarnessError(`${invalidPrefix}: ${field} must be a non-empty string`)
  }
  return value
}

/** Parses a stored note list, failing on any malformed entry; legacy notes gain sequential IDs and default kind/status. */
export function parseStoredNotes(value: unknown, invalidPrefix: string): StoredNote[] {
  if (!Array.isArray(value)) {
    throw new HarnessError(`${invalidPrefix}: notes must be a list`)
  }
  const notes: StoredNote[] = []
  for (const [index, item] of value.entries()) {
    const field = `notes[${index}]`
    if (!isRecord(item)) throw new HarnessError(`${invalidPrefix}: ${field}`)
    const kind =
      item.kind === undefined ? NOTE_KIND_NOTE : requireStoredString(item.kind, invalidPrefix, `${field}.kind`)
    if (!(NOTE_KINDS as readonly string[]).includes(kind)) {
      throw new HarnessError(`${invalidPrefix}: ${field}.kind`)
    }
    const status =
      item.status === undefined
        ? NOTE_STATUS_ACTIVE
        : requireStoredString(item.status, invalidPrefix, `${field}.status`)
    if (!(NOTE_STATUSES as readonly string[]).includes(status)) {
      throw new HarnessError(`${invalidPrefix}: ${field}.status`)
    }
    const id =
      item.id === undefined
        ? getNextSequentialId(
            notes.map((note) => note.id),
            NOTE_ID_PREFIX,
          )
        : requireStoredString(item.id, invalidPrefix, `${field}.id`)
    if (notes.some((note) => note.id === id)) {
      throw new HarnessError(`${invalidPrefix}: ${field}.id duplicates an earlier note`)
    }
    const supersedes =
      item.supersedes === undefined
        ? undefined
        : requireStoredString(item.supersedes, invalidPrefix, `${field}.supersedes`)
    notes.push({
      at: requireStoredString(item.at, invalidPrefix, `${field}.at`),
      text: requireStoredString(item.text, invalidPrefix, `${field}.text`),
      id,
      kind: kind as StoredNote["kind"],
      status: status as StoredNote["status"],
      ...(supersedes !== undefined ? { supersedes } : {}),
    })
  }
  return notes
}

/** One record resolved from a session or its nearest ancestor, with the owning session ID. */
export interface ResolvedSessionRecord<T> {
  sessionID: string
  value: T
}

/** Loads the record owned by `sessionID` or its nearest ancestor session, tolerating parent cycles. */
export async function resolveSessionRecord<T>(
  sessionID: string,
  load: (id: string) => Promise<T | undefined>,
  getParentSessionID?: (id: string) => Promise<string | undefined>,
): Promise<ResolvedSessionRecord<T> | undefined> {
  const visited = new Set<string>()
  let current: string | undefined = sessionID
  while (current !== undefined && !visited.has(current)) {
    visited.add(current)
    const value = await load(current)
    if (value !== undefined) return { sessionID: current, value }
    current = getParentSessionID ? await getParentSessionID(current) : undefined
  }
  return undefined
}

/** One durable todo as persisted inside a stored session record. */
export interface StoredTodo {
  at: string
  text: string
  /** Sequential todo ID (T1, T2, ...), assigned at parse or append time. */
  id: string
  status: (typeof TODO_STATUSES)[number]
}

/** Parses a stored todo list, failing on any malformed entry; legacy todos gain sequential IDs and pending status. */
export function parseStoredTodos(value: unknown, invalidPrefix: string): StoredTodo[] {
  if (!Array.isArray(value)) {
    throw new HarnessError(`${invalidPrefix}: todos must be a list`)
  }
  const todos: StoredTodo[] = []
  for (const [index, item] of value.entries()) {
    const field = `todos[${index}]`
    if (!isRecord(item)) throw new HarnessError(`${invalidPrefix}: ${field}`)
    const status =
      item.status === undefined
        ? TODO_STATUS_PENDING
        : requireStoredString(item.status, invalidPrefix, `${field}.status`)
    if (!(TODO_STATUSES as readonly string[]).includes(status)) {
      throw new HarnessError(`${invalidPrefix}: ${field}.status`)
    }
    const id =
      item.id === undefined
        ? getNextSequentialId(
            todos.map((todo) => todo.id),
            TODO_ID_PREFIX,
          )
        : requireStoredString(item.id, invalidPrefix, `${field}.id`)
    if (todos.some((todo) => todo.id === id)) {
      throw new HarnessError(`${invalidPrefix}: ${field}.id duplicates an earlier todo`)
    }
    todos.push({
      at: requireStoredString(item.at, invalidPrefix, `${field}.at`),
      text: requireStoredString(item.text, invalidPrefix, `${field}.text`),
      id,
      status: status as StoredTodo["status"],
    })
  }
  return todos
}
