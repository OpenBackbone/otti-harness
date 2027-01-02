import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { DEFAULT_REMOTE, GIT_TOOL } from "../constants";
import type { RepoInfo } from "./types";

/** Returns the path of a tool on PATH. */
export function findTool(name: string): string {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`cannot find ${name} on PATH`);
}

/** Reads repo state with git; null when git fails. */
export function gitOutput(cwd: string, args: string[]): string | null {
  try {
    return execFileSync(findTool(GIT_TOOL), args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

/** Resolves the push remote from branch/pushRemote defaults, falling back to origin. */
function resolvePushRemoteSetting(cwd: string, branch: string | undefined): string {
  return (
    (branch ? gitOutput(cwd, ["config", "--get", `branch.${branch}.pushRemote`]) : null) ??
    gitOutput(cwd, ["config", "--get", "remote.pushDefault"]) ??
    DEFAULT_REMOTE
  );
}

/** Returns the checkout root, push remote and branch for a directory, or null outside git. */
export function repoInfo(cwd: string): RepoInfo | null {
  let directory = cwd;
  if (existsSync(directory) && statSync(directory).isFile()) directory = dirname(directory);

  const gitDir = gitOutput(directory, ["rev-parse", "--absolute-git-dir"]);
  if (!gitDir) return null;

  const root = gitOutput(directory, ["rev-parse", "--show-toplevel"]) ?? directory;
  const branch = gitOutput(directory, ["symbolic-ref", "--short", "-q", "HEAD"]) ?? undefined;
  const pushRemote = resolvePushRemoteSetting(directory, branch);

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
