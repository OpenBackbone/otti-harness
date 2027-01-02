import { Plugin } from "@opencode/plugin"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/** The OpenCode plugin context type for the promise API. */
export type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

/** Returns the package root containing the plugin sources. */
export function getPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..")
}
