import { Plugin } from "@opencode/plugin"
import { loadPluginOptions, registerIdentity } from "./register"
import { getPluginRoot } from "../plugin-root"

export default Plugin.define({
  id: "otti-identity",
  async setup(ctx) {
    const options = loadPluginOptions(ctx)
    if (!options) return
    await registerIdentity(ctx, options, getPluginRoot())
  },
})
