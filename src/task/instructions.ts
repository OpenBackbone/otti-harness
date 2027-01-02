import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { FILE_ENCODING } from "../constants"
import { HarnessError } from "../errors"

/** Reads a UTF-8 text file and raises a contextual HarnessError naming the label on failure. */
export function readTextFileWithContext(filePath: string, label: string): string {
  try {
    return readFileSync(filePath, FILE_ENCODING)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new HarnessError(`cannot load ${label} (${detail})`)
  }
}

/** Reads one bundled prompt asset from the plugin package, naming the file on failure. */
export function readPromptAsset(pluginRoot: string, relativePath: string): string {
  return readTextFileWithContext(resolve(pluginRoot, relativePath), `bundled prompt asset ${relativePath}`)
}
