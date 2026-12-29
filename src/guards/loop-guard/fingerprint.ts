import { createHash } from "node:crypto"
import {
  COUNT_PLACEHOLDER,
  FINGERPRINT_ALGORITHM,
  FINGERPRINT_ENCODING,
  TOOL_PLACEHOLDER,
} from "../../constants"

/** Serializes a value with object keys sorted, so the same input written in another key order matches. */
function serializeStably(value: unknown): string {
  return (
    JSON.stringify(value, (_key, item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
        : item,
    ) ?? ""
  )
}

/** Returns a fixed-size hash of a value, so state holds no tool inputs or results, only their fingerprints. */
export function getFingerprint(value: unknown): string {
  return createHash(FINGERPRINT_ALGORITHM).update(serializeStably(value)).digest(FINGERPRINT_ENCODING)
}

/** Fills a configured message's placeholders. */
export function formatMessage(template: string, tool: string, count: number): string {
  return template.replaceAll(TOOL_PLACEHOLDER, tool).replaceAll(COUNT_PLACEHOLDER, String(count))
}
