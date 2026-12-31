import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { IDENTITY_ROOT_ENV, PLUGIN_ROOT_ENV, SHELL_CREATE_BEFORE_HOOK } from "../src/constants"
import identityPlugin from "../src/identity/index"
import { createFakeContext } from "./helpers"

describe("otti-identity entrypoint", () => {
  test("registers wrapper PATH and both plugin-root env vars standalone", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-identity-entry-"))
    try {
      const opencodeDirectory = join(workspace, ".opencode")
      const bin = join(opencodeDirectory, "bin")
      mkdirSync(bin, { recursive: true })
      writeFileSync(join(opencodeDirectory, "identities.yaml"), "{}\n")
      for (const wrapper of ["git", "gh", "gt"]) {
        writeFileSync(join(bin, wrapper), "#!/bin/sh\n")
      }
      const fake = createFakeContext({
        locationDirectory: workspace,
        rawOptions: { identity: { sync: false } },
      })
      await identityPlugin.setup(fake.context as never)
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
})
