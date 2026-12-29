import { appendFileSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import {
  FILE_ENCODING,
  ISO_DATE_LENGTH,
  KEY_SEPARATOR,
  LINE_SEPARATOR,
  MAX_LOGGED_CALLS,
  MILLISECONDS_PER_DAY,
  UTC_DAY_START,
  VERDICT_FILE_PREFIX,
  VERDICT_FILE_SUFFIX,
} from "../../constants"
import type { Verdict } from "./request"

/** The daily file a timestamp's records go to. */
function getLogFileName(isoTime: string): string {
  return `${VERDICT_FILE_PREFIX}${isoTime.slice(0, ISO_DATE_LENGTH)}${VERDICT_FILE_SUFFIX}`
}

/**
 * Returns the start of the UTC day a log file holds, or undefined for any name this plugin wouldn't write. Rebuilding
 * the name from the parsed date rejects partial dates (`verdicts-2024.jsonl`) and impossible ones (`2026-02-30`).
 */
function getLogFileDay(name: string): number | undefined {
  const day = Date.parse(
    `${name.slice(VERDICT_FILE_PREFIX.length, -VERDICT_FILE_SUFFIX.length)}${UTC_DAY_START}`,
  )
  if (Number.isNaN(day)) return undefined
  return getLogFileName(new Date(day).toISOString()) === name ? day : undefined
}

/** One line of the verdict log: a verdict, and the session and model it was made in. */
export type VerdictRecord = Verdict & { time: string; sessionID: string; model: string }

/**
 * Local record of the guard's verdicts, for measuring its effect: one JSON line per flagged call, in one file per UTC
 * day, written once per call even though every later request in the session reviews that call again. Holds IDs,
 * counts and tool names only, never inputs or results.
 */
export class VerdictLog {
  private readonly directory: string
  private readonly retentionDays: number
  private readonly getNow: () => Date
  /**
   * Calls already written, oldest first. A restart, or eviction beyond MAX_LOGGED_CALLS, forgets them, so a reader
   * dedupes on sessionID and callID.
   */
  private readonly loggedCalls = new Set<string>()

  constructor(directory: string, retentionDays: number, getNow: () => Date = () => new Date()) {
    this.directory = directory
    this.retentionDays = retentionDays
    this.getNow = getNow
  }

  /** Deletes daily files older than the retention period; any other file in the directory is left alone. */
  removeExpired(): void {
    const oldestKept = this.getNow().getTime() - this.retentionDays * MILLISECONDS_PER_DAY
    for (const name of this.getLogFiles()) {
      const day = getLogFileDay(name)
      // force: another OpenCode process may have removed the same file a moment earlier.
      if (day !== undefined && day + MILLISECONDS_PER_DAY <= oldestKept) {
        rmSync(join(this.directory, name), { force: true })
      }
    }
  }

  /** Appends the verdicts of one request that weren't written before. Calls count as written only once the append succeeds. */
  write(sessionID: string, model: string, verdicts: readonly Verdict[]): void {
    const now = this.getNow().toISOString()
    const pending = new Map<string, Verdict>()
    for (const verdict of verdicts) {
      const key = `${sessionID}${KEY_SEPARATOR}${verdict.callID}`
      if (!this.loggedCalls.has(key)) pending.set(key, verdict)
    }
    if (pending.size === 0) return
    const lines = [...pending.values()].map(
      (verdict) =>
        `${JSON.stringify({ time: now, sessionID, model, ...verdict } satisfies VerdictRecord)}${LINE_SEPARATOR}`,
    )
    mkdirSync(this.directory, { recursive: true })
    appendFileSync(join(this.directory, getLogFileName(now)), lines.join(""), FILE_ENCODING)
    for (const key of pending.keys()) this.markLogged(key)
  }

  private getLogFiles(): string[] {
    try {
      return readdirSync(this.directory).filter(
        (name) => name.startsWith(VERDICT_FILE_PREFIX) && name.endsWith(VERDICT_FILE_SUFFIX),
      )
    } catch {
      // No directory yet: nothing has been logged.
      return []
    }
  }

  /** Remembers a call as written, forgetting the oldest beyond the limit. */
  private markLogged(key: string): void {
    this.loggedCalls.add(key)
    for (const oldest of this.loggedCalls) {
      if (this.loggedCalls.size <= MAX_LOGGED_CALLS) return
      this.loggedCalls.delete(oldest)
    }
  }
}
