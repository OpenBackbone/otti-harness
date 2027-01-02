import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import {
  ABSOLUTE_PATH_MESSAGE,
  CODING_RULES_EMPTY_MESSAGE,
  HOME_DIRECTORY_PREFIX,
  LOG_PREFIX,
  MODEL_PROVIDER_SEPARATOR,
  MODEL_VARIANT_SEPARATOR,
  OPTIONS_FIELD,
  REVIEWER_AGENT_ID_FIELD,
  REVIEWER_CODING_RULES_FIELD,
  REVIEWER_DEFAULT_DESCRIPTION,
  REVIEWER_DESCRIPTION_FIELD,
  REVIEWER_MODEL_FIELD,
  REVIEWER_MODEL_FORMAT_MESSAGE,
  REVIEWER_OPTIONS_FIELD,
  REVIEWER_PLUGIN_ID,
} from "./constants"
import type { AppConfig, Config, HostConfig, Identity } from "./identity/types"
import type { PluginContext } from "./plugin-root"

/** Options owned by the otti-identity plugin. */
export interface IdentityPluginOptions {
  identity: Config
}

/** Parsed model reference matching OpenCode's agent and session model schema. */
export interface ModelReference {
  providerID: string
  id: string
  variant?: string
}

/** Normalized config owned by the otti-reviewer plugin. */
export interface ReviewerConfig {
  agentId: string
  description: string
  model?: ModelReference
  codingRules: string[]
}

/** Options owned by the otti-reviewer plugin. */
export interface ReviewerPluginOptions {
  reviewer: ReviewerConfig
}

/** Raised when plugin options are missing a field or hold a value of the wrong type. */
export class InvalidOptionsError extends Error {}

const PLUGIN_OPTION_KEYS = ["identity"] as const
const REVIEWER_PLUGIN_OPTION_KEYS = [REVIEWER_OPTIONS_FIELD] as const
const REVIEWER_CONFIG_KEYS = [
  REVIEWER_AGENT_ID_FIELD,
  REVIEWER_DESCRIPTION_FIELD,
  REVIEWER_MODEL_FIELD,
  REVIEWER_CODING_RULES_FIELD,
] as const
const CONFIG_KEYS = ["credentialsPath", "hosts", "identities"] as const
const HOST_KEYS = ["canonical", "web", "aliases", "ssh_alias", "gt_user"] as const
const IDENTITY_KEYS = ["id", "host", "account", "name", "email", "description", "provider", "repos", "agent", "app"] as const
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

/** Reads a required plain object option, naming the field on failure. */
function readRequiredRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainRecord(value)) throw new InvalidOptionsError(`${field} must be an object`)
  return value
}

/** Rejects option keys outside the allowed set for one section. */
function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) throw new InvalidOptionsError(`${field}.${key} is not a known option`)
  }
}

/** Reads a required non-empty string option. */
function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new InvalidOptionsError(`${field} must be a non-empty string`)
  }
  return value
}

/** Reads an optional non-empty string option. */
function readOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  return requireNonEmptyString(value, field)
}

/** Reads a required non-negative integer option. */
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

/** Returns the lowercase hostname of an absolute URL option. */
function readUrlHostname(value: string, field: string): string {
  try {
    return new URL(value).hostname.toLowerCase()
  } catch {
    throw new InvalidOptionsError(`${field} must be an absolute URL`)
  }
}

/** Normalizes a canonical base URL to end with a slash and returns its hostname. */
function normalizeCanonicalUrl(value: unknown, field: string): { canonical: string; hostname: string } {
  const raw = requireNonEmptyString(value, field)
  const hostname = readUrlHostname(raw, field)
  return { canonical: raw.endsWith("/") ? raw : `${raw}/`, hostname }
}

/** Validates a required path string, expands a leading home prefix, and requires an absolute result. */
function parseAbsolutePath(value: unknown, field: string): string {
  const expanded = expandHomeDirectory(requireNonEmptyString(value, field))
  if (!isAbsolute(expanded)) throw new InvalidOptionsError(`${field} ${ABSOLUTE_PATH_MESSAGE}`)
  return expanded
}

/** Validates the credentials directory option and expands a leading home prefix. */
function parseCredentialsPath(value: unknown): string | undefined {
  if (value === undefined) return undefined
  return parseAbsolutePath(value, "identity.credentialsPath")
}

/** Validates one host entry and normalizes its canonical URL and aliases. */
function parseHost(id: string, value: unknown): HostConfig {
  const field = `identity.hosts.${id}`
  const host = readRequiredRecord(value, field)
  rejectUnknownKeys(host, HOST_KEYS, field)
  const { canonical, hostname: canonicalHostname } = normalizeCanonicalUrl(host.canonical, `${field}.canonical`)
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

/** Validates the host map and returns normalized hosts keyed by host id. */
function parseHosts(value: unknown): Record<string, HostConfig> {
  const hosts = readRequiredRecord(value, "identity.hosts")
  const result: Record<string, HostConfig> = {}
  for (const [id, host] of Object.entries(hosts)) {
    if (!isSafeRecordKey(id)) throw new InvalidOptionsError(`identity.hosts has an invalid host id: ${id}`)
    result[id] = parseHost(id, host)
  }
  return result
}

/** Validates a GitHub App block and its key file name relative to the credentials directory. */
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

/** Validates the repository patterns that scope one agent identity. */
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

interface IdentityBase {
  id: string;
  host: string;
  account: string;
  name?: string;
  email?: string;
  description?: string;
}

/** Validates the fields shared by every identity entry. */
function parseIdentityBase(
  entry: Record<string, unknown>,
  field: string,
  hosts: Record<string, HostConfig>,
): IdentityBase {
  const id = requireNonEmptyString(entry.id, `${field}.id`)
  const host = requireNonEmptyString(entry.host, `${field}.host`)
  if (!Object.hasOwn(hosts, host)) {
    throw new InvalidOptionsError(`${field} names unknown host ${host}`)
  }
  return {
    id,
    host,
    account: requireNonEmptyString(entry.account, `${field}.account`),
    ...(entry.name === undefined ? {} : { name: requireNonEmptyString(entry.name, `${field}.name`) }),
    ...(entry.email === undefined ? {} : { email: requireNonEmptyString(entry.email, `${field}.email`) }),
    ...(entry.description === undefined
      ? {}
      : { description: requireNonEmptyString(entry.description, `${field}.description`) }),
  }
}

/** Validates the commit profile every agent identity needs. */
function parseAgentProfile(base: IdentityBase, field: string): { name: string; email: string } {
  if (!base.name) throw new InvalidOptionsError(`${field} needs a commit name`)
  if (!base.email) throw new InvalidOptionsError(`${field} needs a commit email`)
  return { name: base.name, email: base.email }
}

/** Validates an owner identity, which agents cannot select. */
function parseOwnerIdentity(entry: Record<string, unknown>, field: string, base: IdentityBase): Identity {
  if (entry.agent !== false) throw new InvalidOptionsError(`${field}: owner identity must set agent: false`)
  if (entry.repos !== undefined) throw new InvalidOptionsError(`${field}: owner identity must not list repos`)
  if (entry.app !== undefined) throw new InvalidOptionsError(`${field}: owner identity must not list app`)
  return { ...base, provider: "owner", agent: false }
}

/** Requires a Gitea host to name its gt account and a credential route for git. */
function requireGiteaHostCredential(host: HostConfig, hostId: string, field: string): void {
  if (!host.gt_user) {
    throw new InvalidOptionsError(`${field}: gitea host ${hostId} needs gt_user to inject gt credentials`)
  }
  if (!host.ssh_alias && !host.web) {
    throw new InvalidOptionsError(`${field}: gitea host ${hostId} needs ssh_alias or web to inject git credentials`)
  }
}

/** Validates a Gitea agent identity against its host. */
function parseGiteaIdentity(entry: Record<string, unknown>, field: string, base: IdentityBase, host: HostConfig): Identity {
  if (entry.app !== undefined) throw new InvalidOptionsError(`${field}: app is only valid for github-app identities`)
  requireGiteaHostCredential(host, base.host, field)
  const profile = parseAgentProfile(base, field)
  return {
    id: base.id,
    host: base.host,
    account: base.account,
    ...(base.description === undefined ? {} : { description: base.description }),
    provider: "gitea",
    agent: true,
    ...profile,
    repos: parseRepos(entry.repos, `${field}.repos`),
  }
}

/** Validates a GitHub App agent identity against its app block. */
function parseGithubAppIdentity(entry: Record<string, unknown>, field: string, base: IdentityBase): Identity {
  const profile = parseAgentProfile(base, field)
  return {
    id: base.id,
    host: base.host,
    account: base.account,
    ...(base.description === undefined ? {} : { description: base.description }),
    provider: "github-app",
    agent: true,
    ...profile,
    repos: parseRepos(entry.repos, `${field}.repos`),
    app: parseApp(entry.app, `${field}.app`),
  }
}

/** Validates one identity entry and dispatches on its provider. */
function parseIdentity(value: unknown, index: number, hosts: Record<string, HostConfig>): Identity {
  const field = `identity.identities[${index}]`
  const entry = readRequiredRecord(value, field)
  rejectUnknownKeys(entry, IDENTITY_KEYS, field)
  const provider = entry.provider
  if (typeof provider !== "string" || !IDENTITY_PROVIDERS.includes(provider as Identity["provider"])) {
    throw new InvalidOptionsError(`${field}.provider must be gitea, github-app or owner`)
  }
  const base = parseIdentityBase(entry, field, hosts)
  if (provider === "owner") return parseOwnerIdentity(entry, field, base)
  if (entry.agent !== true) throw new InvalidOptionsError(`${field}: agent identity needs agent: true`)
  if (provider === "gitea") return parseGiteaIdentity(entry, field, base, hosts[base.host])
  return parseGithubAppIdentity(entry, field, base)
}

/** Validates an identity config and returns it normalized. */
export function parseIdentityConfig(raw: unknown): Config {
  const options = readRequiredRecord(raw, "identity")
  rejectUnknownKeys(options, CONFIG_KEYS, "identity")
  const credentialsPath = parseCredentialsPath(options.credentialsPath)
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

/** Validates a model reference string (`provider/model` or `provider/model#variant`). */
function parseModelReference(value: unknown, field: string): ModelReference | undefined {
  if (value === undefined) return undefined
  const raw = requireNonEmptyString(value, field)
  const providerIndex = raw.indexOf(MODEL_PROVIDER_SEPARATOR)
  if (providerIndex <= 0 || providerIndex === raw.length - 1) {
    throw new InvalidOptionsError(`${field} ${REVIEWER_MODEL_FORMAT_MESSAGE}`)
  }
  const providerID = raw.slice(0, providerIndex)
  const rest = raw.slice(providerIndex + 1)
  const variantIndex = rest.indexOf(MODEL_VARIANT_SEPARATOR)
  if (variantIndex === -1) return { providerID, id: rest }
  const id = rest.slice(0, variantIndex)
  const variant = rest.slice(variantIndex + 1)
  if (id.length === 0 || variant.length === 0) {
    throw new InvalidOptionsError(`${field} ${REVIEWER_MODEL_FORMAT_MESSAGE}`)
  }
  return { providerID, id, variant }
}

/** Validates the codingRules file path list and expands leading home prefixes. */
function parseCodingRules(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new InvalidOptionsError(`${field} ${CODING_RULES_EMPTY_MESSAGE}`)
  }
  return value.map((entry, index) => parseAbsolutePath(entry, `${field}[${index}]`))
}

/** Validates an otti-reviewer config and returns it normalized. */
export function parseReviewerConfig(raw: unknown): ReviewerConfig {
  const options = readRequiredRecord(raw, REVIEWER_OPTIONS_FIELD)
  rejectUnknownKeys(options, REVIEWER_CONFIG_KEYS, REVIEWER_OPTIONS_FIELD)
  const agentId =
    readOptionalString(options[REVIEWER_AGENT_ID_FIELD], `${REVIEWER_OPTIONS_FIELD}.${REVIEWER_AGENT_ID_FIELD}`) ??
    REVIEWER_PLUGIN_ID
  const description =
    readOptionalString(
      options[REVIEWER_DESCRIPTION_FIELD],
      `${REVIEWER_OPTIONS_FIELD}.${REVIEWER_DESCRIPTION_FIELD}`,
    ) ?? REVIEWER_DEFAULT_DESCRIPTION
  const model = parseModelReference(
    options[REVIEWER_MODEL_FIELD],
    `${REVIEWER_OPTIONS_FIELD}.${REVIEWER_MODEL_FIELD}`,
  )
  const codingRules = parseCodingRules(
    options[REVIEWER_CODING_RULES_FIELD],
    `${REVIEWER_OPTIONS_FIELD}.${REVIEWER_CODING_RULES_FIELD}`,
  )
  return {
    agentId,
    description,
    ...(model === undefined ? {} : { model }),
    codingRules,
  }
}

/** Validates the otti-reviewer plugin options and returns the resolved config. */
export function parseReviewerPluginOptions(raw: unknown): ReviewerPluginOptions {
  const options = readRequiredRecord(raw, OPTIONS_FIELD)
  rejectUnknownKeys(options, REVIEWER_PLUGIN_OPTION_KEYS, OPTIONS_FIELD)
  return { reviewer: parseReviewerConfig(options[REVIEWER_OPTIONS_FIELD]) }
}

/** Parses otti-identity options, warning and disabling the plugin on invalid input. */
export function loadIdentityPluginOptions(ctx: PluginContext): IdentityPluginOptions | undefined {
  return loadOptions(ctx, parseIdentityPluginOptions)
}

/** Parses otti-reviewer options, warning and disabling the plugin on invalid input. */
export function loadReviewerPluginOptions(ctx: PluginContext): ReviewerPluginOptions | undefined {
  return loadOptions(ctx, parseReviewerPluginOptions)
}
