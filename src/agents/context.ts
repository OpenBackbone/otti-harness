import {
  GROUP_STATES,
  GROUP_TASK_KIND_OPERATION,
  GROUP_TASK_KINDS,
  GROUP_TASK_STATES,
  STORAGE_KEY_CONTEXT,
} from "../constants"
import { HarnessError } from "../errors"
import {
  parseStoredNotes,
  requireStoredString,
  resolveSessionRecord,
  type KeyValueStorage,
  type StoredNote,
} from "../storage"
import { isRecord } from "../validation"
import {
  assertGroupInvariants,
  assertGroupSuccessor,
  copyTaskGroup,
  type GroupReplanRequest,
  type GroupTask,
  type GroupTaskKind,
  type GroupTaskState,
  type GroupState,
  type TaskGroup,
} from "./group"

/** One durable finding kept in the session Context so it survives truncation. */
export type ContextNote = Readonly<StoredNote>

/** Prefix every stored-Context validation failure carries. */
const INVALID_PREFIX = "stored session context is invalid"

/**
 * Per-session model-visible state: the single source of truth both modes inject from.
 * Holds the task group (when one exists) plus durable notes, in one store.
 */
export interface SessionContext {
  readonly notes: readonly ContextNote[]
  readonly group?: TaskGroup
  /** Actual local worktree allocated when the group started; the editing gate is scoped to it. */
  readonly worktreePath?: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** Creates an empty session Context with no group and no notes. */
export function createSessionContext(now: string): SessionContext {
  return { notes: [], createdAt: now, updatedAt: now }
}

/** Copies a Context with fresh note and group objects so snapshots never alias each other. */
export function copySessionContext(context: SessionContext): SessionContext {
  return {
    ...context,
    notes: context.notes.map((note) => ({ ...note })),
    ...(context.group ? { group: copyTaskGroup(context.group) } : {}),
  }
}

/** Appends one durable note, leaving the prior Context untouched. */
export function appendContextNote(context: SessionContext, text: string, now: string): SessionContext {
  const trimmed = text.trim()
  if (trimmed.length === 0) throw new HarnessError("note must not be empty")
  const copied = copySessionContext(context)
  return { ...copied, notes: [...copied.notes, { at: now, text: trimmed }], updatedAt: now }
}

/** Stores a group snapshot in the Context; a stored group may only be replaced by a legal successor. */
export function applyContextGroup(context: SessionContext, group: TaskGroup, now: string): SessionContext {
  if (context.group) assertGroupSuccessor(context.group, group)
  else assertGroupInvariants(group)
  return {
    ...copySessionContext(context),
    group: copyTaskGroup(group),
    updatedAt: now,
  }
}

/** Parses stored notes; a missing list reads as no notes. */
function parseContextNotes(value: unknown): ContextNote[] {
  if (value === undefined) return []
  return parseStoredNotes(value, INVALID_PREFIX)
}

/** Parses an optional stored boolean; a missing field reads as the fallback so older snapshots still load. */
function parseStoredBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") throw new HarnessError(`${INVALID_PREFIX}: ${field}`)
  return value
}

/** Parses one stored group task, requiring its fixed definition of done. */
function parseStoredGroupTask(value: unknown, field: string): GroupTask {
  if (!isRecord(value)) throw new HarnessError(`${INVALID_PREFIX}: ${field}`)
  const state = requireStoredString(value.state, INVALID_PREFIX, `${field}.state`)
  if (!(GROUP_TASK_STATES as readonly string[]).includes(state)) {
    throw new HarnessError(`${INVALID_PREFIX}: ${field}.state`)
  }
  const implementerFamily =
    value.implementerFamily === undefined
      ? undefined
      : requireStoredString(value.implementerFamily, INVALID_PREFIX, `${field}.implementerFamily`)
  const kind =
    value.kind === undefined
      ? GROUP_TASK_KIND_OPERATION
      : requireStoredString(value.kind, INVALID_PREFIX, `${field}.kind`)
  if (!(GROUP_TASK_KINDS as readonly string[]).includes(kind)) {
    throw new HarnessError(`${INVALID_PREFIX}: ${field}.kind`)
  }
  const prRef =
    value.prRef === undefined ? undefined : requireStoredString(value.prRef, INVALID_PREFIX, `${field}.prRef`)
  return {
    id: requireStoredString(value.id, INVALID_PREFIX, `${field}.id`),
    title: requireStoredString(value.title, INVALID_PREFIX, `${field}.title`),
    definitionOfDone: requireStoredString(value.definitionOfDone, INVALID_PREFIX, `${field}.definitionOfDone`),
    state: state as GroupTaskState,
    kind: kind as GroupTaskKind,
    prMerged: parseStoredBoolean(value.prMerged, `${field}.prMerged`, false),
    ...(prRef !== undefined ? { prRef } : {}),
    ...(implementerFamily ? { implementerFamily } : {}),
  }
}

/** Parses the stored replan request inside a task group. */
function parseStoredReplanRequest(value: unknown): GroupReplanRequest {
  if (!isRecord(value)) throw new HarnessError(`${INVALID_PREFIX}: group.replanRequest`)
  return {
    reason: requireStoredString(value.reason, INVALID_PREFIX, "group.replanRequest.reason"),
    requestedAt: requireStoredString(value.requestedAt, INVALID_PREFIX, "group.replanRequest.requestedAt"),
  }
}

/** Parses the stored task-group record inside a Context. */
function parseStoredTaskGroup(value: unknown): TaskGroup {
  if (!isRecord(value)) throw new HarnessError(`${INVALID_PREFIX}: group`)
  const state = requireStoredString(value.state, INVALID_PREFIX, "group.state")
  if (!(GROUP_STATES as readonly string[]).includes(state)) {
    throw new HarnessError(`${INVALID_PREFIX}: group.state`)
  }
  if (!Array.isArray(value.tasks) || value.tasks.length === 0) {
    throw new HarnessError(`${INVALID_PREFIX}: group.tasks must be a non-empty list`)
  }
  const tasks = value.tasks.map((item, index) => parseStoredGroupTask(item, `group.tasks[${index}]`))
  const replanRequest =
    value.replanRequest === undefined
      ? undefined
      : parseStoredReplanRequest(value.replanRequest)
  const group: TaskGroup = {
    title: requireStoredString(value.title, INVALID_PREFIX, "group.title"),
    state: state as GroupState,
    tasks,
    manualMerge: parseStoredBoolean(value.manualMerge, "group.manualMerge", false),
    closedViaOwnerReplan: parseStoredBoolean(value.closedViaOwnerReplan, "group.closedViaOwnerReplan", false),
    ...(replanRequest ? { replanRequest } : {}),
    createdAt: requireStoredString(value.createdAt, INVALID_PREFIX, "group.createdAt"),
    updatedAt: requireStoredString(value.updatedAt, INVALID_PREFIX, "group.updatedAt"),
  }
  assertGroupInvariants(group)
  return group
}

/** Parses a stored session Context, failing on any malformed field. */
export function parseSessionContext(value: unknown): SessionContext {
  if (!isRecord(value)) throw new HarnessError(`${INVALID_PREFIX}: expected an object`)
  const group = value.group === undefined ? undefined : parseStoredTaskGroup(value.group)
  const worktreePath = value.worktreePath === undefined ? undefined : requireStoredString(value.worktreePath, INVALID_PREFIX, "worktreePath")
  return {
    notes: parseContextNotes(value.notes),
    ...(group ? { group } : {}),
    ...(worktreePath ? { worktreePath } : {}),
    createdAt: requireStoredString(value.createdAt, INVALID_PREFIX, "createdAt"),
    updatedAt: requireStoredString(value.updatedAt, INVALID_PREFIX, "updatedAt"),
  }
}

/** Returns the storage key holding one session's Context. */
export function getSessionContextStorageKey(sessionID: string): string {
  return `${STORAGE_KEY_CONTEXT}:${sessionID}`
}

/** One resolved Context and the session key that owns it. */
export interface ResolvedContext {
  sessionID?: string
  context: SessionContext
}

/** Persists per-session Context records, resolving subagent sessions to their owning ancestor. */
export class ContextStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly key = STORAGE_KEY_CONTEXT,
  ) {}

  private getKey(sessionID?: string): string {
    return sessionID !== undefined ? getSessionContextStorageKey(sessionID) : this.key
  }

  async load(sessionID?: string): Promise<SessionContext | undefined> {
    const value = await this.storage.get(this.getKey(sessionID))
    if (value === undefined || value === null) return undefined
    return parseSessionContext(value)
  }

  async save(context: SessionContext, sessionID?: string): Promise<void> {
    await this.storage.set(this.getKey(sessionID), copySessionContext(context))
  }

  /** Finds the Context owned by `sessionID` or its nearest ancestor session. */
  async resolve(
    sessionID: string,
    getParentSessionID?: (id: string) => Promise<string | undefined>,
  ): Promise<ResolvedContext | undefined> {
    const resolved = await resolveSessionRecord(sessionID, (id) => this.load(id), getParentSessionID)
    return resolved ? { sessionID: resolved.sessionID, context: resolved.value } : undefined
  }
}
