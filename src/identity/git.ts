import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

import {
  ACTIVE_TOOL_ENV,
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  DEFAULT_REMOTE,
  GIT_CONFIG_COUNT_ENV,
  GIT_TOOL,
  RESOLVER_ACTIVE_TOOL,
} from "../constants";
import type { RepoInfo } from "./types";

/** Splits a delimiter-separated wrapper directory list into non-empty entries. */
export function splitBinDirectoryList(value: string | undefined): string[] {
  return (value ?? "").split(delimiter).filter((directory) => directory.length > 0);
}

/**
 * Returns the directories to skip when finding a real tool binary, so the
 * wrapper cannot resolve back into itself.
 */
export function getSkippedBinDirectories(binDir?: string): Set<string> {
  const primary = binDir ?? process.env[BIN_DIR_ENV] ?? "";
  const listed = splitBinDirectoryList(process.env[BIN_DIR_LIST_ENV]);
  const skipped = new Set<string>();
  for (const directory of [primary, ...listed]) {
    if (directory) skipped.add(resolve(directory));
  }
  return skipped;
}

export function findTool(name: string, binDir?: string): string {
  const skipped = getSkippedBinDirectories(binDir);
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const absolute = resolve(dir);
    if (skipped.has(absolute)) continue;
    const candidate = join(absolute, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`cannot find the real ${name} binary outside the identity wrappers`);
}

/**
 * Reads repo state with the real git; null when git fails. Without `queryEnv`
 * it ignores injected config, while a supplied env is kept apart from marking
 * the resolver as active.
 */
export function gitOutput(cwd: string, args: string[], queryEnv?: NodeJS.ProcessEnv): string | null {
  const env = queryEnv
    ? { ...queryEnv, [ACTIVE_TOOL_ENV]: RESOLVER_ACTIVE_TOOL }
    : { ...process.env, [ACTIVE_TOOL_ENV]: RESOLVER_ACTIVE_TOOL, [GIT_CONFIG_COUNT_ENV]: "0" };
  try {
    return execFileSync(findTool(GIT_TOOL), args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env,
    }).trim();
  } catch {
    return null;
  }
}

/** Resolves the push remote from branch/pushRemote defaults, optionally keeping git's branch remote fallback. */
function resolvePushRemoteSetting(
  cwd: string,
  branch: string | undefined,
  includeBranchRemote: boolean,
  queryEnv?: NodeJS.ProcessEnv,
): string {
  return (
    (branch ? gitOutput(cwd, ["config", "--get", `branch.${branch}.pushRemote`], queryEnv) : null) ??
    gitOutput(cwd, ["config", "--get", "remote.pushDefault"], queryEnv) ??
    (includeBranchRemote && branch ? gitOutput(cwd, ["config", "--get", `branch.${branch}.remote`], queryEnv) : null) ??
    DEFAULT_REMOTE
  );
}

export function repoInfo(cwd: string): RepoInfo | null {
  let directory = cwd;
  if (existsSync(directory) && statSync(directory).isFile()) directory = dirname(directory);

  const gitDir = gitOutput(directory, ["rev-parse", "--absolute-git-dir"]);
  if (!gitDir) return null;

  const root = gitOutput(directory, ["rev-parse", "--show-toplevel"]) ?? directory;
  const branch = gitOutput(directory, ["symbolic-ref", "--short", "-q", "HEAD"]) ?? undefined;
  const pushRemote = resolvePushRemoteSetting(directory, branch, false);

  const url =
    gitOutput(directory, ["remote", "get-url", "--push", pushRemote]) ??
    gitOutput(directory, ["remote", "get-url", "--push", DEFAULT_REMOTE]) ??
    undefined;
  const origin = gitOutput(directory, ["remote", "get-url", DEFAULT_REMOTE]) ?? undefined;

  return {
    root,
    gitDir,
    branch,
    remote: pushRemote,
    url,
    origin,
  };
}
