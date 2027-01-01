import { describe, expect, spyOn, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { tmpdir } from "node:os"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CONFIG_PATH_ENV,
  INGRESS_ROUTES_PATH_ENV,
  MERGE_POLICY_ENV,
  PLUGIN_ROOT_ENV,
  PR_POLICY_CHECKER_PATH_ENV,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
} from "../src/constants"
import { createBunCommandRunner, registerSharedCommandEnvironment } from "../src/command"
import agentsPlugin from "../src/agents/index"
import identityPlugin from "../src/identity/index"
import { createIdentityCommandEnvironment } from "../src/identity/runtime"
import { createFakeContext } from "./helpers"

async function setupAgents(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await agentsPlugin.setup(fake.context as never)
}

async function setupIdentity(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await identityPlugin.setup(fake.context as never)
}

describe("plugin setup", () => {
  test("otti-agents stub registers nothing yet", async () => {
    const fake = createFakeContext()
    await setupAgents(fake)
    expect(fake.skills).toEqual([])
    expect(fake.commands.size).toBe(0)
    expect(fake.tools.size).toBe(0)
    expect(fake.models[0]?.limit.input).toBe(500_000)
  })

  test("otti-agents stays inactive on invalid options and logs a warning", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      const fake = createFakeContext({ rawOptions: { task: { enabled: true } } })
      await setupAgents(fake)
      expect(fake.tools.size).toBe(0)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid options"))
    } finally {
      warn.mockRestore()
    }
  })

  test("registers identity shell PATH and environment hooks when a registry and wrappers exist", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-identity-plugin-"))
    try {
      const opencode = join(workspace, ".opencode")
      const bin = join(opencode, "bin")
      mkdirSync(bin, { recursive: true })
      writeFileSync(join(opencode, "identities.yaml"), "version: 1\nhosts: {}\nidentities: []\n")
      writeFileSync(join(bin, "agent-identity"), "#!/bin/sh\n")
      writeFileSync(join(bin, "git"), "#!/bin/sh\n")
      const fake = createFakeContext({
        locationDirectory: workspace,
        rawOptions: {
          task: {
            requiredChecks: ["ci / checks"],
            requireBranchProtection: false,
            priorArtHeading: "## Reuse",
          },
          identity: {
            sync: false,
            workspaceLayoutPath: "layout/workspace.yaml",
            ingressRoutesPath: "layout/routes.yaml",
            prPolicyCheckerPath: "checks/pr_policy.py",
          },
        },
      })
      await setupIdentity(fake)
      const shellEvent: { env: Record<string, string | undefined> } = {
        env: { PATH: "/usr/bin:/bin" },
      }
      await fake.hooks["create.before"]!(shellEvent)
      expect(shellEvent.env.PATH?.startsWith(`${bin}:`)).toBe(true)
      expect(shellEvent.env[CONFIG_PATH_ENV]).toBe(join(opencode, "identities.yaml"))
      expect(shellEvent.env[BIN_DIR_ENV]).toBe(bin)
      expect(shellEvent.env[BIN_DIR_LIST_ENV]?.split(delimiter)[0]).toBe(bin)
      expect(shellEvent.env[WORKSPACE_ENV]).toBe(workspace)
      expect(existsSync(join(shellEvent.env[PLUGIN_ROOT_ENV]!, "src", "identity", "cli.ts"))).toBe(true)
      expect(shellEvent.env[WORKSPACE_LAYOUT_PATH_ENV]).toBe(join(workspace, "layout/workspace.yaml"))
      expect(shellEvent.env[INGRESS_ROUTES_PATH_ENV]).toBe(join(workspace, "layout/routes.yaml"))
      expect(shellEvent.env[PR_POLICY_CHECKER_PATH_ENV]).toBe(join(workspace, "checks/pr_policy.py"))
      expect(JSON.parse(shellEvent.env[MERGE_POLICY_ENV]!)).toMatchObject({
        baseBranch: "main",
        requirePlan: true,
        requireReview: true,
        requireCi: true,
        requiredChecks: ["ci / checks"],
        requireBranchProtection: false,
        priorArtHeading: "## Reuse",
      })
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test("task command runner executes identity wrappers first on PATH", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-identity-runner-"))
    try {
      const bin = join(workspace, ".opencode", "bin")
      mkdirSync(bin, { recursive: true })
      const wrapper = join(bin, "git")
      writeFileSync(wrapper, "#!/bin/sh\necho wrapper-executed\n")
      chmodSync(wrapper, 0o755)
      const values = {
        [CONFIG_PATH_ENV]: join(workspace, ".opencode", "identities.yaml"),
        [BIN_DIR_ENV]: bin,
        [WORKSPACE_ENV]: workspace,
        [PLUGIN_ROOT_ENV]: join(import.meta.dir, ".."),
        [WORKSPACE_LAYOUT_PATH_ENV]: "workspace.yaml",
        [INGRESS_ROUTES_PATH_ENV]: "routes.yaml",
        [PR_POLICY_CHECKER_PATH_ENV]: "pr_policy.py",
      }
      const environment = createIdentityCommandEnvironment(values, bin, ["git"])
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
      registerSharedCommandEnvironment({ [PLUGIN_ROOT_ENV]: sharedRoot })
      const printPluginRoot = `printf %s "$${PLUGIN_ROOT_ENV}"`
      const shared = await createBunCommandRunner()("sh", ["-c", printPluginRoot])
      expect(shared.exitCode).toBe(0)
      expect(shared.stdout).toBe(sharedRoot)
      const explicit = await createBunCommandRunner({ [PLUGIN_ROOT_ENV]: explicitRoot })("sh", ["-c", printPluginRoot])
      expect(explicit.exitCode).toBe(0)
      expect(explicit.stdout).toBe(explicitRoot)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
