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
  type KeyValueStorage,
  type StoredNote,
} from "../storage"
import { isRecord } from "../validation"

/** Renders one note as a single line for tool results and status output. */
export function renderNote(note: StoredNote): string {
  const supersedes = note.supersedes ? ` (supersedes ${note.supersedes})` : ""
  return `${note.id} [${note.kind}] ${note.text}${supersedes}`
}

/** Per-session durable notes over the plugin Context storage. */
export class SessionNoteStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** Storage key of the session's Context record. */
  private keyFor(sessionID: string): string {
    return `${STORAGE_KEY_CONTEXT}:${sessionID}`
  }

  /** Loads the session's notes, tolerating a missing record. */
  async list(sessionID: string): Promise<StoredNote[]> {
    const record = await this.storage.get(this.keyFor(sessionID))
    if (record === undefined) return []
    if (!isRecord(record)) throw new HarnessError(`stored Context record for session ${sessionID} is malformed`)
    return parseStoredNotes(record.notes ?? [], `stored Context record for session ${sessionID}`)
  }

  /** Loads only the session's active notes, in append order. */
  async listActive(sessionID: string): Promise<StoredNote[]> {
    return (await this.list(sessionID)).filter((note) => note.status === NOTE_STATUS_ACTIVE)
  }

  /** Persists the session's full note list. */
  private async save(sessionID: string, notes: StoredNote[]): Promise<void> {
    await this.storage.set(this.keyFor(sessionID), { notes })
  }

  /** Appends a note and returns it as stored. */
  async add(sessionID: string, text: string, kind: string = NOTE_KIND_NOTE): Promise<StoredNote> {
    if (!(NOTE_KINDS as readonly string[]).includes(kind)) {
      throw new HarnessError(`unknown note kind '${kind}'`)
    }
    const notes = await this.list(sessionID)
    const note: StoredNote = {
      id: getNextSequentialId(notes.map((candidate) => candidate.id), NOTE_ID_PREFIX),
      at: this.now(),
      text,
      kind: kind as StoredNote["kind"],
      status: NOTE_STATUS_ACTIVE,
    }
    await this.save(sessionID, [...notes, note])
    return note
  }

  /** Supersedes an active note with a replacement carrying the same kind. */
  async supersede(sessionID: string, id: string, text: string): Promise<StoredNote> {
    const notes = await this.list(sessionID)
    const target = notes.find((note) => note.id === id && note.status === NOTE_STATUS_ACTIVE)
    if (!target) throw new HarnessError(`no active note '${id}' in this session`)
    const replacement: StoredNote = {
      id: getNextSequentialId(notes.map((candidate) => candidate.id), NOTE_ID_PREFIX),
      at: this.now(),
      text,
      kind: target.kind,
      status: NOTE_STATUS_ACTIVE,
      supersedes: target.id,
    }
    const updated = notes.map((note) => (note.id === target.id ? { ...note, status: NOTE_STATUS_SUPERSEDED as StoredNote["status"] } : note))
    await this.save(sessionID, [...updated, replacement])
    return replacement
  }
}

/** Renders a session's active notes, or a placeholder when there are none. */
export function renderActiveNotes(notes: StoredNote[]): string {
  if (notes.length === 0) return "(no notes)"
  return notes.map(renderNote).join(LINE_SEPARATOR)
}
