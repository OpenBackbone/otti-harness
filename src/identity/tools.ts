import { resolve as resolvePath } from "node:path"
import {
  DIRECTORY_INPUT_DESCRIPTION,
  DIRECTORY_INPUT_KEY,
  IDENTITY_INPUT_DESCRIPTION,
  IDENTITY_INPUT_KEY,
  IDENTITY_LIST_TOOL,
  IDENTITY_LIST_TOOL_DESCRIPTION,
  IDENTITY_SWITCH_TOOL,
  IDENTITY_SWITCH_TOOL_DESCRIPTION,
} from "../constants"
import type { PluginContext } from "../plugin-root"
import { formatRemoteLabel } from "./remote"
import { getTargetLabel, resolve, useIdentity } from "./resolve"
import type { Config, Resolved } from "./types"

interface DirectoryInput {
  directory?: string;
}

interface SwitchInput extends DirectoryInput {
  identity: string;
}

/** Resolves an optional checkout directory against the session directory. */
function resolveCheckoutDirectory(locationDirectory: string, directory: string | undefined): string {
  return directory ? resolvePath(locationDirectory, directory) : locationDirectory
}

/** Formats the checkout, available agent identities, descriptions and current selection. */
export function formatIdentityList(resolved: Resolved, directory: string): string {
  if (!resolved.repo) return `not a git checkout: ${directory}`
  const lines: string[] = [`checkout: ${resolved.repo.root}`]
  if (resolved.repo.branch) lines.push(`branch: ${resolved.repo.branch}`)
  if (resolved.remote) {
    lines.push(`target: ${formatRemoteLabel(resolved.remote)}`, `canonical: ${resolved.remote.canonical}`)
  } else {
    lines.push("target: unknown")
  }
  lines.push(`selected: ${resolved.selected?.id ?? "(none)"}`, "", "available identities:")
  if (resolved.agent.length === 0) lines.push("  (none)")
  for (const identity of resolved.agent) {
    const mark = resolved.selected?.id === identity.id ? "*" : " "
    lines.push(` ${mark} ${identity.id}  ${identity.account}`)
    if (identity.description) lines.push(`    ${identity.description}`)
  }
  if (resolved.problem) lines.push("", `next: ${resolved.problem}`)
  return lines.join("\n")
}

/** Builds the agent-facing identity_list tool for one config and session directory. */
export function createIdentityListTool(config: Config, locationDirectory: string) {
  return {
    name: IDENTITY_LIST_TOOL,
    description: IDENTITY_LIST_TOOL_DESCRIPTION,
    input: {
      type: "object" as const,
      properties: {
        [DIRECTORY_INPUT_KEY]: { type: "string" as const, description: DIRECTORY_INPUT_DESCRIPTION },
      },
      additionalProperties: false,
    },
    options: { codemode: true },
    execute: async (input: unknown) => {
      const { directory } = (input ?? {}) as DirectoryInput
      const resolvedDirectory = resolveCheckoutDirectory(locationDirectory, directory)
      return { content: formatIdentityList(resolve(config, resolvedDirectory), resolvedDirectory) }
    },
  }
}

/** Builds the agent-facing identity_switch tool for one config and session directory. */
export function createIdentitySwitchTool(config: Config, locationDirectory: string) {
  return {
    name: IDENTITY_SWITCH_TOOL,
    description: IDENTITY_SWITCH_TOOL_DESCRIPTION,
    input: {
      type: "object" as const,
      properties: {
        [IDENTITY_INPUT_KEY]: { type: "string" as const, description: IDENTITY_INPUT_DESCRIPTION },
        [DIRECTORY_INPUT_KEY]: { type: "string" as const, description: DIRECTORY_INPUT_DESCRIPTION },
      },
      required: [IDENTITY_INPUT_KEY],
      additionalProperties: false,
    },
    options: { codemode: true },
    execute: async (input: unknown) => {
      const { identity: identityId, directory } = input as SwitchInput
      const resolvedDirectory = resolveCheckoutDirectory(locationDirectory, directory)
      try {
        const { resolved, identity } = useIdentity(config, identityId, resolvedDirectory)
        return { content: `selected ${identity.id} (${identity.account}) for ${getTargetLabel(resolved)}` }
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : String(error))
      }
    },
  }
}

/** Registers the agent-facing identity tools with OpenCode. */
export async function registerIdentityTools(
  ctx: PluginContext,
  config: Config,
  locationDirectory: string,
): Promise<void> {
  if (!ctx.tool?.transform) return
  const listTool = createIdentityListTool(config, locationDirectory)
  const switchTool = createIdentitySwitchTool(config, locationDirectory)
  await ctx.tool.transform((editor) => {
    editor.add(listTool)
    editor.add(switchTool)
  })
}
