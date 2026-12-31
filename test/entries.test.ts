import { describe, expect, test } from "bun:test"
import agentsPlugin from "../src/agents/index"
import identityPlugin from "../src/identity/index"

describe("split plugin entrypoints", () => {
  test("exposes the otti-agents plugin id", () => {
    expect(agentsPlugin.id).toBe("otti-agents")
  })

  test("exposes the otti-identity plugin id", () => {
    expect(identityPlugin.id).toBe("otti-identity")
  })
})
