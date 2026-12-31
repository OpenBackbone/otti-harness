import { Plugin } from "@opencode/plugin"
import { getPluginRoot, loadPluginOptions, registerIdentity } from "./register"

export default Plugin.define({
  id: "otti-identity",
  async setup(ctx) {
    const options = loadPluginOptions(ctx)
    if (!options) return
    await registerIdentity(ctx, options, getPluginRoot())
  },
})
