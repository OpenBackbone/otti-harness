import { HarnessError } from "./errors"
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
}

/** Fails unless the value is a non-empty string, naming the stored field. */
export function requireStoredString(value: unknown, invalidPrefix: string, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new HarnessError(`${invalidPrefix}: ${field} must be a non-empty string`)
  }
  return value
}

/** Parses a stored note list, failing on any malformed entry. */
export function parseStoredNotes(value: unknown, invalidPrefix: string): StoredNote[] {
  if (!Array.isArray(value)) {
    throw new HarnessError(`${invalidPrefix}: notes must be a list`)
  }
  return value.map((item, index) => {
    const field = `notes[${index}]`
    if (!isRecord(item)) throw new HarnessError(`${invalidPrefix}: ${field}`)
    return {
      at: requireStoredString(item.at, invalidPrefix, `${field}.at`),
      text: requireStoredString(item.text, invalidPrefix, `${field}.text`),
    }
  })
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
