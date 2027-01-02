import type { Agent } from "@opencode/schema/agent"
import { REVIEWER_PERMISSIONS, REVIEWER_SUBAGENT_MODE } from "../constants"
import type { ReviewerPluginOptions } from "../options"
import type { PluginContext } from "../plugin-root"
import { buildReviewerInstructions } from "./instructions"
import { registerReviewerTool } from "./tool"

/** Registers the read-only reviewer subagent with baked-in instructions and the requestReview tool. */
export async function registerReviewer(
  ctx: PluginContext,
  options: ReviewerPluginOptions,
  pluginRoot: string,
): Promise<void> {
  const { reviewer } = options
  const instructions = buildReviewerInstructions(pluginRoot, reviewer.codingRules)
  await ctx.agent.transform((editor) => {
    editor.update(reviewer.agentId, (agent) => {
      agent.description = reviewer.description
      agent.mode = REVIEWER_SUBAGENT_MODE
      agent.instructions = instructions
      agent.permissions = REVIEWER_PERMISSIONS.map((permission) => ({ ...permission }))
      if (reviewer.model) {
        agent.model = reviewer.model as Agent.Info["model"]
      }
    })
  })
  await registerReviewerTool(ctx, reviewer)
}
