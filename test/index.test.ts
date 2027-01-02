import { describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { tmpdir } from "node:os"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CONFIG_ENV,
  WRAPPER_DIRECTORY_NAME,
} from "../src/constants"
import { createBunCommandRunner, registerSharedCommandEnvironment } from "../src/command"
import identityPlugin from "../src/identity/index"
import { createIdentityCommandEnvironment } from "../src/identity/runtime"
import { parseIdentityPluginOptions } from "../src/options"
import { createFakeContext } from "./helpers"
import { TEST_IDENTITY_CONFIG, TEST_PLUGIN_OPTIONS } from "./constants"

const PLUGIN_ROOT = join(import.meta.dir, "..")
const PLUGIN_BIN = join(PLUGIN_ROOT, WRAPPER_DIRECTORY_NAME)

async function setupIdentity(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await identityPlugin.setup(fake.context as never)
}

describe("plugin setup", () => {
  test("registers wrapper PATH and environment hooks from plugin options", async () => {
    const fake = createFakeContext({ rawOptions: TEST_PLUGIN_OPTIONS })
    await setupIdentity(fake)
    const shellEvent: { env: Record<string, string | undefined> } = {
      env: { PATH: "/usr/bin:/bin", [BIN_DIR_LIST_ENV]: "" },
    }
    await fake.hooks["create.before"]!(shellEvent)
    expect(shellEvent.env.PATH?.startsWith(`${PLUGIN_BIN}:`)).toBe(true)
    expect(shellEvent.env[BIN_DIR_ENV]).toBe(PLUGIN_BIN)
    expect(shellEvent.env[BIN_DIR_LIST_ENV]?.split(delimiter)[0]).toBe(PLUGIN_BIN)
    expect(JSON.parse(shellEvent.env[CONFIG_ENV]!)).toEqual(parseIdentityPluginOptions(TEST_PLUGIN_OPTIONS).identity)
    for (const wrapper of ["agent-identity", "git", "gh", "gt", ".launcher"]) {
      expect(existsSync(join(PLUGIN_BIN, wrapper))).toBe(true)
    }
  })

  test("identity command runner executes identity wrappers first on PATH", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-identity-runner-"))
    try {
      const bin = join(workspace, "bin")
      mkdirSync(bin, { recursive: true })
      const wrapper = join(bin, "git")
      writeFileSync(wrapper, "#!/bin/sh\necho wrapper-executed\n")
      chmodSync(wrapper, 0o755)
      const values = {
        [CONFIG_ENV]: JSON.stringify(TEST_IDENTITY_CONFIG),
        [BIN_DIR_ENV]: bin,
      }
      const environment = createIdentityCommandEnvironment(values, bin)
      const runner = createBunCommandRunner(environment)
      const result = await runner("git", ["status"], { cwd: workspace })
      expect(result.exitCode).toBe(0)
      expect(result.stdout.trim()).toBe("wrapper-executed")
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test("shared command environment reaches plugin-spawned commands and explicit overrides win", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-shared-env-"))
    try {
      const sharedRoot = join(workspace, "shared")
      const explicitRoot = join(workspace, "explicit")
      registerSharedCommandEnvironment({ [BIN_DIR_ENV]: sharedRoot })
      const printBinDirectory = `printf %s "$${BIN_DIR_ENV}"`
      const shared = await createBunCommandRunner()("sh", ["-c", printBinDirectory])
      expect(shared.exitCode).toBe(0)
      expect(shared.stdout).toBe(sharedRoot)
      const explicit = await createBunCommandRunner({ [BIN_DIR_ENV]: explicitRoot })("sh", ["-c", printBinDirectory])
      expect(explicit.exitCode).toBe(0)
      expect(explicit.stdout).toBe(explicitRoot)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
