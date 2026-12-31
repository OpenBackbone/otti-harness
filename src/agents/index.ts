import { Plugin } from "@opencode/plugin"
import { getParentSessionID, getSessionFamily, type PluginContext } from "../plugin-root"
import { loadPluginOptions, type HarnessOptions } from "../options"
import { ContextStore } from "./context"
import { GroupService } from "./service"
import { registerGroupTools, type GroupToolEditor } from "./tools"

/** Builds the group service for one plugin context from its validated options. */
function createGroupService(ctx: PluginContext, options: HarnessOptions): GroupService {
  return new GroupService({
    store: new ContextStore(ctx.storage),
    discussionAgents: options.task.discussionAgents,
    reviewerAgents: options.reviewers.agents,
    getParentSessionID: (sessionID) => getParentSessionID(ctx, sessionID),
    getSessionFamily: (sessionID) => getSessionFamily(ctx, options.reviewers.providerFamilies, sessionID),
  })
}

/** Entry point for the otti-agents plugin: task-group tools over the per-session Context. */
export default Plugin.define({
  id: "otti-agents",
  async setup(ctx) {
    const options = loadPluginOptions(ctx)
    if (!options || !options.task.enabled) return
    const service = createGroupService(ctx, options)
    await ctx.tool.transform((editor) => {
      registerGroupTools(editor as unknown as GroupToolEditor, service)
    })
  },
})
