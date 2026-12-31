import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { IDENTITY_ROOT_ENV, PLUGIN_ROOT_ENV } from "../src/constants"
import identityPlugin from "../src/identity/index"

/** Creates a minimal plugin context capturing shell and tool hook registrations. */
function createFakeContext(workspace: string) {
  const shellHooks: Array<(event: { env: Record<string, string | undefined> }) => void> = []
  const context = {
    options: { identity: { sync: false } },
    location: { directory: workspace },
    tool: { hook: async () => {} },
    shell: {
      hook: async (_name: string, callback: (event: { env: Record<string, string | undefined> }) => void) => {
        shellHooks.push(callback)
      },
    },
  }
  return { context, shellHooks }
}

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
      const { context, shellHooks } = createFakeContext(workspace)
      await identityPlugin.setup(context as never)
      expect(shellHooks).toHaveLength(1)
      const event: { env: Record<string, string | undefined> } = { env: { PATH: "/usr/bin:/bin" } }
      shellHooks[0]!(event)
      expect(event.env.PATH?.startsWith(`${bin}:`)).toBe(true)
      expect(event.env[IDENTITY_ROOT_ENV]).toBe(event.env[PLUGIN_ROOT_ENV])
      expect(existsSync(join(event.env[IDENTITY_ROOT_ENV]!, "src", "identity", "cli.ts"))).toBe(true)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
