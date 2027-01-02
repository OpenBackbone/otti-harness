import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { delimiter, dirname, join } from "node:path"
import { BIN_DIR_ENV, BIN_DIR_LIST_ENV, CONFIG_ENV, SHELL_CREATE_BEFORE_HOOK } from "../src/constants"
import identityPlugin from "../src/identity/index"
import { parseIdentityPluginOptions } from "../src/options"
import { createFakeContext } from "./helpers"
import { TEST_PLUGIN_OPTIONS } from "./constants"

const PLUGIN_ROOT = join(import.meta.dir, "..")
const PLUGIN_BIN = join(PLUGIN_ROOT, "bin")

/** Sets up otti-identity with valid plugin options and returns the fake context. */
async function setupIdentity(rawOptions: Record<string, unknown> = TEST_PLUGIN_OPTIONS): Promise<ReturnType<typeof createFakeContext>> {
  const fake = createFakeContext({ rawOptions })
  await identityPlugin.setup(fake.context as never)
  return fake
}

describe("otti-identity entrypoint", () => {
  test("registers wrapper PATH and the config environment", async () => {
    const fake = await setupIdentity()
    const shellHook = fake.hooks[SHELL_CREATE_BEFORE_HOOK]
    expect(shellHook).toBeDefined()
    const event: { env: Record<string, string | undefined> } = {
      env: { PATH: "/usr/bin:/bin", [BIN_DIR_LIST_ENV]: "" },
    }
    await shellHook!(event)
    expect(event.env.PATH?.startsWith(`${PLUGIN_BIN}:`)).toBe(true)
    expect(event.env[BIN_DIR_ENV]).toBe(PLUGIN_BIN)
    expect(BIN_DIR_LIST_ENV in event.env).toBe(true)
    expect(JSON.parse(event.env[CONFIG_ENV]!)).toEqual(parseIdentityPluginOptions(TEST_PLUGIN_OPTIONS).identity)
  })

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

  test("stays inactive when options are invalid", async () => {
    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (message?: unknown) => {
      warnings.push(String(message))
    }
    try {
      const fake = await setupIdentity({ identity: { enabled: false } })
      expect(fake.skills).toEqual([])
      expect(fake.hooks[SHELL_CREATE_BEFORE_HOOK]).toBeUndefined()
      expect(warnings.some((warning) => warning.includes("invalid options"))).toBe(true)
    } finally {
      console.warn = originalWarn
    }
  })

  test("publishes the identity environment to the process for plugin-spawned commands", async () => {
    const publishedKeys = [BIN_DIR_ENV, BIN_DIR_LIST_ENV, CONFIG_ENV] as const
    const previous = new Map(publishedKeys.map((key) => [key, process.env[key]]))
    try {
      await setupIdentity()
      expect(JSON.parse(process.env[CONFIG_ENV]!)).toEqual(parseIdentityPluginOptions(TEST_PLUGIN_OPTIONS).identity)
      expect(process.env[BIN_DIR_ENV]).toBe(PLUGIN_BIN)
      expect(process.env[BIN_DIR_LIST_ENV]?.split(delimiter)).toContain(PLUGIN_BIN)
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
