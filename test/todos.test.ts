import { describe, expect, test } from "bun:test"
import { SessionNoteStore, renderActiveNotes } from "../src/agents/notes"
import { SessionTodoStore, renderTodos } from "../src/agents/todos"
import { createMapStorage } from "./helpers"

describe("SessionTodoStore", () => {
  test("adds, lists, and updates todos per session", async () => {
    const { storage } = createMapStorage()
    const store = new SessionTodoStore(storage, () => "2027-01-01T00:00:00.000Z")
    const first = await store.add("s1", "write the thing")
    const second = await store.add("s1", "ship it")
    expect([first.id, second.id]).toEqual(["T1", "T2"])
    expect(first.status).toBe("pending")
    expect(await store.add("s2", "other session")).toMatchObject({ id: "T1" })

    const updated = await store.setStatus("s1", "T1", "done")
    expect(updated).toMatchObject({ id: "T1", status: "done" })
    expect(renderTodos(await store.list("s1"))).toContain("T1 [done] write the thing")
  })

  test("rejects unknown statuses and IDs", async () => {
    const { storage } = createMapStorage()
    const store = new SessionTodoStore(storage)
    await store.add("s1", "text")
    await expect(store.setStatus("s1", "T1", "bogus")).rejects.toThrow("unknown todo status")
    await expect(store.setStatus("s1", "T9", "done")).rejects.toThrow("no todo 'T9'")
  })

  test("shares the Context record with notes without clobbering either", async () => {
    const { storage } = createMapStorage()
    const notes = new SessionNoteStore(storage)
    const todos = new SessionTodoStore(storage)
    await notes.add("s1", "a finding")
    await todos.add("s1", "a task")
    await notes.add("s1", "another finding")
    await todos.setStatus("s1", "T1", "in_progress")
    expect(renderActiveNotes(await notes.listActive("s1"))).toContain("N2 [note] another finding")
    expect(renderTodos(await todos.list("s1"))).toContain("T1 [in_progress] a task")
  })

  test("renders an empty session as a placeholder", async () => {
    const { storage } = createMapStorage()
    const store = new SessionTodoStore(storage)
    expect(renderTodos(await store.list("s1"))).toBe("(no todos)")
  })

  test("closes the list and empties Context when every todo is done", async () => {
    const { storage, data } = createMapStorage()
    const notes = new SessionNoteStore(storage)
    const todos = new SessionTodoStore(storage)
    await notes.add("s1", "a finding")
    await todos.add("s1", "first")
    await todos.add("s1", "second")
    await todos.setStatus("s1", "T1", "done")
    expect(renderActiveNotes(await notes.listActive("s1"))).toContain("a finding")
    await todos.setStatus("s1", "T2", "done")
    expect(await notes.listActive("s1")).toEqual([])
    expect(await todos.list("s1")).toEqual([])
    expect(data.get("otti-harness.context:s1")).toEqual({ notes: [], todos: [] })
    expect(await todos.add("s1", "next task")).toMatchObject({ id: "T1" })
  })
})

describe("SessionTodoStore validation", () => {
  test("rejects empty text without poisoning existing data", async () => {
    const { storage } = createMapStorage()
    const store = new SessionTodoStore(storage)
    await store.add("s1", "kept")
    await expect(store.add("s1", "  ")).rejects.toThrow("todo text must be non-empty")
    expect((await store.list("s1")).map((todo) => todo.text)).toEqual(["kept"])
  })
})
