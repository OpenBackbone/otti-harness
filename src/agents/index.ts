import { Plugin } from "@opencode/plugin"
import { loadAgentsOptions } from "../options"

/** Entry point for the otti-agents plugin: subagent registration, guideline injection, and per-session notes/todos. */
export default Plugin.define({
  id: "otti-agents",
  async setup(ctx) {
    const options = loadAgentsOptions(ctx)
    if (!options) return
  },
})
