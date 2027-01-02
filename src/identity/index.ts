import { Plugin } from "@opencode/plugin"
import { loadIdentityPluginOptions } from "../options"
import { registerIdentity } from "./register"
import { getPluginRoot } from "../plugin-root"

export default Plugin.define({
  id: "otti-identity",
  async setup(ctx) {
    const options = loadIdentityPluginOptions(ctx)
    if (!options) return
    await registerIdentity(ctx, options, getPluginRoot())
  },
})
