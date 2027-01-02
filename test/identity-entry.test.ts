import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { SHELL_CREATE_BEFORE_HOOK } from "../src/constants"
import identityPlugin from "../src/identity/index"
import { createFakeContext } from "./helpers"
import { TEST_PLUGIN_OPTIONS } from "./constants"


/** Sets up otti-identity with valid plugin options and returns the fake context. */
async function setupIdentity(
  rawOptions: Record<string, unknown> = TEST_PLUGIN_OPTIONS,
): Promise<ReturnType<typeof createFakeContext>> {
  const fake = createFakeContext({ rawOptions })
  await identityPlugin.setup(fake.context as never)
  return fake
}

describe("otti-identity entrypoint", () => {
  test("registers the bundled git identity skill", async () => {
    const fake = await setupIdentity()
    const skills = fake.skills as Array<{
      id: string
      name: string
      description: string
      autoinvoke: boolean
      path: string
      content: string
    }>
    expect(skills.map((skill) => skill.id)).toEqual(["git"])
    const skill = skills[0]!
    expect(skill.name).toBe("Git")
    expect(skill.autoinvoke).toBe(true)
    expect(skill.description).toContain("Agent git identity selection")
    expect(existsSync(skill.path)).toBe(true)
    expect(skill.content).toContain("## Procedures")
    expect(existsSync(join(dirname(skill.path), "gitea.md"))).toBe(true)
    expect(existsSync(join(dirname(skill.path), "github.md"))).toBe(true)
  })

  test("registers the identity list and switch tools", async () => {
    const fake = await setupIdentity()
    expect(fake.tools.map((tool) => tool.name)).toEqual(["identity_list", "identity_switch"])
    for (const tool of fake.tools) {
      expect(tool.description.length).toBeGreaterThan(0)
      expect(tool.options).toEqual({ codemode: true })
    }
    expect(fake.hooks[SHELL_CREATE_BEFORE_HOOK]).toBeDefined()
  })

  test("stays inactive when options are invalid", async () => {
    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (message?: unknown) => {
      warnings.push(String(message))
    }
    try {
      const fake = await setupIdentity({ identity: { enabled: false } })
      expect(fake.skills).toEqual([])
      expect(fake.tools).toEqual([])
      expect(fake.hooks[SHELL_CREATE_BEFORE_HOOK]).toBeUndefined()
      expect(warnings.some((warning) => warning.includes("invalid options"))).toBe(true)
    } finally {
      console.warn = originalWarn
    }
  })
})
