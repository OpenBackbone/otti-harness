import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import identityPlugin from "../src/identity/index"
import reviewerPlugin from "../src/reviewer/index"

describe("plugin entrypoints", () => {
  test("exposes the otti-identity and otti-reviewer plugin ids", () => {
    expect(identityPlugin.id).toBe("otti-identity")
    expect(reviewerPlugin.id).toBe("otti-reviewer")
  })

  test("package exports only the identity and reviewer entrypoints", () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as { exports: Record<string, string> }
    expect(Object.keys(pkg.exports)).toEqual(["./identity", "./reviewer"])
    expect(pkg.exports["./identity"]).toBe("./src/identity/index.ts")
    expect(pkg.exports["./reviewer"]).toBe("./src/reviewer/index.ts")
  })
})
