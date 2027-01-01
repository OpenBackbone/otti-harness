import { Plugin } from "@opencode/plugin"
import {
  AGENTS_INSTRUCTION_ENTRY_KEY,
  PERMISSION_ACTION_EDIT,
  PERMISSION_EFFECT_DENY,
  SESSION_PROMPT_HOOK,
  SUBAGENT_MODE,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_PR_REVIEWER,
} from "../constants"
import { loadAgentsOptions } from "../options"
import { getParentSessionID, getSessionAgent, type PluginContext } from "../plugin-root"
import {
  createCachedAssetLoader,
  loadSubagentBrief,
  resolveSubagentRole,
  type SubagentRole,
} from "../task/instructions"

/** Creates warn-once cached brief loaders for every subagent role. */
function createBriefLoaders(): Record<SubagentRole, () => string> {
  return {
    worker: createCachedAssetLoader(() => loadSubagentBrief("worker"), "worker brief"),
    "errand-runner": createCachedAssetLoader(() => loadSubagentBrief("errand-runner"), "errand-runner brief"),
    "pr-reviewer": createCachedAssetLoader(() => loadSubagentBrief("pr-reviewer"), "pr-reviewer brief"),
  }
}

/** Configures worker, errand-runner, and pr-reviewer agents as subagents; the read-only roles cannot edit. */
async function registerRoleAgents(ctx: PluginContext): Promise<void> {
  if (!ctx.agent?.transform) return
  await ctx.agent.transform((editor) => {
    for (const agent of editor.list()) {
      const role = resolveSubagentRole(String(agent.name))
      if (!role) continue
      editor.update(agent.id, (draft) => {
        draft.mode = SUBAGENT_MODE
        if (role === SUBAGENT_ROLE_ERRAND_RUNNER || role === SUBAGENT_ROLE_PR_REVIEWER) {
          draft.permissions = [
            ...draft.permissions,
            { action: PERMISSION_ACTION_EDIT, resource: "*", effect: PERMISSION_EFFECT_DENY },
          ]
        }
      })
    }
  })
}

/** Puts the role brief into the plugin-managed instruction entry for subagent sessions. */
async function syncBriefInstruction(
  ctx: PluginContext,
  loadBriefs: Record<SubagentRole, () => string>,
  sessionID: string,
): Promise<void> {
  const agent = await getSessionAgent(ctx, sessionID)
  const parentID = await getParentSessionID(ctx, sessionID)
  const role = parentID ? resolveSubagentRole(agent) : undefined
  const entry = { sessionID: sessionID as never, key: AGENTS_INSTRUCTION_ENTRY_KEY }
  if (!role) {
    await ctx.session.instructions.entry.remove(entry)
    return
  }
  await ctx.session.instructions.entry.put({ ...entry, value: loadBriefs[role]() })
}

/** Entry point for the otti-agents plugin: subagent registration and brief injection. */
export default Plugin.define({
  id: "otti-agents",
  async setup(ctx) {
    const options = loadAgentsOptions(ctx)
    if (!options) return
    await registerRoleAgents(ctx)
    const loadBriefs = createBriefLoaders()
    await ctx.session.hook(SESSION_PROMPT_HOOK, async (event) => {
      await syncBriefInstruction(ctx, loadBriefs, event.sessionID)
    })
  },
})
