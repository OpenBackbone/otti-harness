import { describe, expect, spyOn, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { tmpdir } from "node:os"
import {
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CODING_RULES_SKILL_ID,
  CONFIG_PATH_ENV,
  INSTRUCTION_ENTRY_KEY,
  PLUGIN_ROOT_ENV,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
  INGRESS_ROUTES_PATH_ENV,
  MERGE_POLICY_ENV,
  PR_POLICY_CHECKER_PATH_ENV,
  AUTO_MERGE_SCRIPT_PATH_ENV,
  STAGE_APPROVED,
  STAGE_PLANNED,
  TOOL_NAMES,
  TOOL_NAMESPACE,
  VERDICT_APPROVE,
  fullToolName,
} from "../src/constants"
import { createBunCommandRunner } from "../src/command"
import plugin from "../src/index"
import { createIdentityCommandEnvironment } from "../src/identity/runtime"
import { getSessionTaskStorageKey } from "../src/task/store"
import type { TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_NOW,
  TEST_REPO_LABEL,
  TEST_SESSION_ID,
  TEST_SHA_A,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_WORKTREE_PATH,
} from "./constants"
import { duplicateReadExchange } from "./helpers"

type Hook = (event: Record<string, unknown>) => Promise<void> | void

interface FakeContextOptions {
  rawOptions?: Record<string, unknown>
  initialState?: TaskState
  locationDirectory?: string
}

function createFakeContext(input: FakeContextOptions = {}) {
  const skills: unknown[] = []
  const models = [
    { providerID: "p", id: "m", limit: { input: 500_000, context: 500_000 } },
    { providerID: "p", id: "small", limit: { input: 10_000, context: 10_000 } },
  ]
  const namespaces: Array<{ name: string; description: string }> = []
  const tools = new Map<string, { description: string; execute: Function; options: { namespace: string } }>()
  const hooks: Record<string, Hook> = {}
  const storage = new Map<string, unknown>()
  const instructionPuts: Array<Record<string, unknown>> = []
  const instructionRemoves: Array<Record<string, unknown>> = []
  const compactionCalls: string[] = []
  if (input.initialState) storage.set(getSessionTaskStorageKey(TEST_SESSION_ID), input.initialState)

  const registerHook = (name: string, callback: Hook) => {
    const previous = hooks[name]
    hooks[name] = previous
      ? async (event) => {
          await previous(event)
          await callback(event)
        }
      : callback
  }
  const context = {
    options: input.rawOptions ?? {},
    location: { directory: input.locationDirectory ?? "/workspace" },
    skill: {
      transform: async (callback: (editor: { add: (skill: unknown) => void }) => void) => {
        callback({ add: (skill) => skills.push(skill) })
      },
    },
    model: {
      transform: async (
        callback: (editor: {
          list: () => unknown[]
          update: (
            providerID: string,
            modelID: string,
            update: (model: (typeof models)[number]) => void,
          ) => void
        }) => void,
      ) => {
        callback({
          list: () => models.map((model) => ({ ...model, limit: { ...model.limit } })),
          update: (providerID, modelID, update) => {
            const model = models.find(
              (candidate) => candidate.providerID === providerID && candidate.id === modelID,
            )
            if (model) update(model)
          },
        })
      },
    },
    tool: {
      transform: async (
        callback: (editor: {
          namespace: (namespace: { name: string; description: string }) => void
          add: (tool: {
            name: string
            description: string
            options: { namespace: string }
            execute: Function
          }) => void
        }) => void,
      ) => {
        callback({
          namespace: (namespace) => namespaces.push(namespace),
          add: (tool) => tools.set(fullToolName(tool.name), tool),
        })
      },
      hook: async (name: string, callback: Hook) => {
        registerHook(name, callback)
      },
    },
    shell: {
      hook: async (name: string, callback: Hook) => {
        registerHook(name, callback)
      },
    },
    permission: {
      hook: async (name: string, callback: Hook) => {
        registerHook(name, callback)
      },
    },
    session: {
      hook: async (name: string, callback: Hook) => {
        registerHook(name, callback)
      },
      get: async () => ({ model: { providerID: "p", id: "m" } }),
      compact: async ({ sessionID }: { sessionID: string }) => {
        compactionCalls.push(sessionID)
      },
      instructions: {
        entry: {
          put: async (entry: Record<string, unknown>) => {
            instructionPuts.push(entry)
          },
          remove: async (entry: Record<string, unknown>) => {
            instructionRemoves.push(entry)
          },
        },
      },
    },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
      remove: async (key: string) => {
        storage.delete(key)
      },
    },
  }
  return {
    context,
    skills,
    models,
    namespaces,
    tools,
    hooks,
    storage,
    instructionPuts,
    instructionRemoves,
    compactionCalls,
  }
}

async function setupPlugin(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await plugin.setup(fake.context as never)
}

function createPlannedState(): TaskState {
  return {
    taskRef: TEST_TASK_REF,
    issueForge: "github",
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    stage: STAGE_PLANNED,
    worktrees: [
      {
        repo: TEST_REPO_LABEL,
        path: TEST_WORKTREE_PATH,
        sourceRepo: TEST_SOURCE_REPO,
        forge: "github",
      },
    ],
    plan: "Plan",
    pullRequests: [],
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  }
}

function createApprovedState(): TaskState {
  return {
    ...createPlannedState(),
    stage: STAGE_APPROVED,
    pullRequests: [
      {
        key: `${TEST_REPO_LABEL}#7`,
        number: 7,
        url: "https://github.com/acme/widget/pull/7",
        forge: "github",
        repo: TEST_REPO_LABEL,
        worktreePath: "/workspace/.worktrees/42/widget",
        title: "Add widget",
        headSHA: TEST_SHA_A,
        state: "open",
        review: {
          sha: TEST_SHA_A,
          reviewer: "reviewer",
          family: TEST_FAMILY_B,
          verdict: VERDICT_APPROVE,
        },
      },
    ],
    activePullRequestKey: `${TEST_REPO_LABEL}#7`,
    implementerFamily: TEST_FAMILY_A,
  }
}

describe("plugin setup", () => {
  test("wires skills, guards, task tools, and hooks from options", async () => {
    const fake = createFakeContext()
    await setupPlugin(fake)
    expect(fake.skills).toHaveLength(1)
    expect((fake.skills[0] as { id: string }).id).toBe(CODING_RULES_SKILL_ID)
    expect(fake.models[0]?.limit.input).toBe(235_000)
    expect(fake.models[1]?.limit.input).toBe(10_000)
    expect(fake.namespaces).toEqual([
      { name: TOOL_NAMESPACE, description: expect.any(String) },
    ])
    expect([...fake.tools.keys()].sort()).toEqual(
      Object.values(TOOL_NAMES)
        .map((name) => fullToolName(name))
        .sort(),
    )
    expect(Object.keys(fake.hooks).sort()).toEqual([
      "context",
      "evaluate",
      "execute.after",
      "execute.before",
      "prompt",
    ])

    const result = await fake.tools.get(fullToolName(TOOL_NAMES.taskStatus))!.execute(
      {},
      { sessionID: TEST_SESSION_ID, agent: "root" },
    )
    expect(result).toEqual({
      content: expect.stringContaining("No active task"),
      metadata: { tool: fullToolName(TOOL_NAMES.taskStatus) },
    })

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

    const editEvent: Record<string, unknown> = {
      sessionID: TEST_SESSION_ID,
      action: "edit",
      resources: ["/outside/file.ts"],
      effect: "allow",
    }
    await fake.hooks.evaluate!(editEvent)
    expect(editEvent.effect).toBe("deny")
    expect(editEvent.message).toContain(fullToolName(TOOL_NAMES.taskStart))

    const mergeEvent: Record<string, unknown> = {
      action: "shell",
      resources: ["gh pr merge 7"],
      effect: "allow",
    }
    await fake.hooks.evaluate!(mergeEvent)
    expect(mergeEvent.effect).toBe("deny")
    expect(String(mergeEvent.message)).toContain("otti_task_merge")
    const viewEvent: Record<string, unknown> = {
      action: "shell",
      resources: ["gh pr view 7"],
      effect: "allow",
    }
    await fake.hooks.evaluate!(viewEvent)
    expect(viewEvent.effect).toBe("allow")
  })

  test("runs the loop guard in the session context hook", async () => {
    const fake = createFakeContext()
    await setupPlugin(fake)
    const messages = duplicateReadExchange()
    await fake.hooks.context!({
      sessionID: TEST_SESSION_ID,
      model: { providerID: "p", id: "m" },
      messages,
    })
    const second = (messages[1]!.content[1] as { result: { type: string; value: string } }).result
    expect(second.value).toContain("Same read result")
  })

  test("injects the active task instruction and invalidates approval after edits", async () => {
    const fake = createFakeContext({ initialState: createApprovedState() })
    await setupPlugin(fake)
    await fake.hooks.prompt!({ sessionID: TEST_SESSION_ID })
    expect(fake.instructionPuts).toHaveLength(1)
    expect(fake.instructionPuts[0]).toMatchObject({
      sessionID: TEST_SESSION_ID,
      key: INSTRUCTION_ENTRY_KEY,
      value: expect.stringContaining(TEST_TASK_REF),
    })
    const editEvent: Record<string, unknown> = {
      sessionID: TEST_SESSION_ID,
      action: "edit",
      resources: [`${TEST_WORKTREE_PATH}/src/app.ts`],
      effect: "allow",
    }
    await fake.hooks.evaluate!(editEvent)
    expect(editEvent.effect).toBe("allow")
    await fake.hooks["execute.after"]!({
      tool: "write",
      status: "completed",
      sessionID: TEST_SESSION_ID,
    })
    const state = fake.storage.get(getSessionTaskStorageKey(TEST_SESSION_ID)) as TaskState
    expect(state.stage).toBe("reviewing")
    expect(state.pullRequests[0]?.review).toBeUndefined()
    await fake.hooks.prompt!({ sessionID: TEST_SESSION_ID })
    expect(fake.instructionPuts.at(-1)?.value).toContain("stage reviewing")
  })

  test("propagates parent session lookup failures during edit invalidation", async () => {
    const fake = createFakeContext({ initialState: createApprovedState() })
    fake.context.session.get = async () => {
      throw new Error("session backend unavailable")
    }
    await setupPlugin(fake)
    await expect(
      fake.hooks["execute.after"]!({
        tool: "write",
        status: "completed",
        sessionID: "child-session",
      }),
    ).rejects.toThrow(/failed to look up parent session for child-session.*session backend unavailable/)
  })

  test("removes the instruction entry when the task finishes", async () => {
    const fake = createFakeContext({ initialState: { ...createPlannedState(), stage: "finished" } })
    await setupPlugin(fake)
    await fake.hooks.prompt!({ sessionID: TEST_SESSION_ID })
    expect(fake.instructionPuts).toEqual([])
    expect(fake.instructionRemoves).toEqual([
      { sessionID: TEST_SESSION_ID, key: INSTRUCTION_ENTRY_KEY },
    ])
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
            autoMergeScriptPath: "scripts/auto_merge.py",
          },
        },
      })
      await setupPlugin(fake)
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
      expect(shellEvent.env[WORKSPACE_LAYOUT_PATH_ENV]).toBe("layout/workspace.yaml")
      expect(shellEvent.env[INGRESS_ROUTES_PATH_ENV]).toBe("layout/routes.yaml")
      expect(shellEvent.env[PR_POLICY_CHECKER_PATH_ENV]).toBe("checks/pr_policy.py")
      expect(shellEvent.env[AUTO_MERGE_SCRIPT_PATH_ENV]).toBe("scripts/auto_merge.py")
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
        [AUTO_MERGE_SCRIPT_PATH_ENV]: "auto_merge.py",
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

  test("honors component disable flags", async () => {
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
    await setupPlugin(fake)
    expect(fake.skills).toEqual([])
    expect(fake.models[0]?.limit.input).toBe(500_000)
    expect(fake.tools.size).toBe(0)
    expect(fake.hooks).toEqual({})
  })

  test("stays inactive on invalid options and logs a warning", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      const fake = createFakeContext({ rawOptions: { task: { forge: "invalid" } } })
      await setupPlugin(fake)
      expect(fake.skills).toEqual([])
      expect(fake.tools.size).toBe(0)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid options"))
    } finally {
      warn.mockRestore()
    }
  })
})
