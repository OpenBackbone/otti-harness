import { homedir } from "node:os"
import { join } from "node:path"
import {
  DEFAULT_BACKGROUND_MAX_FOREGROUND_TIMEOUT_MS,
  DEFAULT_BACKGROUND_MINIMUM_SLEEP_SECONDS,
  DEFAULT_BASE_BRANCH,
  DEFAULT_BINARIES,
  DEFAULT_CLOSE_ISSUE_ON_FINISH,
  DEFAULT_COMPACTION_INPUT_LIMIT,
  DEFAULT_DETERMINISTIC_TRUNCATION,
  DEFAULT_DISCUSSION_AGENTS,
  DEFAULT_FORGE,
  DEFAULT_GENERATED_PATHS,
  DEFAULT_IDENTITY_ENABLED,
  DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
  DEFAULT_IDENTITY_PR_POLICY_CHECKER_PATH,
  DEFAULT_IDENTITY_REGISTRY_PATH,
  DEFAULT_IDENTITY_SYNC,
  DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
  DEFAULT_IDLE_GUARD,
  DEFAULT_LOOP_GUARD_CORRECT_AT,
  DEFAULT_LOOP_GUARD_EXEMPT_TOOLS,
  DEFAULT_LOOP_GUARD_MESSAGES,
  DEFAULT_LOOP_GUARD_MODEL_PATTERN,
  DEFAULT_LOOP_GUARD_READ_TOOLS,
  DEFAULT_LOOP_GUARD_RETENTION_DAYS,
  DEFAULT_LOOP_GUARD_VERDICT_DIRECTORY,
  DEFAULT_LOOP_GUARD_WARN_AT,
  LOG_PREFIX,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MERGE_METHOD,
  DEFAULT_NEEDS_HUMAN_LABELS,
  DEFAULT_PRIOR_ART_HEADING,
  DEFAULT_PROTECTED_PATHS,
  DEFAULT_REQUIRE_BRANCH_PROTECTION,
  DEFAULT_WORKTREE_ROOT,
  FIRST_REPEAT_COUNT,
  FORGE_NAMES,
  HOME_DIRECTORY_PREFIX,
  LOOP_GUARD_MODEL_FLAGS,
  MERGE_METHODS,
  MIN_RETENTION_DAYS,
} from "./constants"
import type { PluginContext } from "./plugin-root"

export interface TaskOptions {
  enabled: boolean
  forge: string
  giteaHosts: string[]
  baseBranch: string
  worktreeRoot: string
  requirePlan: boolean
  requireReview: boolean
  requireCi: boolean
  requiredChecks: string[]
  requireBranchProtection: boolean
  priorArtHeading: string
  mergeMethod: string
  deleteBranchOnMerge: boolean
  protectedPaths: string[]
  repositoryProtectedPaths: Record<string, string[]>
  generatedPaths: string[]
  maxChangedLines: number
  protectTests: boolean
  needsHumanLabels: string[]
  requireCleanFinish: boolean
  deleteLocalBranchOnFinish: boolean
  autoCompact: boolean
  discussionAgents: string[]
  deterministicTruncation: boolean
  closeIssueOnFinish: boolean
  idleGuard: boolean
}

export interface ReviewersOptions {
  /** Maps an agent ID to a fallback model family when the session does not report one. */
  agents: Record<string, string>
  /** Maps a provider ID to its model family; an unmapped provider is its own family. */
  providerFamilies: Record<string, string>
}

export interface BinariesOptions {
  git: string
  gh: string
  gt: string
}

export interface CompactionCapOptions {
  enabled: boolean
  inputLimit: number
  exclude: string[]
}

export interface BackgroundShellOptions {
  enabled: boolean
  maxForegroundTimeoutMs: number
  minimumSleepSeconds: number
}

export interface LoopGuardOptions {
  enabled: boolean
  modelPattern: RegExp
  observeOnly: boolean
  readDeduplication: { enabled: boolean; tools: ReadonlySet<string> }
  repeatDetection: {
    enabled: boolean
    warnAt: number
    correctAt: number
    exemptTools: ReadonlySet<string>
  }
  messages: { unchangedRead: string; repeatWarning: string; repeatCorrection: string }
  verdictLog: { enabled: boolean; directory: string; retentionDays: number }
}

export interface GuardsOptions {
  compactionCap: CompactionCapOptions
  backgroundShell: BackgroundShellOptions
  loopGuard: LoopGuardOptions
}

export interface CodingRulesOptions {
  enabled: boolean
}

export interface IdentityOptions {
  enabled: boolean
  registryPath: string
  workspaceLayoutPath: string
  ingressRoutesPath: string
  prPolicyCheckerPath: string
  sync: boolean
}
/** Options owned by the otti-agents plugin: task groups, guards, reviewers, and binaries. */
export interface AgentsOptions {
  task: TaskOptions
  guards: GuardsOptions
  codingRules: CodingRulesOptions
  reviewers: ReviewersOptions
  binaries: BinariesOptions
}

/**
 * Options owned by the otti-identity plugin. The task section is parsed here
 * too because the identity wrappers carry the merge policy derived from it.
 */
export interface IdentityPluginOptions {
  identity: IdentityOptions
  task: TaskOptions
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

function parseTaskOptions(raw: unknown): TaskOptions {
  const options = readRecord(raw, "task")
  const forge = readString(options.forge, "task.forge", DEFAULT_FORGE)
  if (!FORGE_NAMES.includes(forge as (typeof FORGE_NAMES)[number])) {
    throw new InvalidOptionsError(`task.forge must be one of ${FORGE_NAMES.join(", ")}`)
  }
  const mergeMethod = readString(options.mergeMethod, "task.mergeMethod", DEFAULT_MERGE_METHOD)
  if (!MERGE_METHODS.includes(mergeMethod as (typeof MERGE_METHODS)[number])) {
    throw new InvalidOptionsError(`task.mergeMethod must be one of ${MERGE_METHODS.join(", ")}`)
  }
  const parsed = {
    enabled: readBoolean(options.enabled, "task.enabled", true),
    forge,
    giteaHosts: readStringArray(options.giteaHosts, "task.giteaHosts", []),
    baseBranch: readString(options.baseBranch, "task.baseBranch", DEFAULT_BASE_BRANCH),
    worktreeRoot: readString(options.worktreeRoot, "task.worktreeRoot", DEFAULT_WORKTREE_ROOT),
    requirePlan: readBoolean(options.requirePlan, "task.requirePlan", true),
    requireReview: readBoolean(options.requireReview, "task.requireReview", true),
    requireCi: readBoolean(options.requireCi, "task.requireCi", true),
    requiredChecks: readStringArray(options.requiredChecks, "task.requiredChecks", []),
    requireBranchProtection: readBoolean(
      options.requireBranchProtection,
      "task.requireBranchProtection",
      DEFAULT_REQUIRE_BRANCH_PROTECTION,
    ),
    priorArtHeading: readString(
      options.priorArtHeading,
      "task.priorArtHeading",
      DEFAULT_PRIOR_ART_HEADING,
    ),
    mergeMethod,
    deleteBranchOnMerge: readBoolean(options.deleteBranchOnMerge, "task.deleteBranchOnMerge", false),
    protectedPaths: readStringArray(options.protectedPaths, "task.protectedPaths", DEFAULT_PROTECTED_PATHS),
    repositoryProtectedPaths: readStringListMap(
      options.repositoryProtectedPaths,
      "task.repositoryProtectedPaths",
    ),
    generatedPaths: readStringArray(options.generatedPaths, "task.generatedPaths", DEFAULT_GENERATED_PATHS),
    maxChangedLines: readInteger(
      options.maxChangedLines,
      "task.maxChangedLines",
      DEFAULT_MAX_CHANGED_LINES,
      1,
    ),
    protectTests: readBoolean(options.protectTests, "task.protectTests", true),
    needsHumanLabels: readStringArray(
      options.needsHumanLabels,
      "task.needsHumanLabels",
      DEFAULT_NEEDS_HUMAN_LABELS,
    ),
    requireCleanFinish: readBoolean(options.requireCleanFinish, "task.requireCleanFinish", true),
    deleteLocalBranchOnFinish: readBoolean(
      options.deleteLocalBranchOnFinish,
      "task.deleteLocalBranchOnFinish",
      true,
    ),
    autoCompact: readBoolean(options.autoCompact, "task.autoCompact", false),
    discussionAgents: readStringArray(
      options.discussionAgents,
      "task.discussionAgents",
      DEFAULT_DISCUSSION_AGENTS,
    ),
    deterministicTruncation: readBoolean(
      options.deterministicTruncation,
      "task.deterministicTruncation",
      DEFAULT_DETERMINISTIC_TRUNCATION,
    ),
    closeIssueOnFinish: readBoolean(
      options.closeIssueOnFinish,
      "task.closeIssueOnFinish",
      DEFAULT_CLOSE_ISSUE_ON_FINISH,
    ),
    idleGuard: readBoolean(options.idleGuard, "task.idleGuard", DEFAULT_IDLE_GUARD),
  }
  rejectUnknownOptionKeys(options, parsed, "task")
  return parsed
}

function parseReviewersOptions(raw: unknown): ReviewersOptions {
  const options = readRecord(raw, "reviewers")
  const parsed = {
    agents: readStringMap(options.agents, "reviewers.agents"),
    providerFamilies: readStringMap(options.providerFamilies, "reviewers.providerFamilies"),
  }
  rejectUnknownOptionKeys(options, parsed, "reviewers")
  return parsed
}

function parseBinariesOptions(raw: unknown): BinariesOptions {
  const options = readRecord(raw, "binaries")
  const parsed = {
    git: readString(options.git, "binaries.git", DEFAULT_BINARIES.git),
    gh: readString(options.gh, "binaries.gh", DEFAULT_BINARIES.gh),
    gt: readString(options.gt, "binaries.gt", DEFAULT_BINARIES.gt),
  }
  rejectUnknownOptionKeys(options, parsed, "binaries")
  return parsed
}

function parseCompactionCapOptions(raw: unknown): CompactionCapOptions {
  const options = readRecord(raw, "guards.compactionCap")
  const parsed = {
    enabled: readBoolean(options.enabled, "guards.compactionCap.enabled", true),
    inputLimit: readInteger(
      options.inputLimit,
      "guards.compactionCap.inputLimit",
      DEFAULT_COMPACTION_INPUT_LIMIT,
      1,
    ),
    exclude: readStringArray(options.exclude, "guards.compactionCap.exclude", []),
  }
  rejectUnknownOptionKeys(options, parsed, "guards.compactionCap")
  return parsed
}

function parseBackgroundShellOptions(raw: unknown): BackgroundShellOptions {
  const options = readRecord(raw, "guards.backgroundShell")
  const parsed = {
    enabled: readBoolean(options.enabled, "guards.backgroundShell.enabled", true),
    maxForegroundTimeoutMs: readInteger(
      options.maxForegroundTimeoutMs,
      "guards.backgroundShell.maxForegroundTimeoutMs",
      DEFAULT_BACKGROUND_MAX_FOREGROUND_TIMEOUT_MS,
      1,
    ),
    minimumSleepSeconds: readInteger(
      options.minimumSleepSeconds,
      "guards.backgroundShell.minimumSleepSeconds",
      DEFAULT_BACKGROUND_MINIMUM_SLEEP_SECONDS,
      1,
    ),
  }
  rejectUnknownOptionKeys(options, parsed, "guards.backgroundShell")
  return parsed
}

function parseLoopGuardOptions(raw: unknown): LoopGuardOptions {
  const options = readRecord(raw, "guards.loopGuard")
  const read = readRecord(options.readDeduplication, "guards.loopGuard.readDeduplication")
  const repeat = readRecord(options.repeatDetection, "guards.loopGuard.repeatDetection")
  const messages = readRecord(options.messages, "guards.loopGuard.messages")
  const log = readRecord(options.verdictLog, "guards.loopGuard.verdictLog")
  const warnAt = readInteger(
    repeat.warnAt,
    "guards.loopGuard.repeatDetection.warnAt",
    DEFAULT_LOOP_GUARD_WARN_AT,
    FIRST_REPEAT_COUNT,
  )
  const correctAt = readInteger(
    repeat.correctAt,
    "guards.loopGuard.repeatDetection.correctAt",
    DEFAULT_LOOP_GUARD_CORRECT_AT,
    FIRST_REPEAT_COUNT,
  )
  if (correctAt < warnAt) {
    throw new InvalidOptionsError("guards.loopGuard.repeatDetection.correctAt must not be below warnAt")
  }
  const parsed = {
    enabled: readBoolean(options.enabled, "guards.loopGuard.enabled", true),
    modelPattern: readRegex(
      options.modelPattern,
      "guards.loopGuard.modelPattern",
      DEFAULT_LOOP_GUARD_MODEL_PATTERN,
      LOOP_GUARD_MODEL_FLAGS,
    ),
    observeOnly: readBoolean(options.observeOnly, "guards.loopGuard.observeOnly", false),
    readDeduplication: {
      enabled: readBoolean(read.enabled, "guards.loopGuard.readDeduplication.enabled", true),
      tools: new Set(
        readStringArray(read.tools, "guards.loopGuard.readDeduplication.tools", DEFAULT_LOOP_GUARD_READ_TOOLS),
      ),
    },
    repeatDetection: {
      enabled: readBoolean(repeat.enabled, "guards.loopGuard.repeatDetection.enabled", true),
      warnAt,
      correctAt,
      exemptTools: new Set(
        readStringArray(
          repeat.exemptTools,
          "guards.loopGuard.repeatDetection.exemptTools",
          DEFAULT_LOOP_GUARD_EXEMPT_TOOLS,
        ),
      ),
    },
    messages: {
      unchangedRead: readString(
        messages.unchangedRead,
        "guards.loopGuard.messages.unchangedRead",
        DEFAULT_LOOP_GUARD_MESSAGES.unchangedRead,
      ),
      repeatWarning: readString(
        messages.repeatWarning,
        "guards.loopGuard.messages.repeatWarning",
        DEFAULT_LOOP_GUARD_MESSAGES.repeatWarning,
      ),
      repeatCorrection: readString(
        messages.repeatCorrection,
        "guards.loopGuard.messages.repeatCorrection",
        DEFAULT_LOOP_GUARD_MESSAGES.repeatCorrection,
      ),
    },
    verdictLog: {
      enabled: readBoolean(log.enabled, "guards.loopGuard.verdictLog.enabled", false),
      directory: expandHomeDirectory(
        readString(
          log.directory,
          "guards.loopGuard.verdictLog.directory",
          DEFAULT_LOOP_GUARD_VERDICT_DIRECTORY,
        ),
      ),
      retentionDays: readInteger(
        log.retentionDays,
        "guards.loopGuard.verdictLog.retentionDays",
        DEFAULT_LOOP_GUARD_RETENTION_DAYS,
        MIN_RETENTION_DAYS,
      ),
    },
  }
  rejectUnknownOptionKeys(options, parsed, "guards.loopGuard")
  rejectUnknownOptionKeys(read, parsed.readDeduplication, "guards.loopGuard.readDeduplication")
  rejectUnknownOptionKeys(repeat, parsed.repeatDetection, "guards.loopGuard.repeatDetection")
  rejectUnknownOptionKeys(messages, parsed.messages, "guards.loopGuard.messages")
  rejectUnknownOptionKeys(log, parsed.verdictLog, "guards.loopGuard.verdictLog")
  return parsed
}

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
    prPolicyCheckerPath: expandHomeDirectory(
      readString(
        options.prPolicyCheckerPath,
        "identity.prPolicyCheckerPath",
        DEFAULT_IDENTITY_PR_POLICY_CHECKER_PATH,
      ),
    ),
    sync: readBoolean(options.sync, "identity.sync", DEFAULT_IDENTITY_SYNC),
  }
  rejectUnknownOptionKeys(options, parsed, "identity")
  return parsed
}
function parseGuardsOptions(raw: unknown): GuardsOptions {
  const options = readRecord(raw, "guards")
  const parsed = {
    compactionCap: parseCompactionCapOptions(options.compactionCap),
    backgroundShell: parseBackgroundShellOptions(options.backgroundShell),
    loopGuard: parseLoopGuardOptions(options.loopGuard),
  }
  rejectUnknownOptionKeys(options, parsed, "guards")
  return parsed
}

/** Validates the otti-agents plugin options and fills every default. */
export function parseAgentsOptions(raw: unknown): AgentsOptions {
  const options = readRecord(raw, "options")
  const codingRules = readRecord(options.codingRules, "codingRules")
  const parsed = {
    task: parseTaskOptions(options.task),
    guards: parseGuardsOptions(options.guards),
    codingRules: { enabled: readBoolean(codingRules.enabled, "codingRules.enabled", true) },
    reviewers: parseReviewersOptions(options.reviewers),
    binaries: parseBinariesOptions(options.binaries),
  }
  rejectUnknownOptionKeys(options, parsed, "options")
  rejectUnknownOptionKeys(codingRules, parsed.codingRules, "codingRules")
  return parsed
}

/** Validates the otti-identity plugin options and fills every default. */
export function parseIdentityPluginOptions(raw: unknown): IdentityPluginOptions {
  const options = readRecord(raw, "options")
  const parsed = {
    identity: parseIdentityOptions(options.identity),
    task: parseTaskOptions(options.task),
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
