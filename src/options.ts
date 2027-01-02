import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import {
  HOME_DIRECTORY_PREFIX,
  LOG_PREFIX,
} from "./constants"
import type { AppConfig, Config, HostConfig, Identity } from "./identity/types"
import type { PluginContext } from "./plugin-root"

/** Options owned by the otti-identity plugin. */
export interface IdentityPluginOptions {
  identity: Config
}

/** Raised when plugin options are missing a field or hold a value of the wrong type. */
export class InvalidOptionsError extends Error {}

const PLUGIN_OPTION_KEYS = ["identity"] as const
const CONFIG_KEYS = ["credentialsPath", "hosts", "identities"] as const
const HOST_KEYS = ["canonical", "web", "aliases", "ssh_alias", "gt_user"] as const
const IDENTITY_KEYS = ["id", "host", "account", "name", "email", "provider", "repos", "agent", "app"] as const
const APP_KEYS = ["id", "installation", "key"] as const
const IDENTITY_PROVIDERS = ["gitea", "github-app", "owner"] as const
const REPO_PATTERN = /^[^/]+\/[^/]+$/
const PATH_SEPARATOR_PATTERN = /[\\/]/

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

function readRequiredRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainRecord(value)) throw new InvalidOptionsError(`${field} must be an object`)
  return value
}

function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) throw new InvalidOptionsError(`${field}.${key} is not a known option`)
  }
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new InvalidOptionsError(`${field} must be a non-empty string`)
  }
  return value
}

function readOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  return requireNonEmptyString(value, field)
}

function readNonNegativeInteger(value: unknown, field: string): number {
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new InvalidOptionsError(`${field} must be a non-negative integer`)
  }
  return value as number
}

/** Expands a leading `~/` path prefix to the current user's home directory. */
export function expandHomeDirectory(directory: string): string {
  if (!directory.startsWith(HOME_DIRECTORY_PREFIX)) return directory
  return join(homedir(), directory.slice(HOME_DIRECTORY_PREFIX.length))
}

function readUrlHostname(value: string, field: string): string {
  try {
    return new URL(value).hostname.toLowerCase()
  } catch {
    throw new InvalidOptionsError(`${field} must be an absolute URL`)
  }
}

function parseHost(id: string, value: unknown): HostConfig {
  const field = `identity.hosts.${id}`
  const host = readRequiredRecord(value, field)
  rejectUnknownKeys(host, HOST_KEYS, field)
  const canonical = requireNonEmptyString(host.canonical, `${field}.canonical`)
  const canonicalHostname = readUrlHostname(canonical, `${field}.canonical`)
  const web = readOptionalString(host.web, `${field}.web`)
  const webHostname = web === undefined ? undefined : readUrlHostname(web, `${field}.web`)
  const sshAlias = readOptionalString(host.ssh_alias, `${field}.ssh_alias`)
  const gtUser = readOptionalString(host.gt_user, `${field}.gt_user`)
  const explicitAliases = host.aliases === undefined ? [] : host.aliases
  if (!isNonEmptyStringArray(explicitAliases)) {
    throw new InvalidOptionsError(`${field}.aliases must be a list of strings`)
  }
  const aliases = new Set([...explicitAliases, canonicalHostname])
  if (webHostname) aliases.add(webHostname)
  if (sshAlias) aliases.add(sshAlias)
  return {
    canonical,
    ...(web === undefined ? {} : { web }),
    aliases: [...new Set([...aliases].map((alias) => alias.toLowerCase()))],
    ...(sshAlias === undefined ? {} : { ssh_alias: sshAlias }),
    ...(gtUser === undefined ? {} : { gt_user: gtUser }),
  }
}

function parseHosts(value: unknown): Record<string, HostConfig> {
  const hosts = readRequiredRecord(value, "identity.hosts")
  const result: Record<string, HostConfig> = {}
  for (const [id, host] of Object.entries(hosts)) {
    if (!isSafeRecordKey(id)) throw new InvalidOptionsError(`identity.hosts has an invalid host id: ${id}`)
    result[id] = parseHost(id, host)
  }
  return result
}

function parseApp(value: unknown, field: string): AppConfig {
  const app = readRequiredRecord(value, field)
  rejectUnknownKeys(app, APP_KEYS, field)
  const id = readNonNegativeInteger(app.id, `${field}.id`)
  const installation = readNonNegativeInteger(app.installation, `${field}.installation`)
  const key = requireNonEmptyString(app.key, `${field}.key`)
  if (isAbsolute(key) || key.split(PATH_SEPARATOR_PATTERN).includes("..")) {
    throw new InvalidOptionsError(`${field}.key must be a relative file name under identity.credentialsPath`)
  }
  return { id, installation, key }
}

function parseRepos(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new InvalidOptionsError(`${field} must list at least one repository pattern`)
  }
  for (const pattern of value) {
    if (typeof pattern !== "string" || !REPO_PATTERN.test(pattern)) {
      throw new InvalidOptionsError(`${field} has an invalid repository pattern: ${String(pattern)}`)
    }
  }
  return value as string[]
}

function parseIdentity(value: unknown, index: number, hosts: Record<string, HostConfig>): Identity {
  const field = `identity.identities[${index}]`
  const entry = readRequiredRecord(value, field)
  rejectUnknownKeys(entry, IDENTITY_KEYS, field)
  const id = requireNonEmptyString(entry.id, `${field}.id`)
  const host = requireNonEmptyString(entry.host, `${field}.host`)
  if (!Object.hasOwn(hosts, host)) {
    throw new InvalidOptionsError(`${field} names unknown host ${host}`)
  }
  const account = requireNonEmptyString(entry.account, `${field}.account`)
  const provider = entry.provider
  if (typeof provider !== "string" || !IDENTITY_PROVIDERS.includes(provider as (typeof IDENTITY_PROVIDERS)[number])) {
    throw new InvalidOptionsError(`${field}.provider must be gitea, github-app or owner`)
  }
  const identityProvider = provider as Identity["provider"]
  if (typeof entry.agent !== "boolean") {
    throw new InvalidOptionsError(`${field}.agent must be true or false`)
  }
  const name = readOptionalString(entry.name, `${field}.name`)
  const email = readOptionalString(entry.email, `${field}.email`)
  if (identityProvider === "owner") {
    if (entry.agent !== false) throw new InvalidOptionsError(`${field}: owner identity must set agent: false`)
    if (entry.repos !== undefined) throw new InvalidOptionsError(`${field}: owner identity must not list repos`)
    if (entry.app !== undefined) throw new InvalidOptionsError(`${field}: owner identity must not list app`)
    return { id, host, account, provider: identityProvider, agent: false, ...(name ? { name } : {}), ...(email ? { email } : {}) }
  }
  if (entry.agent !== true) throw new InvalidOptionsError(`${field}: agent identity needs agent: true`)
  if (!name) throw new InvalidOptionsError(`${field} needs a commit name`)
  if (!email) throw new InvalidOptionsError(`${field} needs a commit email`)
  const repos = parseRepos(entry.repos, `${field}.repos`)
  if (identityProvider === "gitea") {
    if (entry.app !== undefined) throw new InvalidOptionsError(`${field}: app is only valid for github-app identities`)
    return { id, host, account, provider: identityProvider, agent: true, name, email, repos }
  }
  return {
    id,
    host,
    account,
    provider: identityProvider,
    agent: true,
    name,
    email,
    repos,
    app: parseApp(entry.app, `${field}.app`),
  }
}

/** Validates the identity plugin options and returns the resolved config. */
export function parseIdentityConfig(raw: unknown): Config {
  const options = readRequiredRecord(raw, "identity")
  rejectUnknownKeys(options, CONFIG_KEYS, "identity")
  const credentialsPath =
    options.credentialsPath === undefined
      ? undefined
      : expandHomeDirectory(requireNonEmptyString(options.credentialsPath, "identity.credentialsPath"))
  const hosts = parseHosts(options.hosts)
  if (!Array.isArray(options.identities) || options.identities.length === 0) {
    throw new InvalidOptionsError("identity.identities must list at least one identity")
  }
  const identities: Identity[] = []
  const ids = new Set<string>()
  for (const [index, value] of options.identities.entries()) {
    const identity = parseIdentity(value, index, hosts)
    if (ids.has(identity.id)) {
      throw new InvalidOptionsError(`identity.identities[${index}] duplicates id ${identity.id}`)
    }
    ids.add(identity.id)
    identities.push(identity)
  }
  if (!credentialsPath && identities.some((identity) => identity.provider === "github-app")) {
    throw new InvalidOptionsError("identity.credentialsPath is required for GitHub App identities")
  }
  return { ...(credentialsPath ? { credentialsPath } : {}), hosts, identities }
}

/** Validates the otti-identity plugin options and returns the resolved config. */
export function parseIdentityPluginOptions(raw: unknown): IdentityPluginOptions {
  const options = readRequiredRecord(raw, "options")
  rejectUnknownKeys(options, PLUGIN_OPTION_KEYS, "options")
  return { identity: parseIdentityConfig(options.identity) }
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

/** Parses otti-identity options, warning and disabling the plugin on invalid input. */
export function loadIdentityPluginOptions(ctx: PluginContext): IdentityPluginOptions | undefined {
  return loadOptions(ctx, parseIdentityPluginOptions)
}
