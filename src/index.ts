import { Plugin } from "@opencode/plugin"
import { registerGuards } from "./guards/register"
import { loadPluginOptions, registerIdentity } from "./identity/register"
import { getPluginRoot } from "./plugin-root"

export default Plugin.define({
  id: "otti-harness",
  async setup(ctx) {
    const options = loadPluginOptions(ctx)
    if (!options) return
    await registerGuards(ctx, options.guards)
    await registerIdentity(ctx, options, getPluginRoot())
  },
})
