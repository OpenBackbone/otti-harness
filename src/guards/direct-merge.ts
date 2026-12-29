import { DIRECT_FORGE_MERGE_PATTERN } from "../constants"

/** Reports whether a shell command invokes `gh pr merge` or `gt pr merge` directly. */
export function containsDirectForgeMerge(command: string): boolean {
  return DIRECT_FORGE_MERGE_PATTERN.test(command)
}
