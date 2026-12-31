import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import agentsPlugin from "../src/agents/index"
import identityPlugin from "../src/identity/index"

describe("split plugin entrypoints", () => {
  test("exposes the otti-agents plugin id", () => {
    expect(agentsPlugin.id).toBe("otti-agents")
  })

  test("exposes the otti-identity plugin id", () => {
    expect(identityPlugin.id).toBe("otti-identity")
  })
  test("package exports only the agents and identity entrypoints", () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as { exports: Record<string, string> }
    expect(Object.keys(pkg.exports).sort()).toEqual(["./agents", "./identity"])
    expect(pkg.exports["./agents"]).toBe("./src/agents/index.ts")
    expect(pkg.exports["./identity"]).toBe("./src/identity/index.ts")
  })
})
