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

/** Maps a provider to its model family; an unmapped provider is its own family. */
export function getModelFamily(providerID: string, providerFamilies: Readonly<Record<string, string>>): string {
  return (providerFamilies[providerID] ?? providerID).toLowerCase()
}

/** Reads the model family for a session; an unmapped provider is its own family. */
export async function getSessionFamily(
  ctx: PluginContext,
  providerFamilies: Readonly<Record<string, string>>,
  sessionID: string,
): Promise<string | undefined> {
  const session = await ctx.session.get({ sessionID: sessionID as never })
  if (!session.model) return undefined
  return getModelFamily(session.model.providerID, providerFamilies)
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

/** Maximum ancestry depth walked when resolving a session's effective mode. */
const MAX_ANCESTOR_DEPTH = 32

/** Collects agent names from a session up through its ancestors, cycle-safe. */
export async function collectAncestorAgents(
  getParentSessionID: (sessionID: string) => Promise<string | undefined>,
  getSessionAgent: (sessionID: string) => Promise<string | undefined>,
  sessionID: string,
  ownAgent: string,
): Promise<string[]> {
  const agents = [ownAgent]
  const seen = new Set([sessionID])
  let current = sessionID
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
    const parent = await getParentSessionID(current)
    if (!parent || seen.has(parent)) break
    seen.add(parent)
    agents.push((await getSessionAgent(parent)) ?? "")
    current = parent
  }
  return agents
}
