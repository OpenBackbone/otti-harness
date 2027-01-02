import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import identityPlugin from "../src/identity/index"

describe("plugin entrypoint", () => {
  test("exposes the otti-identity plugin id", () => {
    expect(identityPlugin.id).toBe("otti-identity")
  })

  test("package exports only the identity entrypoint", () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as { exports: Record<string, string> }
    expect(Object.keys(pkg.exports)).toEqual(["./identity"])
    expect(pkg.exports["./identity"]).toBe("./src/identity/index.ts")
  })
})
