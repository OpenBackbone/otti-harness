import { LINE_SEPARATOR, TODO_ID_PREFIX, TODO_STATUSES, TODO_STATUS_DONE, TODO_STATUS_PENDING } from "../constants"
import { HarnessError } from "../errors"
import { getNextSequentialId } from "../sequential-id"
import type { KeyValueStorage, StoredTodo } from "../storage"
import { loadContextRecord, requireContextText, saveContextRecord, withContextSessionLock } from "./notes"

/** Renders one todo as a single line for tool results and status output. */
export function renderTodo(todo: StoredTodo): string {
  return `${todo.id} [${todo.status}] ${todo.text}`
}

/** Per-session todos over the plugin Context storage, sharing the record with notes. */
export class SessionTodoStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** Loads the session's todos, tolerating a missing record. */
  async list(sessionID: string): Promise<StoredTodo[]> {
    return (await loadContextRecord(this.storage, sessionID)).todos
  }

  /** Appends a pending todo and returns it as stored. */
  async add(sessionID: string, text: string): Promise<StoredTodo> {
    requireContextText(text, "todo text")
    return withContextSessionLock(sessionID, async () => {
      const record = await loadContextRecord(this.storage, sessionID)
      const todo: StoredTodo = {
        id: getNextSequentialId(record.todos.map((candidate) => candidate.id), TODO_ID_PREFIX),
        at: this.now(),
        text,
        status: TODO_STATUS_PENDING,
      }
      await saveContextRecord(this.storage, sessionID, { notes: record.notes, todos: [...record.todos, todo] })
      return todo
    })
  }

  /**
   * Sets a todo's status, failing on unknown status or ID. Once every todo is
   * done the list closes and its Context (notes and todos) is emptied.
   */
  async setStatus(sessionID: string, id: string, status: string): Promise<StoredTodo> {
    if (!(TODO_STATUSES as readonly string[]).includes(status)) {
      throw new HarnessError(`unknown todo status '${status}'`)
    }
    return withContextSessionLock(sessionID, async () => {
      const record = await loadContextRecord(this.storage, sessionID)
      const target = record.todos.find((todo) => todo.id === id)
      if (!target) throw new HarnessError(`no todo '${id}' in this session`)
      const updated: StoredTodo = { ...target, status: status as StoredTodo["status"] }
      const todos = record.todos.map((todo) => (todo.id === id ? updated : todo))
      const closed = todos.length > 0 && todos.every((todo) => todo.status === TODO_STATUS_DONE)
      await saveContextRecord(
        this.storage,
        sessionID,
        closed ? { notes: [], todos: [] } : { notes: record.notes, todos },
      )
      return updated
    })
  }
}

/** Renders a session's todos, or a placeholder when there are none. */
export function renderTodos(todos: StoredTodo[]): string {
  if (todos.length === 0) return "(no todos)"
  return todos.map(renderTodo).join(LINE_SEPARATOR)
}
