import { homedir } from "node:os"
import { join } from "node:path"
import {
  DEFAULT_IDENTITY_ENABLED,
  DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
  DEFAULT_IDENTITY_REGISTRY_PATH,
  DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
  LOG_PREFIX,
  FIRST_REPEAT_COUNT,
  HOME_DIRECTORY_PREFIX,
} from "./constants"
import type { PluginContext } from "./plugin-root"

/** Per-subagent overrides the otti-agents plugin applies to a pre-declared agent of the same name. */
export interface SubagentOptions {
  /** Model reference ("providerID/modelID") assigned to the agent; omit to keep the declared model. */
  model?: string
  /** Model variant assigned together with `model`; omit to keep the declared variant. */
  variant?: string
  /** System prompt text replacing the bundled role brief; omit to use the bundled brief. */
  system?: string
}

/** otti-agents subagent overrides keyed by role or agent name (worker, errand-runner, reviewer). */
export type SubagentsOptions = Record<string, SubagentOptions>

export interface IdentityOptions {
  enabled: boolean
  registryPath: string
  workspaceLayoutPath: string
  ingressRoutesPath: string
}

/** Options owned by the otti-agents plugin. */
export interface AgentsOptions {
  subagents: SubagentsOptions
}

/** Options owned by the otti-identity plugin. */
export interface IdentityPluginOptions {
  identity: IdentityOptions
}

/** Raised when plugin options are missing a field or hold a value of the wrong type. */
export class InvalidOptionsError extends Error {}

/** Reports whether a value is a plain object (Object.prototype or null prototype). */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Reports whether a record key is non-empty and cannot collide with object prototype properties. */
export function isSafeRecordKey(key: string): boolean {
  return key.length > 0 && key !== "__proto__" && key !== "constructor" && key !== "prototype"
}

/** Reports whether a value is a list of non-empty strings (an empty list is allowed). */
export function isNonEmptyStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0)
}

function readRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === undefined) return {}
  if (!isPlainRecord(value)) {
    throw new InvalidOptionsError(`${field} must be an object`)
  }
  return value
}

/**
 * Rejects raw option keys the parser did not consume, using the parsed result
 * as the known key set. A typo must fail fast instead of silently taking the
 * default, matching the documented invalid-options behaviour.
 */
function rejectUnknownOptionKeys(
  record: Record<string, unknown>,
  parsed: Record<string, unknown>,
  field: string,
): void {
  const knownKeys = new Set(Object.keys(parsed))
  for (const key of Object.keys(record)) {
    if (!knownKeys.has(key)) {
      throw new InvalidOptionsError(`${field}.${key} is not a known option`)
    }
  }
}

function readBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") throw new InvalidOptionsError(`${field} must be true or false`)
  return value
}

function readString(value: unknown, field: string, fallback: string): string {
  if (value === undefined) return fallback
  if (typeof value !== "string" || value.length === 0) {
    throw new InvalidOptionsError(`${field} must be a non-empty string`)
  }
  return value
}

function readStringArray(value: unknown, field: string, fallback: readonly string[]): string[] {
  if (value === undefined) return [...fallback]
  if (!isNonEmptyStringArray(value)) {
    throw new InvalidOptionsError(`${field} must be a list of non-empty strings`)
  }
  return [...value]
}

function readStringMap(value: unknown, field: string): Record<string, string> {
  const record = readRecord(value, field)
  for (const [key, item] of Object.entries(record)) {
    if (typeof item !== "string" || item.length === 0) {
      throw new InvalidOptionsError(`${field}.${key} must be a non-empty string`)
    }
  }
  return { ...(record as Record<string, string>) }
}

function readStringListMap(value: unknown, field: string): Record<string, string[]> {
  const record = readRecord(value, field)
  const result: Record<string, string[]> = {}
  for (const [key, item] of Object.entries(record)) {
    if (!isSafeRecordKey(key)) {
      throw new InvalidOptionsError(`${field} contains an invalid key: ${key}`)
    }
    Object.defineProperty(result, key, {
      value: readStringArray(item, `${field}.${key}`, []),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return result
}

function readInteger(value: unknown, field: string, fallback: number, minimum: number): number {
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new InvalidOptionsError(`${field} must be an integer of at least ${minimum}`)
  }
  return value
}

function readRegex(value: unknown, field: string, fallback: string, flags: string): RegExp {
  const pattern = readString(value, field, fallback)
  try {
    return new RegExp(pattern, flags)
  } catch (error) {
    throw new InvalidOptionsError(`${field} is not a valid regular expression: ${(error as Error).message}`)
  }
}

export function expandHomeDirectory(directory: string): string {
  if (!directory.startsWith(HOME_DIRECTORY_PREFIX)) return directory
  return join(homedir(), directory.slice(HOME_DIRECTORY_PREFIX.length))
}

/** Validates the identity options and fills every default. */
function parseIdentityOptions(raw: unknown): IdentityOptions {
  const options = readRecord(raw, "identity")
  const parsed = {
    enabled: readBoolean(options.enabled, "identity.enabled", DEFAULT_IDENTITY_ENABLED),
    registryPath: expandHomeDirectory(
      readString(options.registryPath, "identity.registryPath", DEFAULT_IDENTITY_REGISTRY_PATH),
    ),
    workspaceLayoutPath: expandHomeDirectory(
      readString(
        options.workspaceLayoutPath,
        "identity.workspaceLayoutPath",
        DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
      ),
    ),
    ingressRoutesPath: expandHomeDirectory(
      readString(
        options.ingressRoutesPath,
        "identity.ingressRoutesPath",
        DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
      ),
    ),
  }
  rejectUnknownOptionKeys(options, parsed, "identity")
  return parsed
}

/** Validates one subagent override record; unknown keys are rejected. */
function parseSubagentOptions(raw: unknown, field: string): SubagentOptions {
  const record = readRecord(raw, field)
  const parsed: SubagentOptions = {}
  if (record.model !== undefined) {
    parsed.model = readString(record.model, `${field}.model`, "")
    if (!/^[^/]+\/.+$/.test(parsed.model)) {
      throw new InvalidOptionsError(`${field}.model must be providerID/modelID`)
    }
  }
  if (record.variant !== undefined) {
    parsed.variant = readString(record.variant, `${field}.variant`, "")
    if (parsed.model === undefined) {
      throw new InvalidOptionsError(`${field}.variant requires ${field}.model`)
    }
  }
  if (record.system !== undefined) parsed.system = readString(record.system, `${field}.system`, "")
  rejectUnknownOptionKeys(record, parsed as Record<string, unknown>, field)
  return parsed
}

/** Validates the subagents map; agent names are caller keys subject to safe-key validation. */
function parseSubagentsOptions(raw: unknown): SubagentsOptions {
  const record = readRecord(raw, "subagents")
  const result: SubagentsOptions = {}
  for (const [name, value] of Object.entries(record)) {
    if (!isSafeRecordKey(name)) {
      throw new InvalidOptionsError(`subagents contains an invalid key: ${name}`)
    }
    Object.defineProperty(result, name, {
      value: parseSubagentOptions(value, `subagents.${name}`),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return result
}

/** Validates the otti-agents plugin options and fills every default. */
export function parseAgentsOptions(raw: unknown): AgentsOptions {
  const options = readRecord(raw, "options")
  const parsed = {
    subagents: parseSubagentsOptions(options.subagents),
  }
  rejectUnknownOptionKeys(options, parsed, "options")
  return parsed
}

/** Validates the otti-identity plugin options and fills every default. */
export function parseIdentityPluginOptions(raw: unknown): IdentityPluginOptions {
  const options = readRecord(raw, "options")
  const parsed = {
    identity: parseIdentityOptions(options.identity),
  }
  rejectUnknownOptionKeys(options, parsed, "options")
  return parsed
}

/** Parses one plugin's options, warning and disabling that plugin on invalid input. */
function loadOptions<T>(ctx: PluginContext, parse: (raw: unknown) => T): T | undefined {
  try {
    return parse(ctx.options)
  } catch (error) {
    if (error instanceof InvalidOptionsError) {
      console.warn(`${LOG_PREFIX} invalid options (${error.message}); plugin inactive`)
      return undefined
    }
    throw error
  }
}

/** Parses otti-agents options, warning and disabling the plugin on invalid input. */
export function loadAgentsOptions(ctx: PluginContext): AgentsOptions | undefined {
  return loadOptions(ctx, parseAgentsOptions)
}

/** Parses otti-identity options, warning and disabling the plugin on invalid input. */
export function loadIdentityPluginOptions(ctx: PluginContext): IdentityPluginOptions | undefined {
  return loadOptions(ctx, parseIdentityPluginOptions)
}
