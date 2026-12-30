import { Plugin } from "@opencode/plugin"
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { createBunCommandRunner } from "./command"
import {
  DEFAULT_MAX_IDLE_NUDGES,
  DIRECT_FORGE_MERGE_DENIAL,
  FORGE_LOCAL,
  IDLE_NUDGE_DESCRIPTION,
  INSTRUCTION_ENTRY_KEY,
  LOG_PREFIX,
  MANUAL_COMMAND_ARG_OFF,
  MANUAL_COMMAND_ARG_ON,
  MANUAL_COMMAND_ARG_STATUS,
  MANUAL_COMMAND_DESCRIPTION,
  MANUAL_COMMAND_NAME,
  MODEL_REFERENCE_SEPARATOR,
  NOTE_SEPARATOR,
  PERMISSION_ACTION_EDIT,
  PERMISSION_ACTION_SHELL,
  PERMISSION_EFFECT_DENY,
  PERMISSION_EVALUATE_HOOK,
  PLUGIN_ROOT_ENV,
  SESSION_COMPACTION_HOOK,
  SESSION_CONTEXT_HOOK,
  SESSION_IDLE_HOOK,
  SESSION_PROMPT_HOOK,
  SHELL_CREATE_BEFORE_HOOK,
  SHELL_TOOL,
  STAGE_FINISHED,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  TOOL_EXECUTE_AFTER_HOOK,
  TOOL_EXECUTE_BEFORE_HOOK,
} from "./constants"
import { moveToBackground } from "./guards/background"
import { shouldCapModel, type ModelDraft } from "./guards/compaction-cap"
import { containsDirectForgeMerge } from "./guards/direct-merge"
import { isGuardedModel, reviewRequest, type RequestMessage } from "./guards/loop-guard/request"
import { VerdictLog } from "./guards/loop-guard/verdict-log"
import { getWrapperDirectory } from "./identity/config"
import {
  applyIdentityShellEnvironment,
  createIdentityCommandEnvironment,
  getIdentityEnvironmentValues,
  getIdentityWorkspaceRoot,
  getWrapperNames,
  isMainCheckout,
  WorkspaceSync,
} from "./identity/runtime"
import {
  InvalidOptionsError,
  expandHomeDirectory,
  parseOptions,
  type CompactionCapOptions,
  type HarnessOptions,
  type LoopGuardOptions,
} from "./options"
import { getModelFamily, getEditDenial, isEditTool } from "./task/policy"
import { createForge } from "./task/forge"
import {
  formatRootInstruction,
  formatSubagentBrief,
  formatTruncationContext,
  getPluginRoot,
  loadCodingRulesInstructions,
  resolveSubagentRole,
  type ReviewerCandidate,
} from "./task/instructions"
import { TaskService, isDiscussionAgent } from "./task/service"
import { TaskStore, type ResolvedTask } from "./task/store"
import { registerTaskTools, type TaskToolEditor } from "./task/tools"

/** The OpenCode plugin context type for the promise API. */
type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

function registerCompactionCap(ctx: PluginContext, options: CompactionCapOptions): Promise<unknown> {
  if (!options.enabled) return Promise.resolve()
  const excluded = new Set(options.exclude)
  return ctx.model.transform((editor) => {
    for (const model of editor.list()) {
      const draft = model as unknown as ModelDraft
      if (!shouldCapModel(draft, options, excluded)) continue
      editor.update(draft.providerID, draft.id, (entry) => {
        entry.limit.input = options.inputLimit
      })
    }
  })
}

function registerBackgroundShell(ctx: PluginContext, options: HarnessOptions["guards"]["backgroundShell"]): Promise<unknown> {
  if (!options.enabled) return Promise.resolve()
  return ctx.tool.hook(TOOL_EXECUTE_BEFORE_HOOK, (event) => {
    if (event.tool !== SHELL_TOOL) return
    const backgroundedInput = moveToBackground(event.input, options)
    if (backgroundedInput === undefined) return
    event.input = backgroundedInput
  })
}

function createVerdictLog(options: LoopGuardOptions): VerdictLog | undefined {
  if (!options.verdictLog.enabled) return undefined
  const log = new VerdictLog(options.verdictLog.directory, options.verdictLog.retentionDays)
  try {
    log.removeExpired()
  } catch (error) {
    // Cleanup is housekeeping; failing it must not leave sessions unguarded.
    console.warn(`${LOG_PREFIX} verdict log cleanup failed (${(error as Error).message})`)
  }
  return log
}

function registerLoopGuard(ctx: PluginContext, options: LoopGuardOptions): Promise<unknown> {
  if (!options.enabled) return Promise.resolve()
  const log = createVerdictLog(options)
  return ctx.session.hook(SESSION_CONTEXT_HOOK, (event) => {
    const { providerID, id } = event.model
    if (!isGuardedModel(options, providerID, id)) return
    const verdicts = reviewRequest(event.messages as unknown as RequestMessage[], options)
    if (log === undefined) return
    try {
      log.write(event.sessionID, `${providerID}${MODEL_REFERENCE_SEPARATOR}${id}`, verdicts)
    } catch (error) {
      // Logging is for measurement only; a full disk must not stop the session.
      console.warn(`${LOG_PREFIX} verdict log write failed (${(error as Error).message})`)
    }
  })
}

async function getParentSessionID(
  ctx: PluginContext,
  sessionID: string,
): Promise<string | undefined> {
  try {
    const session = await ctx.session.get({ sessionID: sessionID as never })
    return typeof session.parentID === "string" && session.parentID.length > 0
      ? session.parentID
      : undefined
  } catch (error) {
    throw new Error(
      `failed to look up parent session for ${sessionID}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

/** Reads the agent name for a session; lookup failures propagate like parent-session failures. */
async function getSessionAgent(ctx: PluginContext, sessionID: string): Promise<string> {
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

/** Builds reviewer candidates from the configured reviewer-agent families, possibly empty. */
function buildReviewerCandidates(options: HarnessOptions): ReviewerCandidate[] {
  return Object.entries(options.reviewers.agents).map(([id, family]) => ({ id, family }))
}

/** Whether manual oversight is on: the session override first, then the recorded task state. */
async function isManualModeEnabled(
  store: TaskStore,
  fallbackSessionID: string,
  resolved: ResolvedTask,
): Promise<boolean> {
  const stored = await store.loadManualMode(resolved.sessionID ?? fallbackSessionID)
  return stored ?? resolved.state.manualMode ?? false
}

async function syncSessionInstruction(
  ctx: PluginContext,
  options: HarnessOptions,
  store: TaskStore,
  sessionID: string,
  getCodingRules: () => string,
): Promise<void> {
  const parentBySessionID = new Map<string, Promise<string | undefined>>()
  const lookupParentSessionID = (id: string): Promise<string | undefined> => {
    const cached = parentBySessionID.get(id)
    if (cached !== undefined) return cached
    const lookup = getParentSessionID(ctx, id)
    parentBySessionID.set(id, lookup)
    return lookup
  }
  const resolved = await store.resolve(sessionID, lookupParentSessionID)
  if (!resolved) return
  const state = resolved.state
  const session = { sessionID: sessionID as never, key: INSTRUCTION_ENTRY_KEY }
  if (state.stage === STAGE_FINISHED) {
    await ctx.session.instructions.entry.remove(session)
    return
  }
  const agent = await getSessionAgent(ctx, sessionID)
  const parentID = await lookupParentSessionID(sessionID)
  const role = parentID ? resolveSubagentRole(agent, options.reviewers.agents) : undefined
  let value: string
  if (role) {
    value = formatSubagentBrief(role, state)
    if (options.codingRules.enabled && role !== SUBAGENT_ROLE_ERRAND_RUNNER) {
      value += NOTE_SEPARATOR + getCodingRules()
    }
  } else {
    const isDiscussionMode = isDiscussionAgent(agent, options.task.discussionAgents)
    const manualMode = await isManualModeEnabled(store, sessionID, resolved)
    value = formatRootInstruction({
      state,
      agent,
      isDiscussionMode,
      manualMode,
      reviewers: buildReviewerCandidates(options),
    })
    if (!isDiscussionMode && options.codingRules.enabled) {
      value += NOTE_SEPARATOR + getCodingRules()
    }
  }
  await ctx.session.instructions.entry.put({ ...session, value })
}

async function getSessionFamily(
  ctx: PluginContext,
  options: HarnessOptions,
  sessionID: string,
): Promise<string | undefined> {
  const session = await ctx.session.get({ sessionID: sessionID as never })
  if (!session.model) return undefined
  return getModelFamily(session.model.providerID, options.reviewers.providerFamilies)
}

async function registerTaskWorkflow(
  ctx: PluginContext,
  options: HarnessOptions,
  identityEnvironment?: Record<string, string>,
): Promise<void> {
  if (!options.task.enabled) return
  const store = new TaskStore(ctx.storage)
  const runner = createBunCommandRunner(identityEnvironment)
  let codingRulesCache: string | undefined
  let codingRulesUnavailable = false
  const getCodingRules = (): string => {
    if (codingRulesCache !== undefined) return codingRulesCache
    if (codingRulesUnavailable) return ""
    try {
      codingRulesCache = loadCodingRulesInstructions()
    } catch (error) {
      // Bundled assets ship with the package; warn once and continue without the injected
      // rules instead of failing every prompt in the session.
      codingRulesUnavailable = true
      console.warn(
        `${LOG_PREFIX} bundled coding rules unavailable (${error instanceof Error ? error.message : String(error)}); continuing without them`,
      )
      return ""
    }
    return codingRulesCache
  }
  const service = new TaskService({
    options,
    runner,
    store,
    workspaceRoot: ctx.location.directory,
    getSessionFamily: (sessionID) => getSessionFamily(ctx, options, sessionID),
    getParentSessionID: (sessionID) => getParentSessionID(ctx, sessionID),
    compactSession: async (sessionID) => {
      await ctx.session.compact({ sessionID: sessionID as never })
    },
  })

  await ctx.tool.transform((editor) => {
    registerTaskTools(editor as unknown as TaskToolEditor, service, (context) =>
      syncSessionInstruction(ctx, options, store, context.sessionID, getCodingRules),
    )
  })

  await ctx.command.transform((editor) => {
    editor.add({
      name: MANUAL_COMMAND_NAME,
      description: MANUAL_COMMAND_DESCRIPTION,
      execute: async (invocation) => {
        const arg = invocation.prompt.text.trim().toLowerCase()
        let report: string
        switch (arg) {
          case MANUAL_COMMAND_ARG_ON:
            report = await service.setManualMode(true, invocation.sessionID)
            break
          case MANUAL_COMMAND_ARG_OFF:
            report = await service.setManualMode(false, invocation.sessionID)
            break
          case MANUAL_COMMAND_ARG_STATUS:
            report = `Manual oversight mode is ${(await service.isManualMode(invocation.sessionID)) ? "on" : "off"}.`
            break
          case "":
            report = await service.setManualMode(
              !(await service.isManualMode(invocation.sessionID)),
              invocation.sessionID,
            )
            break
          default:
            report =
              `Unknown argument "${arg}" for /manual; usage: /manual [on|off|status] with no argument to toggle. ` +
              `Manual oversight mode is currently ${(await service.isManualMode(invocation.sessionID)) ? "on" : "off"}.`
            break
        }
        await ctx.session.synthetic({ sessionID: invocation.sessionID, text: report })
        await syncSessionInstruction(ctx, options, store, invocation.sessionID, getCodingRules)
      },
    })
  })

  if (options.task.deterministicTruncation) {
    await ctx.session.hook(SESSION_COMPACTION_HOOK, async (event) => {
      const resolved = await store.resolve(event.sessionID, (id) => getParentSessionID(ctx, id))
      if (!resolved || resolved.state.stage === STAGE_FINISHED) return
      const state = resolved.state
      let liveIssue: { title: string; body: string } | undefined
      if (state.issueForge !== FORGE_LOCAL) {
        try {
          liveIssue = await createForge(state.issueForge, runner).viewIssue(state.taskRef, {
            cwd: state.issueCwd,
            binaries: options.binaries,
          })
        } catch {
          // The stored task state is the durable fallback when the live issue cannot be read.
          liveIssue = undefined
        }
      }
      event.result = { summary: formatTruncationContext(state, liveIssue) }
    })
  }

  const idleNudges = new Map<string, number>()
  if (options.task.idleGuard) {
    await ctx.session.hook(SESSION_IDLE_HOOK, async (event) => {
      if (event.background.length > 0) return
      const resolved = await store.resolve(event.sessionID, (id) => getParentSessionID(ctx, id))
      if (!resolved || resolved.state.stage === STAGE_FINISHED) return
      // Only the root build session gets nudged: discussion is read-only and subagents inherit the root task.
      if (await getParentSessionID(ctx, event.sessionID)) return
      const agent = await getSessionAgent(ctx, event.sessionID)
      if (isDiscussionAgent(agent, options.task.discussionAgents)) return
      const nudges = idleNudges.get(event.sessionID) ?? 0
      if (nudges >= DEFAULT_MAX_IDLE_NUDGES) return
      idleNudges.set(event.sessionID, nudges + 1)
      const state = resolved.state
      const manualMode = await isManualModeEnabled(store, event.sessionID, resolved)
      await ctx.session.synthetic({
        sessionID: event.sessionID,
        text: formatRootInstruction({
          state,
          agent,
          isDiscussionMode: false,
          manualMode,
          reviewers: buildReviewerCandidates(options),
        }),
        description: IDLE_NUDGE_DESCRIPTION,
      })
    })
  }

  await ctx.permission.hook(PERMISSION_EVALUATE_HOOK, async (event) => {
    if (event.action === PERMISSION_ACTION_EDIT) {
      const resolved = await store.resolve(event.sessionID, (id) => getParentSessionID(ctx, id))
      const denial = getEditDenial({
        state: resolved?.state,
        resources: event.resources,
        locationDirectory: ctx.location.directory,
      })
      if (denial === undefined) return
      event.effect = PERMISSION_EFFECT_DENY
      event.message = denial
      return
    }
    if (event.action !== PERMISSION_ACTION_SHELL) return
    if (!event.resources.some((resource) => containsDirectForgeMerge(resource))) return
    event.effect = PERMISSION_EFFECT_DENY
    event.message = DIRECT_FORGE_MERGE_DENIAL
  })

  await ctx.tool.hook(TOOL_EXECUTE_AFTER_HOOK, async (event) => {
    idleNudges.delete(event.sessionID)
    if (event.status !== "completed" || !isEditTool(event.tool)) return
    await service.invalidateApprovalOnEdit(event.sessionID)
  })

  await ctx.session.hook(SESSION_PROMPT_HOOK, async (event) => {
    idleNudges.delete(event.sessionID)
    await syncSessionInstruction(ctx, options, store, event.sessionID, getCodingRules)
  })
}

// Package root locates the installed plugin's identity entry points for wrappers.
// Workspace paths never derive from module location: they come from options/env.
async function registerIdentity(
  ctx: PluginContext,
  options: HarnessOptions,
  pluginRoot: string,
): Promise<Record<string, string> | undefined> {
  if (!options.identity.enabled) return undefined
  const workspace = getIdentityWorkspaceRoot(ctx.location.directory, options.identity.registryPath)
  const registryPath = resolve(workspace, expandHomeDirectory(options.identity.registryPath))
  const bin = getWrapperDirectory(registryPath)
  if (!existsSync(bin) || !existsSync(registryPath)) return undefined
  const environment = getIdentityEnvironmentValues(
    options.identity,
    options.task,
    registryPath,
    bin,
    workspace,
    pluginRoot,
  )
  const sync = options.identity.sync && isMainCheckout(workspace)
    ? new WorkspaceSync(workspace, bin, environment)
    : undefined
  if (sync) sync.start()
  await ctx.tool.hook(TOOL_EXECUTE_BEFORE_HOOK, () => {
    sync?.start()
  })
  const wrapperNames = getWrapperNames(bin)
  await ctx.shell.hook(SHELL_CREATE_BEFORE_HOOK, (event) => {
    applyIdentityShellEnvironment(event.env, bin, wrapperNames, environment)
  })
  return createIdentityCommandEnvironment(environment, bin, wrapperNames)
}

function loadOptions(ctx: PluginContext): HarnessOptions | undefined {
  try {
    return parseOptions(ctx.options)
  } catch (error) {
    if (error instanceof InvalidOptionsError) {
      console.warn(`${LOG_PREFIX} invalid options (${error.message}); plugin inactive`)
      return undefined
    }
    throw error
  }
}

export default Plugin.define({
  id: "otti-harness",
  async setup(ctx) {
    const options = loadOptions(ctx)
    if (!options) return
    await registerCompactionCap(ctx, options.guards.compactionCap)
    await registerBackgroundShell(ctx, options.guards.backgroundShell)
    await registerLoopGuard(ctx, options.guards.loopGuard)
    const identityEnvironment = await registerIdentity(ctx, options, getPluginRoot())
    await registerTaskWorkflow(ctx, options, identityEnvironment)
  },
})
