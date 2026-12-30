import { Plugin, type Skill } from "@opencode/plugin"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildCodingRulesSkill,
  buildTaskSkill,
  type SkillRegistration,
} from "./coding-rules"
import { createBunCommandRunner } from "./command"
import {
  DIRECT_FORGE_MERGE_DENIAL,
  INSTRUCTION_ENTRY_KEY,
  LOG_PREFIX,
  PLUGIN_ROOT_ENV,
  MODEL_REFERENCE_SEPARATOR,
  PERMISSION_ACTION_EDIT,
  PERMISSION_ACTION_SHELL,
  PERMISSION_EFFECT_DENY,
  PERMISSION_EVALUATE_HOOK,
  SESSION_CONTEXT_HOOK,
  SESSION_PROMPT_HOOK,
  SHELL_CREATE_BEFORE_HOOK,
  SHELL_TOOL,
  STAGE_FINISHED,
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
import { TaskService, formatInstructionEntry } from "./task/service"
import { TaskStore } from "./task/store"
import { registerTaskTools, type TaskToolEditor } from "./task/tools"

/** The OpenCode plugin context type for the promise API. */
type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

function registerSkill(ctx: PluginContext, skill: SkillRegistration): Promise<unknown> {
  return ctx.skill.transform((editor) => {
    editor.add(skill as unknown as Skill.Info)
  })
}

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

async function syncSessionInstruction(
  ctx: PluginContext,
  store: TaskStore,
  sessionID: string,
): Promise<void> {
  const resolved = await store.resolve(sessionID, (id) => getParentSessionID(ctx, id))
  if (!resolved) return
  const state = resolved.state
  const session = { sessionID: sessionID as never, key: INSTRUCTION_ENTRY_KEY }
  if (state.stage === STAGE_FINISHED) {
    await ctx.session.instructions.entry.remove(session)
    return
  }
  await ctx.session.instructions.entry.put({ ...session, value: formatInstructionEntry(state) })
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
  await registerSkill(ctx, buildTaskSkill())
  const store = new TaskStore(ctx.storage)
  const service = new TaskService({
    options,
    runner: createBunCommandRunner(identityEnvironment),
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
      syncSessionInstruction(ctx, store, context.sessionID),
    )
  })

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
    if (event.status !== "completed" || !isEditTool(event.tool)) return
    await service.invalidateApprovalOnEdit(event.sessionID)
  })

  await ctx.session.hook(SESSION_PROMPT_HOOK, async (event) => {
    await syncSessionInstruction(ctx, store, event.sessionID)
  })
}

// Package root locates the installed plugin's identity entry points for wrappers.
// Workspace paths never derive from module location: they come from options/env.
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

async function registerIdentity(
  ctx: PluginContext,
  options: HarnessOptions,
  pluginRoot: string,
): Promise<Record<string, string> | undefined> {
  if (!options.identity.enabled) return undefined
  const workspace = ctx.location.directory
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
    if (options.codingRules.enabled) await registerSkill(ctx, buildCodingRulesSkill())
    await registerCompactionCap(ctx, options.guards.compactionCap)
    await registerBackgroundShell(ctx, options.guards.backgroundShell)
    await registerLoopGuard(ctx, options.guards.loopGuard)
    const identityEnvironment = await registerIdentity(ctx, options, PLUGIN_ROOT)
    await registerTaskWorkflow(ctx, options, identityEnvironment)
  },
})
