import { MODEL_REFERENCE_SEPARATOR } from "../constants"
import type { CompactionCapOptions } from "../options"

/** The limit fields of a model catalog entry that the compaction cap reads and lowers. */
export interface ModelLimitDraft {
  limit: { context?: number; input?: number }
}

/** The model fields the compaction cap needs. */
export interface ModelDraft extends ModelLimitDraft {
  providerID: string
  id: string
}

/** Returns the window OpenCode compacts against: the input limit, capped at the context limit. */
export function getEffectiveWindow(limit: ModelLimitDraft["limit"]): number {
  return Math.min(limit.input ?? Infinity, limit.context ?? Infinity)
}

/** Returns the `providerID/modelID` reference used in the exclude list. */
export function getModelReference(model: Pick<ModelDraft, "providerID" | "id">): string {
  return `${model.providerID}${MODEL_REFERENCE_SEPARATOR}${model.id}`
}

/** Reports whether this model's input window should be lowered to the configured cap. */
export function shouldCapModel(
  model: ModelDraft,
  options: CompactionCapOptions,
  excluded: ReadonlySet<string>,
): boolean {
  if (!options.enabled) return false
  if (excluded.has(getModelReference(model))) return false
  return getEffectiveWindow(model.limit) > options.inputLimit
}
