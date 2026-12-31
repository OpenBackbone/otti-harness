/** Returns the next sequential ID for a prefix, one past the largest numeric suffix in use. */
export function getNextSequentialId(existingIDs: readonly string[], prefix: string): string {
  let maxNumber = 0
  for (const id of existingIDs) {
    if (!id.startsWith(prefix)) continue
    const suffix = Number.parseInt(id.slice(prefix.length), 10)
    if (Number.isInteger(suffix) && suffix > maxNumber) maxNumber = suffix
  }
  return `${prefix}${maxNumber + 1}`
}
