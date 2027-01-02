import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { BIN_DIR_ENV, BIN_DIR_LIST_ENV, CONFIG_PATH_ENV, IDENTITY_ROOT_ENV, PLUGIN_ROOT_ENV, SHELL_CREATE_BEFORE_HOOK, WORKSPACE_ENV } from "../src/constants"
import identityPlugin from "../src/identity/index"
import { getOptionValue } from "../src/identity/command-line"
import { createFakeContext } from "./helpers"

/** Creates a temp workspace holding an identity registry and wrapper binaries. */
function createIdentityWorkspace(): { workspace: string; opencodeDirectory: string; bin: string } {
  const workspace = mkdtempSync(join(tmpdir(), "otti-identity-entry-"))
  const opencodeDirectory = join(workspace, ".opencode")
  const bin = join(opencodeDirectory, "bin")
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(opencodeDirectory, "identities.yaml"), "{}\n")
  for (const wrapper of ["git", "gh", "gt"]) {
    writeFileSync(join(bin, wrapper), "#!/bin/sh\n")
  }
  return { workspace, opencodeDirectory, bin }
}

/** Sets up otti-identity against a fixture workspace and returns the fake context. */
async function setupIdentityInWorkspace(workspace: string): Promise<ReturnType<typeof createFakeContext>> {
  const fake = createFakeContext({
    locationDirectory: workspace,
    rawOptions: {},
  })
  await identityPlugin.setup(fake.context as never)
  return fake
}

describe("otti-identity entrypoint", () => {
  test("registers wrapper PATH and both plugin-root env vars standalone", async () => {
    const { workspace, bin } = createIdentityWorkspace()
    try {
      const fake = await setupIdentityInWorkspace(workspace)
      const shellHook = fake.hooks[SHELL_CREATE_BEFORE_HOOK]
      expect(shellHook).toBeDefined()
      const event: { env: Record<string, string | undefined> } = { env: { PATH: "/usr/bin:/bin" } }
      await shellHook!(event)
      expect(event.env.PATH?.startsWith(`${bin}:`)).toBe(true)
      expect(event.env[IDENTITY_ROOT_ENV]).toBe(event.env[PLUGIN_ROOT_ENV])
      expect(existsSync(join(event.env[IDENTITY_ROOT_ENV]!, "src", "identity", "cli.ts"))).toBe(true)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test("registers the bundled git identity skill", async () => {
    const { workspace } = createIdentityWorkspace()
    try {
      const fake = await setupIdentityInWorkspace(workspace)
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
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test("does not register identity skills when the plugin is disabled", async () => {
    const { workspace } = createIdentityWorkspace()
    try {
      const fake = createFakeContext({
        locationDirectory: workspace,
        rawOptions: { identity: { enabled: false } },
      })
      await identityPlugin.setup(fake.context as never)
      expect(fake.skills).toEqual([])
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test("extracts workspace option values from CLI arguments", () => {
    expect(getOptionValue(["check", "--ci", "--workspace", "/tmp/ws"], ["--workspace"])).toBe("/tmp/ws")
    expect(getOptionValue(["use", "id", "--workspace=/tmp/ws"], ["--workspace"])).toBe("/tmp/ws")
    expect(getOptionValue(["check", "--workspace", "first", "--workspace", "second"], ["--workspace"])).toBe("first")
    expect(getOptionValue(["status"], ["--workspace"])).toBeUndefined()
  })

  test("publishes the identity environment to the process for plugin-spawned commands", async () => {
    const { workspace, opencodeDirectory, bin } = createIdentityWorkspace()
    const publishedKeys = [BIN_DIR_ENV, BIN_DIR_LIST_ENV, CONFIG_PATH_ENV, IDENTITY_ROOT_ENV, PLUGIN_ROOT_ENV, WORKSPACE_ENV] as const
    const previous = new Map(publishedKeys.map((key) => [key, process.env[key]]))
    try {
      await setupIdentityInWorkspace(workspace)
      expect(process.env[CONFIG_PATH_ENV]).toBe(join(opencodeDirectory, "identities.yaml"))
      expect(process.env[WORKSPACE_ENV]).toBe(workspace)
      expect(process.env[BIN_DIR_ENV]).toBe(bin)
      expect(process.env[BIN_DIR_LIST_ENV]?.split(delimiter)).toContain(bin)
      expect(process.env[IDENTITY_ROOT_ENV]).toBe(process.env[PLUGIN_ROOT_ENV])
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
