import {
  LOG_PREFIX,
  MODEL_REFERENCE_SEPARATOR,
  SESSION_CONTEXT_HOOK,
  SHELL_TOOL,
  TOOL_EXECUTE_BEFORE_HOOK,
} from "../constants"
import type { CompactionCapOptions, GuardsOptions, LoopGuardOptions } from "../options"
import { moveToBackground } from "./background"
import { shouldCapModel, type ModelDraft } from "./compaction-cap"
import { isGuardedModel, reviewRequest, type RequestMessage } from "./loop-guard/request"
import { VerdictLog } from "./loop-guard/verdict-log"
import type { PluginContext } from "../plugin-root"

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

function registerBackgroundShell(ctx: PluginContext, options: GuardsOptions["backgroundShell"]): Promise<unknown> {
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


/** Registers every shared guard hook (compaction cap, background shell, loop guard). */
export async function registerGuards(ctx: PluginContext, guards: GuardsOptions): Promise<void> {
  await registerCompactionCap(ctx, guards.compactionCap)
  await registerBackgroundShell(ctx, guards.backgroundShell)
  await registerLoopGuard(ctx, guards.loopGuard)
}
