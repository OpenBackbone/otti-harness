import {
  DEFAULT_API_PAGE_LIMIT,
  GT_API_SUBCOMMAND,
  GT_TOOL,
  MERGE_GUARD_FAILED_PREFIX,
} from "../constants";
import { hasBlockingLabel, normalizePath } from "../task/policy";
import type { ForgeComment, PullRequestFile } from "../task/preflight";
import type { runCommand } from "./git";
import { LayerError } from "./types";

/** Execution context for read-only forge API calls made by the merge guard. */
export interface ForgeApiContext {
  repoRoot: string;
  env: NodeJS.ProcessEnv;
}

/** Throws a standardized merge-guard refusal error for a target PR. */
export function refuseMerge(target: string, reason: string): never {
  throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX} for ${target}:\n${reason}`);
}

/** Reports whether a value is a non-negative integer. */
export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Fetches raw text output from `gt api <path>`; optionally preserves trailing whitespace. */
export async function fetchApiOutput(
  context: ForgeApiContext,
  run: typeof runCommand,
  path: string,
  target: string,
  trim = true,
): Promise<string> {
  const outcome = await run(
    GT_TOOL,
    context.repoRoot,
    [GT_API_SUBCOMMAND, path],
    context.env,
    trim ? undefined : { trim: false },
  );
  if (!outcome.ok) refuseMerge(target, outcome.output);
  return outcome.output;
}

/** Fetches and parses a JSON response from `gt api <path>`. */
export async function fetchJson<T>(
  context: ForgeApiContext,
  run: typeof runCommand,
  path: string,
  target: string,
): Promise<T> {
  const output = await fetchApiOutput(context, run, path, target);
  try {
    return JSON.parse(output) as T;
  } catch {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: cannot parse ${path} from the forge API`);
  }
}

/** Fetches a JSON object (non-null, non-array) from `gt api <path>`. */
export async function fetchRecord<T>(
  context: ForgeApiContext,
  run: typeof runCommand,
  path: string,
  target: string,
): Promise<T> {
  const value = await fetchJson<unknown>(context, run, path, target);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: expected an object from ${path}`);
  }
  return value as T;
}

/** Fetches a bounded, duplicate-free paginated list from `gt api`. */
export async function fetchPaginated<T>(
  context: ForgeApiContext,
  run: typeof runCommand,
  basePath: string,
  target: string,
  expectedCount: number,
  getKey: (entry: unknown, path: string) => string,
): Promise<T[]> {
  if (!isNonNegativeInteger(expectedCount)) {
    refuseMerge(target, `invalid expected count for ${basePath}`);
  }
  const maxPages = Math.floor(expectedCount / DEFAULT_API_PAGE_LIMIT) + 1;
  const items: T[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= maxPages; page += 1) {
    const path = `${basePath}?limit=${DEFAULT_API_PAGE_LIMIT}&page=${page}`;
    const batch = await fetchJson<unknown>(context, run, path, target);
    if (!Array.isArray(batch)) refuseMerge(target, `expected a list from ${path}`);
    if (batch.length > DEFAULT_API_PAGE_LIMIT) refuseMerge(target, `oversized page from ${path}`);
    for (const entry of batch) {
      const key = getKey(entry, basePath);
      if (seen.has(key)) refuseMerge(target, `duplicate entry from ${basePath}`);
      seen.add(key);
    }
    items.push(...(batch as T[]));
    if (items.length > expectedCount) refuseMerge(target, `extra entries from ${basePath}`);
    if (batch.length < DEFAULT_API_PAGE_LIMIT) return items;
  }
  refuseMerge(target, `pagination limit exceeded for ${basePath}`);
}

/** Fetches and validates issue or pull-request comments with unique integer IDs. */
export async function fetchComments(
  context: ForgeApiContext,
  run: typeof runCommand,
  basePath: string,
  target: string,
  expectedCount: number,
): Promise<ForgeComment[]> {
  return fetchPaginated<ForgeComment>(context, run, basePath, target, expectedCount, (entry, path) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as { id?: unknown }).id !== "number" ||
      !Number.isInteger((entry as { id: number }).id) ||
      typeof (entry as { body?: unknown }).body !== "string"
    ) {
      refuseMerge(target, `invalid comment entry from ${path}`);
    }
    return String((entry as { id: number }).id);
  });
}

/** Fetches and validates pull-request files with unique normalized filenames. */
export async function fetchPullFiles(
  context: ForgeApiContext,
  run: typeof runCommand,
  basePath: string,
  target: string,
  expectedCount: number,
): Promise<PullRequestFile[]> {
  return fetchPaginated<PullRequestFile>(context, run, basePath, target, expectedCount, (entry, path) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as { filename?: unknown }).filename !== "string" ||
      (entry as { filename: string }).filename.length === 0
    ) {
      refuseMerge(target, `invalid file entry from ${path}`);
    }
    return normalizePath((entry as { filename: string }).filename);
  });
}

/** Validates that a labels field is a list of `{ name: string }` with no blocking label. */
export function checkStrictLabels(
  rawLabels: unknown,
  needsHumanLabels: readonly string[],
  labelTarget: string,
  target: string,
): void {
  if (!Array.isArray(rawLabels)) refuseMerge(target, `${labelTarget} labels must be a list`);
  const names: string[] = [];
  for (const label of rawLabels) {
    if (!label || typeof label !== "object" || typeof (label as { name?: unknown }).name !== "string") {
      refuseMerge(target, `${labelTarget} contains an invalid label entry`);
    }
    names.push((label as { name: string }).name);
  }
  const blocked = hasBlockingLabel(names, needsHumanLabels);
  if (blocked) refuseMerge(target, blocked);
}
