import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { SELECTION_FILE_NAME } from "../constants";
import type { Selection } from "./types";

export function selectionPath(gitDir: string): string {
  return join(gitDir, SELECTION_FILE_NAME);
}

/** Reports whether a selection file exists, even one that cannot be read or parsed. */
export function hasSelectionFile(gitDir: string): boolean {
  return existsSync(selectionPath(gitDir));
}

export function readSelection(gitDir: string): Selection | null {
  const path = selectionPath(gitDir);
  if (!existsSync(path)) return null;
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Selection;
    if (!value || typeof value.identity !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export function writeSelection(gitDir: string, selection: Selection): void {
  const path = selectionPath(gitDir);
  writeFileSync(path, `${JSON.stringify(selection, null, 2)}\n`, { mode: 0o644 });
}
