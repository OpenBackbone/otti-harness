import {
  CONTENT_RESULT_TYPE,
  ERROR_RESULT_TYPE,
  KEY_SEPARATOR,
  MODEL_REFERENCE_SEPARATOR,
  NOTE_SEPARATOR,
  TEXT_CONTENT_TYPE,
  TEXT_RESULT_TYPE,
  TOOL_CALL_PART_TYPE,
  TOOL_MESSAGE_ROLE,
  TOOL_RESULT_PART_TYPE,
} from "../../constants"
import type { LoopGuardOptions } from "../../options"
import { formatMessage, getFingerprint } from "./fingerprint"

/** A tool result value as the model request carries it. */
export type ToolResultValue = { readonly type: string; readonly value: unknown }

/** The fields of a model request message part the guard reads; other fields are carried over unchanged. */
export type RequestPart = {
  readonly type: string
  readonly id?: string
  readonly name?: string
  readonly input?: unknown
  readonly result?: ToolResultValue
}

/** The fields of a model request message the guard reads. */
export type RequestMessage = { readonly role: string; readonly content: string | readonly RequestPart[] }

/** How strongly the model is told that a call keeps returning the same result. */
export enum RepeatLevel {
  None = "none",
  Warn = "warn",
  Correct = "correct",
}

/** What the guard decided about one tool result in a request. */
export type Verdict = {
  callID: string
  tool: string
  /** Identical calls in a row, with no other tool result between them, that returned the identical result. */
  streak: number
  /** A text-only read whose identical copy is earlier in the same request, so a pointer can replace it. */
  duplicateRead: boolean
  repeat: RepeatLevel
  /** Whether the result is a failure, so wasted failing calls can be measured apart from repeated successes. */
  failed: boolean
  /** False in observe-only mode: the verdict is logged but the request is left alone. */
  enforced: boolean
  /** Whether the request was changed: a pointer, or a note the result's type can carry. */
  changed: boolean
}

/** How one tool result relates to the results before it in the same request. */
type Sighting = { seen: boolean; streak: number }

/** An error result's value, as OpenCode builds it. */
type ErrorValue = { readonly error?: { readonly message?: unknown } }

/**
 * Follows one request's tool results in order: which results already appeared, and how many identical ones came in a
 * row with no other result between them.
 */
class ResultTracker {
  private readonly seen = new Set<string>()
  private previousKey?: string
  private streak = 0

  /** Records the next tool result by its key, or undefined for a result that breaks any run (an exempt tool). */
  record(key: string | undefined): Sighting {
    this.streak = key !== undefined && key === this.previousKey ? this.streak + 1 : 1
    this.previousKey = key
    if (key === undefined) return { seen: false, streak: this.streak }
    const seen = this.seen.has(key)
    this.seen.add(key)
    return { seen, streak: this.streak }
  }
}

/** Whether requests to this model are guarded. */
export function isGuardedModel(options: LoopGuardOptions, providerID: string, modelID: string): boolean {
  return options.enabled && options.modelPattern.test(`${providerID}${MODEL_REFERENCE_SEPARATOR}${modelID}`)
}

/** Whether a result is text only, so a pointer replaces it without dropping images, files or a failure. */
function isTextOnlyResult(result: ToolResultValue): boolean {
  switch (result.type) {
    case TEXT_RESULT_TYPE:
      return true
    case CONTENT_RESULT_TYPE:
      return (
        Array.isArray(result.value) &&
        result.value.every((item: { type?: unknown }) => item?.type === TEXT_CONTENT_TYPE)
      )
    default:
      return false
  }
}

function getRepeatLevel(options: LoopGuardOptions, streak: number): RepeatLevel {
  const { enabled, warnAt, correctAt } = options.repeatDetection
  switch (true) {
    case enabled && streak >= correctAt:
      return RepeatLevel.Correct
    case enabled && streak >= warnAt:
      return RepeatLevel.Warn
    default:
      return RepeatLevel.None
  }
}

function buildRepeatNote(
  options: LoopGuardOptions,
  tool: string,
  streak: number,
  repeat: RepeatLevel,
): string | undefined {
  const { messages } = options
  switch (repeat) {
    case RepeatLevel.Warn:
      return formatMessage(messages.repeatWarning, tool, streak)
    case RepeatLevel.Correct:
      return formatMessage(messages.repeatCorrection, tool, streak)
    case RepeatLevel.None:
      return undefined
  }
}

/** The pointer that replaces a duplicate read; it also carries the correction when the reads came in a row. */
function buildPointer(options: LoopGuardOptions, tool: string, streak: number, repeat: RepeatLevel): ToolResultValue {
  const pointer = formatMessage(options.messages.unchangedRead, tool, streak)
  const note = repeat === RepeatLevel.Correct ? buildRepeatNote(options, tool, streak, repeat) : undefined
  return { type: TEXT_RESULT_TYPE, value: note === undefined ? pointer : `${pointer}${NOTE_SEPARATOR}${note}` }
}

/** Appends a note to a result, or returns undefined for a result type that can't carry one (JSON). */
function appendNote(result: ToolResultValue, note: string): ToolResultValue | undefined {
  const { type, value } = result
  if (type === TEXT_RESULT_TYPE && typeof value === "string") {
    return { type, value: `${value}${NOTE_SEPARATOR}${note}` }
  }
  if (type === CONTENT_RESULT_TYPE && Array.isArray(value)) {
    return { type, value: [...value, { type: TEXT_CONTENT_TYPE, text: note }] }
  }
  const error = (value as ErrorValue | undefined)?.error
  if (type !== ERROR_RESULT_TYPE || typeof error?.message !== "string") return undefined
  return {
    type,
    value: { ...(value as object), error: { ...error, message: `${error.message}${NOTE_SEPARATOR}${note}` } },
  }
}

/** The result the model sees instead: a pointer for a duplicate read, otherwise the result with its repeat note. */
function buildChangedResult(
  options: LoopGuardOptions,
  tool: string,
  result: ToolResultValue,
  streak: number,
  duplicateRead: boolean,
  repeat: RepeatLevel,
): ToolResultValue | undefined {
  if (duplicateRead) return buildPointer(options, tool, streak, repeat)
  return appendNote(result, buildRepeatNote(options, tool, streak, repeat)!)
}

/** Decides what to do with one tool result, and returns the changed result when the guard enforces one. */
function reviewResult(
  options: LoopGuardOptions,
  part: RequestPart,
  call: RequestPart | undefined,
  tracker: ResultTracker,
): { verdict?: Verdict; result?: ToolResultValue } {
  const tool = part.name
  const result = part.result
  // A result without its call can't be matched by input, so it is skipped like an exempt tool.
  const exempt =
    tool === undefined ||
    result === undefined ||
    call?.name !== tool ||
    options.repeatDetection.exemptTools.has(tool)
  const sighting = tracker.record(
    exempt
      ? undefined
      : `${tool}${KEY_SEPARATOR}${getFingerprint(call.input)}${KEY_SEPARATOR}${getFingerprint(result)}`,
  )
  if (exempt) return {}
  const { enabled, tools } = options.readDeduplication
  const duplicateRead = enabled && sighting.seen && tools.has(tool) && isTextOnlyResult(result)
  const repeat = getRepeatLevel(options, sighting.streak)
  if (!duplicateRead && repeat === RepeatLevel.None) return {}
  const enforced = !options.observeOnly
  const changedResult = enforced
    ? buildChangedResult(options, tool, result, sighting.streak, duplicateRead, repeat)
    : undefined
  const failed = result.type === ERROR_RESULT_TYPE
  const verdict = {
    callID: part.id!,
    tool,
    streak: sighting.streak,
    duplicateRead,
    repeat,
    failed,
    enforced,
    changed: changedResult !== undefined,
  }
  return { verdict, result: changedResult }
}

/**
 * Reviews every tool result in one outgoing model request. A text-only read that repeats an earlier result in the same
 * request becomes a pointer to it; a result that repeats the identical call right before it gets a warning, then a
 * correction. The earlier copy is always in the request, so nothing is hidden, and stored history is untouched. In
 * enforcing mode it edits `messages` in place; it returns the verdicts either way.
 */
export function reviewRequest(messages: RequestMessage[], options: LoopGuardOptions): Verdict[] {
  const calls = new Map<string, RequestPart>()
  const tracker = new ResultTracker()
  const verdicts: Verdict[] = []
  messages.forEach((message, index) => {
    if (typeof message.content === "string") return
    for (const part of message.content) {
      if (part.type === TOOL_CALL_PART_TYPE && part.id !== undefined) calls.set(part.id, part)
    }
    if (message.role !== TOOL_MESSAGE_ROLE) return
    let changed = false
    const content = message.content.map((part) => {
      if (part.type !== TOOL_RESULT_PART_TYPE) return part
      const review = reviewResult(
        options,
        part,
        part.id === undefined ? undefined : calls.get(part.id),
        tracker,
      )
      if (review.verdict !== undefined) verdicts.push(review.verdict)
      if (review.result === undefined) return part
      changed = true
      return { ...part, result: review.result }
    })
    if (changed) messages[index] = { ...message, content }
  })
  return verdicts
}
