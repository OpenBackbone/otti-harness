import {
  BACKGROUND_FIELD,
  COMMAND_FIELD,
  SLEEP_COMMAND_PATTERN,
  SLEEP_UNIT_SECONDS,
  TIMEOUT_FIELD,
} from "../constants"
import type { BackgroundShellOptions } from "../options"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Returns the longest sleep duration in a shell command, in seconds, or zero when none has a numeric duration. */
export function getLongestSleepSeconds(command: string): number {
  let longest = 0
  for (const match of command.matchAll(SLEEP_COMMAND_PATTERN)) {
    const unit = match[2]
    const seconds = Number(match[1]) * SLEEP_UNIT_SECONDS[unit]
    if (seconds > longest) longest = seconds
  }
  return longest
}

/**
 * Returns a copy of a shell call's input with `background: true` when the call
 * would wait a long time in the foreground, or undefined when it should run as sent.
 * The timeout is dropped because a background call's explicit timeout stops the
 * command, while a foreground timeout only ends the wait and leaves it running.
 */
export function moveToBackground(
  input: unknown,
  options: BackgroundShellOptions,
): Record<string, unknown> | undefined {
  if (!isRecord(input) || input[BACKGROUND_FIELD] === true) return undefined
  const command = input[COMMAND_FIELD]
  const sleepsLong =
    typeof command === "string" && getLongestSleepSeconds(command) >= options.minimumSleepSeconds
  const timeout = input[TIMEOUT_FIELD]
  const waitsLong = typeof timeout === "number" && timeout > options.maxForegroundTimeoutMs
  if (!sleepsLong && !waitsLong) return undefined
  const backgroundedInput: Record<string, unknown> = { ...input, [BACKGROUND_FIELD]: true }
  delete backgroundedInput[TIMEOUT_FIELD]
  return backgroundedInput
}
