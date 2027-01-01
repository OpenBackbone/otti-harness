import { describe, expect, test } from "bun:test"
import { SessionNoteStore, renderActiveNotes } from "../src/agents/notes"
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
