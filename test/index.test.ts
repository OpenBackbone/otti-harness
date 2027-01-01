import { describe, expect, spyOn, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { tmpdir } from "node:os"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CONFIG_PATH_ENV,
  INGRESS_ROUTES_PATH_ENV,
  PLUGIN_ROOT_ENV,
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
  test("otti-agents registers subagent roles and brief injection", async () => {
    const fake = createFakeContext({
      agents: [
        { id: "build" },
        { id: "worker" },
        { id: "errand-runner" },
        { id: "reviewer" },
      ],
      sessions: {
        sub: { agent: "errand-runner", parentID: "root" },
        primary: { agent: "build" },
        unknown: { agent: "custom-agent", parentID: "root" },
      },
    })
    await setupAgents(fake)
    const byId = new Map(fake.agents.map((agent) => [agent.id, agent]))
    expect(byId.get("build")?.mode).toBe("primary")
    expect(byId.get("worker")?.mode).toBe("subagent")
    expect(byId.get("worker")?.permissions).toEqual([])
    expect(byId.get("errand-runner")?.mode).toBe("subagent")
    expect(byId.get("errand-runner")?.permissions).toEqual([{ action: "edit", resource: "*", effect: "deny" }])
    expect(byId.get("reviewer")?.permissions).toEqual([{ action: "edit", resource: "*", effect: "deny" }])
    await fake.hooks.prompt!({ sessionID: "sub" })
    expect(fake.instructionPuts).toHaveLength(1)
    expect(String(fake.instructionPuts[0]?.value)).toContain("one read-only shell errand")
    expect(String(fake.instructionPuts[0]?.value)).toContain("## Behaviour guidelines")
    expect(String(fake.instructionPuts[0]?.value)).toContain("## Coding guidelines")
    await fake.hooks.prompt!({ sessionID: "sub" })
    expect(fake.instructionPuts).toHaveLength(2)
    expect(String(fake.instructionPuts[1]?.value)).toContain("one read-only shell errand")
    await fake.hooks.prompt!({ sessionID: "primary" })
    await fake.hooks.prompt!({ sessionID: "unknown" })
    expect(fake.instructionPuts).toHaveLength(4)
    expect(String(fake.instructionPuts[2]?.value)).toContain("## Behaviour guidelines")
    expect(String(fake.instructionPuts[2]?.value)).not.toContain("one read-only shell errand")
    expect(String(fake.instructionPuts[3]?.value)).toContain("## Behaviour guidelines")
    expect(String(fake.instructionPuts[3]?.value)).not.toContain("one read-only shell errand")
    expect(fake.instructionRemoves).toEqual([])
  })

  test("otti-agents applies configured subagent options to declared agents", async () => {
    const fake = createFakeContext({
      rawOptions: {
        subagents: {
          worker: { model: "opencode-go/muse-ember-1.1", variant: "high" },
          reviewer: { system: "Review only this pull request." },
        },
      },
      agents: [
        { id: "worker" },
        {
          id: "reviewer",
          permissions: [{ action: "edit", resource: "*", effect: "deny" }],
        },
      ],
      sessions: { sub: { agent: "reviewer", parentID: "root" } },
    })
    await setupAgents(fake)
    const byId = new Map(fake.agents.map((agent) => [agent.id, agent]))
    expect(byId.get("worker")?.model).toEqual({ providerID: "opencode-go", id: "muse-ember-1.1", variant: "high" })
    expect(byId.get("reviewer")?.permissions).toEqual([{ action: "edit", resource: "*", effect: "deny" }])
    await fake.hooks.prompt!({ sessionID: "sub" })
    expect(String(fake.instructionPuts[0]?.value)).toContain("Review only this pull request.")
  })

  test("otti-agents adds a full edit deny even when a scoped rule exists", async () => {
    const fake = createFakeContext({
      agents: [
        {
          id: "reviewer",
          permissions: [{ action: "edit", resource: "src/**", effect: "deny" }],
        },
      ],
    })
    await setupAgents(fake)
    expect(fake.agents[0]?.permissions).toEqual([
      { action: "edit", resource: "src/**", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ])
  })

  test("otti-agents registers note tools that write to the session Context", async () => {
    const fake = createFakeContext()
    await setupAgents(fake)
    expect([...fake.tools.keys()].sort()).toEqual(["otti_note_add", "otti_note_list", "otti_note_supersede", "otti_todo_add", "otti_todo_list", "otti_todo_set"])
    const context = { sessionID: "s1", agent: "build" }
    const added = await fake.tools.get("otti_note_add")!.execute({ note: "hello", kind: "decision" }, context)
    expect(added.content).toContain("N1 [decision] hello")
    const listed = await fake.tools.get("otti_note_list")!.execute({}, context)
    expect(listed.content).toContain("N1 [decision] hello")
    const replaced = await fake.tools.get("otti_note_supersede")!.execute({ id: "N1", note: "hello again" }, context)
    expect(replaced.content).toContain("N2 [decision] hello again (supersedes N1)")
    const todo = await fake.tools.get("otti_todo_add")!.execute({ todo: "write tests" }, context)
    expect(todo.content).toContain("T1 [pending] write tests")
    const todoDone = await fake.tools.get("otti_todo_set")!.execute({ id: "T1", status: "done" }, context)
    expect(todoDone.content).toContain("T1 [done] write tests")
  })

  test("otti-agents renders a deterministic compaction summary from the Context", async () => {
    const fake = createFakeContext()
    await setupAgents(fake)
    const context = { sessionID: "s1", agent: "build" }
    await fake.tools.get("otti_note_add")!.execute({ note: "remember this" }, context)
    await fake.tools.get("otti_todo_add")!.execute({ todo: "the task" }, context)
    const event: { sessionID: string; result?: { summary: string } } = { sessionID: "s1" }
    await fake.hooks.compaction!(event)
    expect(event.result?.summary).toContain("Deterministic session-context compaction")
    expect(event.result?.summary).toContain("N1 [note] remember this")
    expect(event.result?.summary).toContain("Next: work on todo T1: the task")
  })

  test("otti-agents leaves the default agent list untouched when no role agents are defined", async () => {
    const fake = createFakeContext()
    await setupAgents(fake)
    expect(fake.agents.map((agent) => [agent.id, agent.mode])).toEqual([
      ["build", "primary"],
      ["plan", "primary"],
    ])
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
          identity: {
            workspaceLayoutPath: "layout/workspace.yaml",
            ingressRoutesPath: "layout/routes.yaml",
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
