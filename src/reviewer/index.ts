import { Plugin } from "@opencode/plugin"
import { REVIEWER_PLUGIN_ID } from "../constants"
import { loadReviewerPluginOptions } from "../options"
import { getPluginRoot } from "../plugin-root"
import { registerReviewer } from "./register"

export default Plugin.define({
  id: REVIEWER_PLUGIN_ID,
  async setup(ctx) {
    const options = loadReviewerPluginOptions(ctx)
    if (!options) return
    await registerReviewer(ctx, options, getPluginRoot())
  },
})
