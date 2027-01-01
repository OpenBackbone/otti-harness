import { Plugin } from "@opencode/plugin"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/** The OpenCode plugin context type for the promise API. */
export type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

/** Returns the package root containing the plugin sources. */
export function getPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..")
}

/** Reads the parent session ID for a session; lookup failures propagate. */
export async function getParentSessionID(ctx: PluginContext, sessionID: string): Promise<string | undefined> {
  try {
    const session = await ctx.session.get({ sessionID: sessionID as never })
    return typeof session.parentID === "string" && session.parentID.length > 0 ? session.parentID : undefined
  } catch (error) {
    throw new Error(
      `failed to look up parent session for ${sessionID}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

/** Reads the agent name for a session; lookup failures propagate like parent-session failures. */
export async function getSessionAgent(ctx: PluginContext, sessionID: string): Promise<string> {
  try {
    const session = await ctx.session.get({ sessionID: sessionID as never })
    return typeof session.agent === "string" && session.agent.length > 0 ? session.agent : ""
  } catch (error) {
    throw new Error(
      `failed to look up agent for ${sessionID}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

