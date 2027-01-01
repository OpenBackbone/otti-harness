import { describe, expect, test } from "bun:test"
import { SessionNoteStore, renderActiveNotes } from "../src/agents/notes"
import { SessionTodoStore } from "../src/agents/todos"
import { createMapStorage } from "./helpers"

describe("SessionNoteStore", () => {
  test("adds, lists active, and supersedes notes per session", async () => {
    const { storage } = createMapStorage()
    const store = new SessionNoteStore(storage, () => "2027-01-01T00:00:00.000Z")
    const first = await store.add("s1", "first finding")
    const second = await store.add("s1", "a decision", "decision")
    expect([first.id, second.id]).toEqual(["N1", "N2"])
    expect(await store.add("s2", "other session")).toMatchObject({ id: "N1" })

    const replacement = await store.supersede("s1", "N1", "corrected finding")
    expect(replacement).toMatchObject({ id: "N3", kind: "note", supersedes: "N1" })

    const active = await store.listActive("s1")
    expect(active.map((note) => note.id)).toEqual(["N2", "N3"])
    expect(renderActiveNotes(active)).toContain("N3 [note] corrected finding (supersedes N1)")
    expect((await store.list("s1")).find((note) => note.id === "N1")?.status).toBe("superseded")
  })

  test("rejects unknown kinds and superseding missing or inactive notes", async () => {
    const { storage } = createMapStorage()
    const store = new SessionNoteStore(storage)
    await expect(store.add("s1", "text", "bogus")).rejects.toThrow("unknown note kind")
    await expect(store.supersede("s1", "N9", "text")).rejects.toThrow("no active note 'N9'")
    await store.add("s1", "text")
    await store.supersede("s1", "N1", "replacement")
    await expect(store.supersede("s1", "N1", "again")).rejects.toThrow("no active note 'N1'")
  })

  test("renders an empty session as a placeholder", async () => {
    const { storage } = createMapStorage()
    const store = new SessionNoteStore(storage)
    expect(renderActiveNotes(await store.listActive("s1"))).toBe("(no notes)")
  })
})

describe("SessionNoteStore validation and concurrency", () => {
  test("rejects empty text without poisoning existing data", async () => {
    const { storage } = createMapStorage()
    const store = new SessionNoteStore(storage)
    await store.add("s1", "kept")
    await expect(store.add("s1", "")).rejects.toThrow("note text must be non-empty")
    await expect(store.add("s1", "   ")).rejects.toThrow("note text must be non-empty")
    await expect(store.supersede("s1", "N1", "")).rejects.toThrow("note text must be non-empty")
    expect((await store.listActive("s1")).map((note) => note.text)).toEqual(["kept"])
  })

  test("concurrent adds allocate unique IDs and lose nothing", async () => {
    const { storage } = createMapStorage()
    const notes = new SessionNoteStore(storage)
    const todos = new SessionTodoStore(storage)
    const [a, b, t1, t2] = await Promise.all([
      notes.add("s1", "note a"),
      notes.add("s1", "note b"),
      todos.add("s1", "todo a"),
      todos.add("s1", "todo b"),
    ])
    expect(new Set([a.id, b.id]).size).toBe(2)
    expect(new Set([t1.id, t2.id]).size).toBe(2)
    expect((await notes.listActive("s1")).map((note) => note.text).sort()).toEqual(["note a", "note b"])
    expect((await todos.list("s1")).map((todo) => todo.text).sort()).toEqual(["todo a", "todo b"])
  })

  test("competing supersedes of one note produce exactly one replacement", async () => {
    const { storage } = createMapStorage()
    const store = new SessionNoteStore(storage)
    await store.add("s1", "original")
    const results = await Promise.allSettled([store.supersede("s1", "N1", "first"), store.supersede("s1", "N1", "second")])
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1)
    expect(await store.listActive("s1")).toHaveLength(1)
  })

  test("malformed explicit-null lists are rejected through both stores", async () => {
    const { storage } = createMapStorage()
    await storage.set("otti-harness.context:s1", { notes: null, todos: [] })
    await expect(new SessionNoteStore(storage).list("s1")).rejects.toThrow("notes must be a list")
    await expect(new SessionTodoStore(storage).list("s1")).rejects.toThrow("notes must be a list")
    await storage.set("otti-harness.context:s1", { notes: [], todos: null })
    await expect(new SessionNoteStore(storage).list("s1")).rejects.toThrow("todos must be a list")
    await expect(new SessionTodoStore(storage).list("s1")).rejects.toThrow("todos must be a list")
  })
})
