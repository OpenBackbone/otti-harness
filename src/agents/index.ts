import { Plugin } from "@opencode/plugin"
import {
  AGENTS_INSTRUCTION_ENTRY_KEY,
  NOTE_KINDS,
  NOTE_TOOL_NAMESPACE_DESCRIPTION,
  TOOL_NAMES,
  TOOL_NAMESPACE,
  TODO_STATUSES,
  PERMISSION_ACTION_EDIT,
  PERMISSION_EFFECT_DENY,
  PERMISSION_RESOURCE_ALL,
  NOTE_SEPARATOR,
  SESSION_COMPACTION_HOOK,
  SESSION_PROMPT_HOOK,
  SUBAGENT_MODE,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_REVIEWER,
} from "../constants"
import { loadAgentsOptions, type AgentsOptions, type SubagentOptions } from "../options"
import { getParentSessionID, getSessionAgent, type PluginContext } from "../plugin-root"
import {
  SUBAGENT_ROLES,
  createCachedAssetLoader,
  createCodingRulesLoader,
  loadSubagentBrief,
  resolveSubagentRole,
  type SubagentRole,
} from "../task/instructions"
import { buildGuidelineInstruction, formatContextTruncation, loadBehaviourGuidelines } from "./format"
import { SessionNoteStore, loadContextRecord, renderActiveNotes, renderNote } from "./notes"
import { SessionTodoStore, renderTodo, renderTodos } from "./todos"
import {
  EMPTY_INPUT_SCHEMA,
  createToolRegistrar,
  getOptionalString,
  getRequiredString,
  type TaskToolEditor,
} from "../tool-registrar"

/** Creates warn-once cached brief loaders for every subagent role. */
function createBriefLoaders(): Record<SubagentRole, () => string> {
  const loaders = {} as Record<SubagentRole, () => string>
  for (const role of SUBAGENT_ROLES) {
    loaders[role] = createCachedAssetLoader(() => loadSubagentBrief(role), `${role} brief`)
  }
  return loaders
}

/** Finds the configured override for a role, allowing either role or agent-name keys. */
function findSubagentOptions(
  options: AgentsOptions,
  role: SubagentRole,
  agentID: string,
  agentName: string,
): SubagentOptions | undefined {
  return options.subagents[agentName] ?? options.subagents[agentID] ?? options.subagents[role]
}

/** Builds the model reference stored on an agent from the `providerID/modelID` option shape. */
function parseModelRef(model: string, variant?: string): { providerID: string; id: string; variant?: string } {
  const separator = model.indexOf("/")
  const providerID = model.slice(0, separator)
  const id = model.slice(separator + 1)
  return variant ? { providerID, id, variant } : { providerID, id }
}

/** Applies one role's configured overrides to its declared agent. */
function applySubagentOptions(draft: { mode?: string; permissions: Array<Record<string, string>>; model?: unknown }, role: SubagentRole, override?: SubagentOptions): void {
  draft.mode = SUBAGENT_MODE
  if (role === SUBAGENT_ROLE_ERRAND_RUNNER || role === SUBAGENT_ROLE_REVIEWER) {
    const hasEditDeny = draft.permissions.some(
      (permission) =>
        permission.action === PERMISSION_ACTION_EDIT &&
        permission.resource === PERMISSION_RESOURCE_ALL &&
        permission.effect === PERMISSION_EFFECT_DENY,
    )
    if (!hasEditDeny) {
      draft.permissions = [
        ...draft.permissions,
        {
          action: PERMISSION_ACTION_EDIT,
          resource: PERMISSION_RESOURCE_ALL,
          effect: PERMISSION_EFFECT_DENY,
        },
      ]
    }
  }
  if (override?.model) {
    draft.model = parseModelRef(override.model, override.variant)
  }
}

/**
 * Configures worker, errand-runner, and reviewer agents declared in OpenCode
 * config; the read-only roles cannot edit. The plugin applies option overrides
 * to those existing agents but does not create them.
 */
async function registerRoleAgents(ctx: PluginContext, options: AgentsOptions): Promise<void> {
  if (!ctx.agent?.transform) return
  await ctx.agent.transform((editor) => {
    for (const agent of editor.list()) {
      const agentName = String(agent.name)
      const agentID = String(agent.id)
      const role = resolveSubagentRole(agentName) ?? resolveSubagentRole(agentID)
      if (!role) continue
      const override = findSubagentOptions(options, role, agentID, agentName)
      editor.update(agent.id, (draft) => {
        applySubagentOptions(draft, role, override)
      })
    }
  })
}

/** Registers the per-session todo tools (add, list, set status) over the Context store. */
async function registerTodoTools(ctx: PluginContext): Promise<void> {
  const store = new SessionTodoStore(ctx.storage)
  await ctx.tool.transform((editor) => {
    const addTool = createToolRegistrar(editor as unknown as TaskToolEditor)
    addTool(
      TOOL_NAMES.todoAdd,
      "Adds a todo to this session's Context",
      {
        type: "object",
        properties: { todo: { type: "string", description: "Todo text" } },
        required: ["todo"],
        additionalProperties: false,
      },
      async (input, context) => renderTodo(await store.add(context.sessionID, getRequiredString(input, "todo"))),
    )
    addTool(TOOL_NAMES.todoList, "Lists this session's Context todos", EMPTY_INPUT_SCHEMA, async (_input, context) =>
      renderTodos(await store.list(context.sessionID)),
    )
    addTool(
      TOOL_NAMES.todoSet,
      "Sets a todo's status in this session's Context",
      {
        type: "object",
        properties: {
          id: { type: "string", description: "ID of the todo to update" },
          status: { type: "string", enum: [...TODO_STATUSES], description: "New todo status" },
        },
        required: ["id", "status"],
        additionalProperties: false,
      },
      async (input, context) =>
        renderTodo(await store.setStatus(context.sessionID, getRequiredString(input, "id"), getRequiredString(input, "status"))),
    )
  })
}

/** Registers the per-session note tools (add, list, supersede) over the Context store. */
async function registerNoteTools(ctx: PluginContext): Promise<void> {
  const store = new SessionNoteStore(ctx.storage)
  await ctx.tool.transform((editor) => {
    const toolEditor = editor as unknown as TaskToolEditor
    toolEditor.namespace({ name: TOOL_NAMESPACE, description: NOTE_TOOL_NAMESPACE_DESCRIPTION })
    const addTool = createToolRegistrar(toolEditor)
    addTool(
      TOOL_NAMES.noteAdd,
      "Adds a durable note to this session's Context",
      {
        type: "object",
        properties: {
          note: { type: "string", description: "Note text" },
          kind: { type: "string", enum: [...NOTE_KINDS], description: "Note kind; defaults to note" },
        },
        required: ["note"],
        additionalProperties: false,
      },
      async (input, context) => renderNote(await store.add(context.sessionID, getRequiredString(input, "note"), getOptionalString(input, "kind"))),
    )
    addTool(TOOL_NAMES.noteList, "Lists this session's active Context notes", EMPTY_INPUT_SCHEMA, async (_input, context) =>
      renderActiveNotes(await store.listActive(context.sessionID)),
    )
    addTool(
      TOOL_NAMES.noteSupersede,
      "Replaces an active note, marking the original superseded",
      {
        type: "object",
        properties: {
          id: { type: "string", description: "ID of the active note to supersede" },
          note: { type: "string", description: "Replacement note text" },
        },
        required: ["id", "note"],
        additionalProperties: false,
      },
      async (input, context) =>
        renderNote(await store.supersede(context.sessionID, getRequiredString(input, "id"), getRequiredString(input, "note"))),
    )
  })
}

/** Loaders for the texts injected into the plugin-managed instruction entry. */
interface InstructionLoaders {
  briefs: Record<SubagentRole, () => string>
  behaviour: () => string
  codingRules: () => string
}

/** Puts the role brief (subagent sessions) plus behaviour and coding guidelines into the instruction entry. */
async function syncSessionInstruction(
  ctx: PluginContext,
  options: AgentsOptions,
  loaders: InstructionLoaders,
  sessionID: string,
): Promise<void> {
  const agent = await getSessionAgent(ctx, sessionID)
  const parentID = await getParentSessionID(ctx, sessionID)
  const role = parentID ? resolveSubagentRole(agent) : undefined
  const sections: string[] = []
  if (role) {
    const override = options.subagents[agent] ?? options.subagents[role]
    sections.push(override?.system ?? loaders.briefs[role]())
  }
  const guidelines = buildGuidelineInstruction(loaders.behaviour(), loaders.codingRules())
  if (guidelines.trim().length > 0) sections.push(guidelines)
  const entry = { sessionID: sessionID as never, key: AGENTS_INSTRUCTION_ENTRY_KEY }
  const value = sections.join(NOTE_SEPARATOR)
  if (value.trim().length === 0) {
    await ctx.session.instructions.entry.remove(entry)
    return
  }
  await ctx.session.instructions.entry.put({ ...entry, value })
}

/** Entry point for the otti-agents plugin: subagent registration and brief injection. */
export default Plugin.define({
  id: "otti-agents",
  async setup(ctx) {
    const options = loadAgentsOptions(ctx)
    if (!options) return
    await registerRoleAgents(ctx, options)
    await registerNoteTools(ctx)
    await registerTodoTools(ctx)
    const loaders: InstructionLoaders = {
      briefs: createBriefLoaders(),
      behaviour: createCachedAssetLoader(loadBehaviourGuidelines, "behaviour guidelines"),
      codingRules: createCodingRulesLoader(),
    }
    await ctx.session.hook(SESSION_PROMPT_HOOK, async (event) => {
      await syncSessionInstruction(ctx, options, loaders, event.sessionID)
    })
    await ctx.session.hook(SESSION_COMPACTION_HOOK, async (event) => {
      const record = await loadContextRecord(ctx.storage, event.sessionID)
      event.result = { summary: formatContextTruncation(record) }
    })
  },
})
