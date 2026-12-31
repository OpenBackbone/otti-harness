/** Reports whether a value is a plain object with string keys. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Normalizes a forge author value (login string or `{login}` object) to a trimmed login. */
export function normalizeIssueAuthor(raw: unknown): string {
  if (typeof raw === "string") return raw.trim()
  if (raw && typeof raw === "object" && typeof (raw as { login?: unknown }).login === "string") {
    return (raw as { login: string }).login.trim()
  }
  return ""
}
