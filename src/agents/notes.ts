import {
  LINE_SEPARATOR,
  NOTE_ID_PREFIX,
  NOTE_KIND_NOTE,
  NOTE_KINDS,
  NOTE_STATUS_ACTIVE,
  NOTE_STATUS_SUPERSEDED,
  STORAGE_KEY_CONTEXT,
} from "../constants"
import { HarnessError } from "../errors"
import { getNextSequentialId } from "../sequential-id"
import {
  parseStoredNotes,
  parseStoredTodos,
  type KeyValueStorage,
  type StoredNote,
  type StoredTodo,
} from "../storage"
import { isRecord } from "../validation"

/** Renders one note as a single line for tool results and status output. */
export function renderNote(note: StoredNote): string {
  const supersedes = note.supersedes ? ` (supersedes ${note.supersedes})` : ""
  return `${note.id} [${note.kind}] ${note.text}${supersedes}`
}

/** The notes and todos persisted together in one session Context record. */
export interface ContextRecord {
  notes: StoredNote[]
  todos: StoredTodo[]
}

/** Loads a session's Context record, tolerating a missing record. */
export async function loadContextRecord(storage: KeyValueStorage, sessionID: string): Promise<ContextRecord> {
  const record = await storage.get(`${STORAGE_KEY_CONTEXT}:${sessionID}`)
  if (record === undefined) return { notes: [], todos: [] }
  if (!isRecord(record)) throw new HarnessError(`stored Context record for session ${sessionID} is malformed`)
  const prefix = `stored Context record for session ${sessionID}`
  return {
    notes: parseStoredNotes(record.notes === undefined ? [] : record.notes, prefix),
    todos: parseStoredTodos(record.todos === undefined ? [] : record.todos, prefix),
  }
}

/** Persists a session's Context record. */
export async function saveContextRecord(storage: KeyValueStorage, sessionID: string, record: ContextRecord): Promise<void> {
  await storage.set(`${STORAGE_KEY_CONTEXT}:${sessionID}`, { notes: record.notes, todos: record.todos })
}

/** Per-session promise chains serializing Context read-modify-write operations. */
const contextSessionLocks = new Map<string, Promise<void>>()

/** Runs `operation` exclusively for one session, across note and todo stores sharing the process. */
export async function withContextSessionLock<T>(sessionID: string, operation: () => Promise<T>): Promise<T> {
  const previous = contextSessionLocks.get(sessionID) ?? Promise.resolve()
  let releaseCurrent!: () => void
  const current = new Promise<void>((resolveRelease) => {
    releaseCurrent = resolveRelease
  })
  const queued = previous.then(() => current)
  contextSessionLocks.set(sessionID, queued)
  await previous
  try {
    return await operation()
  } finally {
    releaseCurrent()
    if (contextSessionLocks.get(sessionID) === queued) contextSessionLocks.delete(sessionID)
  }
}

/** Fails unless the text is non-blank, so rejected writes never poison the stored record. */
export function requireContextText(text: string, field: string): void {
  if (text.trim().length === 0) throw new HarnessError(`${field} must be non-empty`)
}

/** Per-session durable notes over the plugin Context storage. */
export class SessionNoteStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** Loads the session's notes, tolerating a missing record. */
  async list(sessionID: string): Promise<StoredNote[]> {
    return (await loadContextRecord(this.storage, sessionID)).notes
  }

  /** Loads only the session's active notes, in append order. */
  async listActive(sessionID: string): Promise<StoredNote[]> {
    return (await this.list(sessionID)).filter((note) => note.status === NOTE_STATUS_ACTIVE)
  }

  /** Persists the session's full note list, preserving its todos. */
  private async save(sessionID: string, notes: StoredNote[]): Promise<void> {
    const record = await loadContextRecord(this.storage, sessionID)
    await saveContextRecord(this.storage, sessionID, { notes, todos: record.todos })
  }

  /** Appends a note and returns it as stored. */
  async add(sessionID: string, text: string, kind: string = NOTE_KIND_NOTE): Promise<StoredNote> {
    requireContextText(text, "note text")
    if (!(NOTE_KINDS as readonly string[]).includes(kind)) {
      throw new HarnessError(`unknown note kind '${kind}'`)
    }
    return withContextSessionLock(sessionID, async () => {
      const record = await loadContextRecord(this.storage, sessionID)
      const note: StoredNote = {
        id: getNextSequentialId(record.notes.map((candidate) => candidate.id), NOTE_ID_PREFIX),
        at: this.now(),
        text,
        kind: kind as StoredNote["kind"],
        status: NOTE_STATUS_ACTIVE,
      }
      await saveContextRecord(this.storage, sessionID, { notes: [...record.notes, note], todos: record.todos })
      return note
    })
  }

  /** Supersedes an active note with a replacement carrying the same kind. */
  async supersede(sessionID: string, id: string, text: string): Promise<StoredNote> {
    requireContextText(text, "note text")
    return withContextSessionLock(sessionID, async () => {
      const record = await loadContextRecord(this.storage, sessionID)
      const target = record.notes.find((note) => note.id === id && note.status === NOTE_STATUS_ACTIVE)
      if (!target) throw new HarnessError(`no active note '${id}' in this session`)
      const replacement: StoredNote = {
        id: getNextSequentialId(record.notes.map((candidate) => candidate.id), NOTE_ID_PREFIX),
        at: this.now(),
        text,
        kind: target.kind,
        status: NOTE_STATUS_ACTIVE,
        supersedes: target.id,
      }
      const updated = record.notes.map((note) =>
        note.id === target.id ? { ...note, status: NOTE_STATUS_SUPERSEDED as StoredNote["status"] } : note,
      )
      await saveContextRecord(this.storage, sessionID, { notes: [...updated, replacement], todos: record.todos })
      return replacement
    })
  }
}

/** Renders a session's active notes, or a placeholder when there are none. */
export function renderActiveNotes(notes: StoredNote[]): string {
  if (notes.length === 0) return "(no notes)"
  return notes.map(renderNote).join(LINE_SEPARATOR)
}
