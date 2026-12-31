import type { CommandResult, CommandRunner } from "../src/command"
import { FORGE_GITHUB, STAGE_PLANNED, SUBAGENT_ROLE_REVIEWER, fullToolName } from "../src/constants"
import {
  createTaskGroup,
  startTaskGroup,
  type GroupTaskReview,
  type TaskGroup,
} from "../src/agents/group"
import type { KeyValueStorage } from "../src/storage"
import { getSessionTaskStorageKey } from "../src/task/store"
import type { ToolResultValue } from "../src/guards/loop-guard/request"
import type { TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_DEFINITION_OF_DONE,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_GROUP_TASK_TITLE,
  TEST_GROUP_TASK_TITLE_B,
  TEST_GROUP_TITLE,
  TEST_NOW,
  TEST_REPO_LABEL,
  TEST_REVIEWER_AGENT,
  TEST_SESSION_ID,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_WORKTREE_PATH,
} from "./constants"

export interface RecordedCommand {
  command: string
  args: readonly string[]
  cwd?: string
}

export function ok(stdout: string): CommandResult {
  return { exitCode: 0, stdout, stderr: "" }
}

export function fail(stderr: string): CommandResult {
  return { exitCode: 1, stdout: "", stderr }
}

export const binaries = { git: "git", gh: "gh", gt: "gt" }

/** Creates an in-memory key-value storage backed by a plain map for store tests. */
export function createMapStorage(): { storage: KeyValueStorage; data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    storage: {
      get: async (key: string) => data.get(key),
      set: async (key: string, value: unknown) => {
        data.set(key, value)
      },
    },
  }
}

export function makeRunner(
  handler: (command: string, args: readonly string[]) => CommandResult | Promise<CommandResult>,
): { runner: CommandRunner; commands: RecordedCommand[] } {
  const commands: RecordedCommand[] = []
  const runner: CommandRunner = async (command, args, options) => {
    commands.push({ command, args, cwd: options?.cwd })
    return handler(command, args)
  }
  return { runner, commands }
}

export interface ToolCallSpec {
  id: string
  name: string
  input: unknown
}

export interface ToolResultSpec {
  id: string
  name: string
  result: ToolResultValue
}

export type ToolExchangeMessage =
  | { role: "assistant"; content: Array<{ type: "tool-call"; id: string; name: string; input: unknown }> }
  | { role: "tool"; content: Array<{ type: "tool-result"; id: string; name: string; result: ToolResultValue }> }

/** Builds one assistant tool-call message and its tool-result message. */
export function toolExchange(
  calls: readonly ToolCallSpec[],
  results: readonly ToolResultSpec[],
): [ToolExchangeMessage, ToolExchangeMessage] {
  return [
    {
      role: "assistant",
      content: calls.map((call) => ({ type: "tool-call" as const, ...call })),
    },
    {
      role: "tool",
      content: results.map((item) => ({ type: "tool-result" as const, ...item })),
    },
  ]
}

/** Two identical text reads with the same result, used to test read deduplication. */
export function duplicateReadExchange(): [ToolExchangeMessage, ToolExchangeMessage] {
  const calls = [
    { id: "c1", name: "read", input: { path: "a.ts" } },
    { id: "c2", name: "read", input: { path: "a.ts" } },
  ]
  const results = [
    { id: "c1", name: "read", result: { type: "text", value: "same" } },
    { id: "c2", name: "read", result: { type: "text", value: "same" } },
  ]
  return toolExchange(calls, results)
}

/** Builds a minimal active task state in the planned stage for instruction and plugin tests. */
/** Builds a drafted two-task group for agents core tests. */
export function buildDraftGroup(): TaskGroup {
  return createTaskGroup(
    {
      title: TEST_GROUP_TITLE,
      tasks: [
        { title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE },
        { title: TEST_GROUP_TASK_TITLE_B, definitionOfDone: TEST_DEFINITION_OF_DONE },
      ],
    },
    TEST_NOW,
  )
}

/** Builds a locked two-task group for agents core tests. */
export function buildLockedGroup(): TaskGroup {
  return startTaskGroup(buildDraftGroup(), TEST_NOW)
}

/** Builds an independent reviewer verdict for group lifecycle tests. */
export function buildReviewerReview(
  verdict: GroupTaskReview["verdict"],
  family = TEST_FAMILY_B,
  role: string = SUBAGENT_ROLE_REVIEWER,
): GroupTaskReview {
  return { agentID: TEST_REVIEWER_AGENT, family, role, verdict }
}

export function buildTaskState(overrides: Partial<TaskState> = {}): TaskState {
  return {
    taskRef: TEST_TASK_REF,
    issueForge: FORGE_GITHUB,
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    stage: STAGE_PLANNED,
    worktrees: [
      {
        repo: TEST_REPO_LABEL,
        path: TEST_WORKTREE_PATH,
        sourceRepo: TEST_SOURCE_REPO,
        forge: FORGE_GITHUB,
      },
    ],
    pullRequests: [],
    implementerFamily: TEST_FAMILY_A,
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
    ...overrides,
  }
}

export type Hook = (event: Record<string, unknown>) => Promise<void> | void

export interface FakeContextOptions {
  rawOptions?: Record<string, unknown>
  initialState?: TaskState
  locationDirectory?: string
  sessions?: Record<string, { agent?: string; parentID?: string }>
  agents?: Array<{ id: string; name?: string; mode?: string; permissions?: Array<Record<string, string>> }>
}

export function createFakeContext(input: FakeContextOptions = {}) {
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
  const commands = new Map<string, { name: string; description?: string; execute: Function }>()
  const agents = (input.agents ?? [{ id: "build" }, { id: "plan" }]).map((agent) => ({ name: agent.id, mode: "primary", permissions: [] as Array<Record<string, string>>, ...agent }))
  const syntheticCalls: Array<Record<string, unknown>> = []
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
    agent: {
      transform: async (callback: (editor: {
        list: () => typeof agents
        get: (id: string) => (typeof agents)[number] | undefined
        default: (id: string | undefined) => void
        update: (id: string, update: (agent: (typeof agents)[number]) => void) => void
        remove: (id: string) => void
      }) => void) => {
        callback({
          list: () => agents,
          get: (id) => agents.find((agent) => agent.id === id),
          default: () => {},
          update: (id, update) => { const agent = agents.find((candidate) => candidate.id === id); if (agent) update(agent) },
          remove: (id) => agents.splice(agents.findIndex((agent) => agent.id === id), 1),
        })
      },
    },
    location: { directory: input.locationDirectory ?? "/workspace" },
    skill: {
      transform: async (callback: (editor: { add: (skill: unknown) => void }) => void) => {
        callback({ add: (skill) => skills.push(skill) })
      },
    },
    command: {
      transform: async (
        callback: (editor: { add: (definition: { name: string; description?: string; execute: Function }) => void }) => void,
      ) => {
        callback({ add: (definition) => commands.set(definition.name, definition) })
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
      get: async ({ sessionID }: { sessionID: string }) => {
        const fakeSession = input.sessions?.[sessionID]
        return {
          model: { providerID: "p", id: "m" },
          agent: fakeSession?.agent ?? "build",
          ...(fakeSession?.parentID ? { parentID: fakeSession.parentID } : {}),
        }
      },
      compact: async ({ sessionID }: { sessionID: string }) => {
        compactionCalls.push(sessionID)
      },
      synthetic: async (syntheticInput: Record<string, unknown>) => {
        syntheticCalls.push(syntheticInput)
        return {}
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
    commands,
    syntheticCalls,
    agents,
  }
}
