import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { FILE_ENCODING } from "../constants"
import { HarnessError } from "../errors"

/** Reads one bundled prompt asset from the plugin package, naming the file on failure. */
export function readPromptAsset(pluginRoot: string, relativePath: string): string {
  const path = resolve(pluginRoot, relativePath)
  try {
    return readFileSync(path, FILE_ENCODING)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new HarnessError(`cannot load bundled prompt asset ${relativePath} (${detail})`)
  }
}
