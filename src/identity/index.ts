import { Plugin } from "@opencode/plugin"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { loadPluginOptions, registerIdentity } from "./register"

/** The OpenCode plugin context type for the promise API. */
type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

/** Returns the package root containing this entrypoint's identity sources. */
function getPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
}

export default Plugin.define({
  id: "otti-identity",
  async setup(ctx) {
    const options = loadPluginOptions(ctx as never)
    if (!options) return
    await registerIdentity(ctx as never, options, getPluginRoot())
  },
})
