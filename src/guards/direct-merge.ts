import { DIRECT_FORGE_MERGE_PATTERN } from "../constants"

/**
 * Reports whether a shell command textually invokes `gh pr merge` or
 * `gt pr merge`. This is a raw-text match, not shell parsing: quoting,
 * variables, and script indirection can bypass it, and unquoted forge names
 * in arguments (for example `echo gh pr merge`) also match. It stays
 * defence-in-depth behind the identity layer's merge guard and the task
 * merge preflight, which are the enforcement points.
 */
export function containsDirectForgeMerge(command: string): boolean {
  return DIRECT_FORGE_MERGE_PATTERN.test(command)
}
