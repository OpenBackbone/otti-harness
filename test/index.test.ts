import { describe, expect, spyOn, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { delimiter, join, resolve } from "node:path"
import { tmpdir } from "node:os"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CONFIG_PATH_ENV,
  GROUP_TOOL_NAMES,
  IDENTITY_ROOT_ENV,
  INGRESS_ROUTES_PATH_ENV,
  MERGE_POLICY_ENV,
  PERMISSION_ACTION_EDIT,
  PERMISSION_ACTION_SHELL,
  PERMISSION_EFFECT_DENY,
  PERMISSION_EVALUATE_HOOK,
  PLUGIN_ROOT_ENV,
  PR_POLICY_CHECKER_PATH_ENV,
  PR_REVIEW_PROMPT_MARKER,
  SESSION_PROMPT_HOOK,
  VERDICT_APPROVE,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
  fullToolName,
} from "../src/constants"
import { createBunCommandRunner, registerSharedCommandEnvironment } from "../src/command"
import agentsPlugin from "../src/agents/index"
import identityPlugin from "../src/identity/index"
import { createIdentityCommandEnvironment } from "../src/identity/runtime"
import {
  TEST_CHILD_SESSION_ID,
  TEST_CUSTOM_REVIEWER_AGENT,
  TEST_DEFINITION_OF_DONE,
  TEST_FAMILY_B,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TITLE,
  TEST_PR_REFERENCE,
  TEST_SESSION_ID,
  TEST_TODO_ID_1,
} from "./constants"
import { createFakeContext, duplicateReadExchange } from "./helpers"

async function setupAgents(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await agentsPlugin.setup(fake.context as never)
}

async function setupIdentity(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await identityPlugin.setup(fake.context as never)
}

describe("plugin setup", () => {
  test("wires guards and group tools from options via otti-agents", async () => {
    const fake = createFakeContext()
    await setupAgents(fake)
    expect(fake.skills).toEqual([])
    expect(fake.commands.size).toBe(0)
    expect(fake.tools.size).toBeGreaterThan(0)
    expect(fake.models[0]?.limit.input).toBe(235_000)
    expect(fake.models[1]?.limit.input).toBe(10_000)
    expect(fake.hooks.context).toBeDefined()
    expect(fake.hooks["execute.before"]).toBeDefined()

    const shellEvent: Record<string, unknown> = {
      tool: "shell",
      input: { command: "sleep 60", timeout: 5000 },
    }
    await fake.hooks["execute.before"]!(shellEvent)
    expect(shellEvent.input).toEqual({ command: "sleep 60", background: true })
    const otherEvent: Record<string, unknown> = {
      tool: "read",
      input: { command: "sleep 60" },
    }
    await fake.hooks["execute.before"]!(otherEvent)
    expect(otherEvent.input).toEqual({ command: "sleep 60" })
  })

  test("runs the loop guard in the session context hook", async () => {
    const fake = createFakeContext()
    await setupAgents(fake)
    const messages = duplicateReadExchange()
    await fake.hooks.context!({
      sessionID: TEST_SESSION_ID,
      model: { providerID: "p", id: "m" },
      messages,
    })
    const second = (messages[1]!.content[1] as { result: { type: string; value: string } }).result
    expect(second.value).toContain("Same read result")
  })

  test("keeps a marked pr-review session in the pr-reviewer role across unmarked follow-ups", async () => {
    const fake = createFakeContext({
      rawOptions: { reviewers: { agents: { [TEST_CUSTOM_REVIEWER_AGENT]: TEST_FAMILY_B } } },
      sessions: {
        [TEST_SESSION_ID]: { agent: "build" },
        [TEST_CHILD_SESSION_ID]: { agent: TEST_CUSTOM_REVIEWER_AGENT, parentID: TEST_SESSION_ID },
      },
      agents: [{ id: "build" }, { id: TEST_CUSTOM_REVIEWER_AGENT }],
    })
    await setupAgents(fake)
    const promptHook = fake.hooks[SESSION_PROMPT_HOOK]!
    const lastInstruction = () => String(fake.instructionPuts.at(-1)?.value ?? "")

    await promptHook({
      sessionID: TEST_CHILD_SESSION_ID,
      prompt: { text: `${PR_REVIEW_PROMPT_MARKER} Review PR ${TEST_PR_REFERENCE} at its exact head` },
    })
    expect(lastInstruction()).toContain("cross-family reviewer of one pull request")
    expect(lastInstruction()).not.toContain("verify task completion against its definition of done")

    await promptHook({ sessionID: TEST_CHILD_SESSION_ID, prompt: { text: "Re-review the fix range" } })
    expect(lastInstruction()).toContain("cross-family reviewer of one pull request")

    const permissionHook = fake.hooks[PERMISSION_EVALUATE_HOOK]!
    const forgeShellEvent: Record<string, unknown> = {
      sessionID: TEST_CHILD_SESSION_ID,
      action: PERMISSION_ACTION_SHELL,
      resources: ["gt pr view 7"],
    }
    await permissionHook(forgeShellEvent)
    expect(forgeShellEvent.effect).toBeUndefined()
    const editEvent: Record<string, unknown> = {
      sessionID: TEST_CHILD_SESSION_ID,
      action: PERMISSION_ACTION_EDIT,
      resources: ["/workspace/widget.ts"],
    }
    await permissionHook(editEvent)
    expect(editEvent.effect).toBe(PERMISSION_EFFECT_DENY)

    const reviewTool = fake.tools.get(fullToolName(GROUP_TOOL_NAMES.groupReview))!
    await expect(
      reviewTool.execute(
        { taskId: TEST_TODO_ID_1, verdict: VERDICT_APPROVE },
        { sessionID: TEST_CHILD_SESSION_ID, agent: TEST_CUSTOM_REVIEWER_AGENT },
      ),
    ).rejects.toThrow("only a reviewer may adjudicate")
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

  test("group start creates its worktree through wrapper git with the plugin root env", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-agents-group-start-"))
    try {
      const expectedPluginRoot = resolve(import.meta.dir, "..")
      const fakeGit = join(workspace, "fake-git")
      writeFileSync(
        fakeGit,
        [
          "#!/bin/sh",
          `if [ -z "$${IDENTITY_ROOT_ENV}" ] || [ -z "$${PLUGIN_ROOT_ENV}" ]; then echo "plugin root env missing" >&2; exit 1; fi`,
          `if [ "$${IDENTITY_ROOT_ENV}" != "${expectedPluginRoot}" ] || [ "$${PLUGIN_ROOT_ENV}" != "${expectedPluginRoot}" ]; then echo "plugin root env mismatch" >&2; exit 1; fi`,
          `mkdir -p "$3"`,
          "",
        ].join("\n"),
      )
      chmodSync(fakeGit, 0o755)
      const fake = createFakeContext({
        rawOptions: { binaries: { git: fakeGit } },
        locationDirectory: workspace,
        sessions: { [TEST_SESSION_ID]: { agent: "build" } },
      })
      await setupAgents(fake)
      const context = { sessionID: TEST_SESSION_ID, agent: "build" }
      const draftTool = fake.tools.get(fullToolName(GROUP_TOOL_NAMES.groupDraft))!
      await draftTool.execute(
        { title: TEST_GROUP_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] },
        context,
      )
      const startTool = fake.tools.get(fullToolName(GROUP_TOOL_NAMES.groupStart))!
      const result = (await startTool.execute({}, context)) as { content: string }
      expect(result.content).toContain("Started task group")
      const stored = [...fake.storage.values()].find((value) => typeof value === "object" && value !== null && "group" in value) as
        | { group?: { state: string }; worktreePath?: string }
        | undefined
      expect(stored?.worktreePath).toBeDefined()
      expect(existsSync(stored!.worktreePath!)).toBe(true)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test("honors guard disable flags", async () => {
    const fake = createFakeContext({
      rawOptions: {
        codingRules: { enabled: false },
        guards: {
          compactionCap: { enabled: false },
          backgroundShell: { enabled: false },
          loopGuard: { enabled: false },
        },
        task: { enabled: false },
      },
    })
    await setupAgents(fake)
    expect(fake.skills).toEqual([])
    expect(fake.commands.size).toBe(0)
    expect(fake.models[0]?.limit.input).toBe(500_000)
    expect(fake.hooks.context).toBeUndefined()
    expect(fake.hooks["execute.before"]).toBeUndefined()
  })

  test("stays inactive on invalid options and logs a warning", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      const fake = createFakeContext({ rawOptions: { task: { forge: "invalid" } } })
      await setupAgents(fake)
      expect(fake.skills).toEqual([])
      expect(fake.tools.size).toBe(0)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid options"))
    } finally {
      warn.mockRestore()
    }
  })
})
