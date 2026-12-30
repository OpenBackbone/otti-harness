import { existsSync } from "node:fs";
import { join } from "node:path";

import { getWrapperDirectory } from "./config";
import {
  DEFAULT_BRANCH,
  DEFAULT_REMOTE,
  FETCH_SUBCOMMAND,
  GIT_COMMON_DIR_ARGUMENTS,
  GIT_ERROR_PREFIXES,
  GIT_FAILED_DETAIL,
  GIT_TOOL,
  LINKED_WORKTREE_DETAIL,
  LOCK_ERROR_MARKERS,
  MISSING_CHECKOUT_DETAIL,
  NOT_GIT_CHECKOUT_DETAIL,
  REMOTE_HEAD_PREFIX,
  SHORT_COMMIT_LENGTH,
  SYNC_CONCURRENCY,
  SYNC_LOCKED_DETAIL,
} from "../constants";
import { findTool, runCommand, type GitOutcome } from "./git";
import { getCheckoutLabel, loadWorkspace, workspaceCheckouts } from "./workspace";

/** How one checkout ended up after a sync. */
export type SyncOutcome = "updated" | "current" | "skipped" | "failed";

/** The sync outcome for one workspace checkout, with the reason or commit range. */
export interface SyncResult {
  target: string;
  outcome: SyncOutcome;
  detail: string;
}

/** Runs one git command in a checkout; injected so tests can use plain git. */
export type GitRunner = (cwd: string, args: string[]) => Promise<GitOutcome>;

/**
 * Fast-forwards every clean workspace checkout on its remote default branch, so
 * sessions read current instructions and code. The remote is the source of truth
 * and a shared checkout is only a copy of it: a run that cannot finish leaves the
 * checkout as it was for the next run. Dirty, detached, other-branch and
 * linked-worktree checkouts are skipped, never reset.
 */
export async function runSync(workspace?: string, runGit: GitRunner = runWorkspaceGit): Promise<SyncResult[]> {
  const { root, config } = await loadWorkspace(workspace);
  const checkouts = await workspaceCheckouts(root, config);
  const results: SyncResult[] = new Array(checkouts.length);
  let next = 0;
  const syncRemaining = async (): Promise<void> => {
    while (next < checkouts.length) {
      const index = next++;
      results[index] = await syncCheckout(root, checkouts[index].path, runGit);
    }
  };
  await Promise.all(Array.from({ length: SYNC_CONCURRENCY }, syncRemaining));
  return results;
}

/** Prints one line per checkout that did not stay current, then a count line. */
export function formatSync(results: SyncResult[]): string {
  const lines = results
    .filter((result) => result.outcome !== "current")
    .map((result) => `${result.outcome} ${result.target}: ${result.detail}`);
  const updated = results.filter((result) => result.outcome === "updated").length;
  const failed = results.filter((result) => result.outcome === "failed").length;
  lines.push(`${results.length} checkout(s): ${updated} updated, ${failed} failed`);
  return lines.join("\n");
}

/** Reports whether any checkout failed to fetch or fast-forward. */
export function hasSyncFailures(results: SyncResult[]): boolean {
  return results.some((result) => result.outcome === "failed");
}

/** Brings one checkout to its remote default branch tip when that is safe. */
async function syncCheckout(root: string, path: string, runGit: GitRunner): Promise<SyncResult> {
  const target = getCheckoutLabel(root, path);
  if (!existsSync(path)) return { target, outcome: "skipped", detail: MISSING_CHECKOUT_DETAIL };

  const defaultBranch = await getDefaultBranch(path, runGit);
  const skipReason = await getSkipReason(path, defaultBranch, runGit);
  if (skipReason) return { target, outcome: "skipped", detail: skipReason };

  // Fetch, then merge the remote-tracking ref rather than `git pull`: pull merges
  // FETCH_HEAD, which overlapping runs overwrite, while the ref is locked by git.
  const before = await runGit(path, ["rev-parse", "HEAD"]);
  const fetch = await runGit(path, [FETCH_SUBCOMMAND, "--quiet", DEFAULT_REMOTE]);
  if (!fetch.ok) return getGitFailure(target, fetch.output);
  const merge = await runGit(path, ["merge", "--ff-only", "--quiet", `${DEFAULT_REMOTE}/${defaultBranch}`]);
  if (!merge.ok) return getGitFailure(target, merge.output);

  const after = await runGit(path, ["rev-parse", "HEAD"]);
  if (before.output === after.output) return { target, outcome: "current", detail: "" };
  return { target, outcome: "updated", detail: `${shortenCommit(before.output)}..${shortenCommit(after.output)}` };
}

/** Returns why a checkout must not be fast-forwarded, or null when it is safe. */
async function getSkipReason(path: string, defaultBranch: string, runGit: GitRunner): Promise<string | null> {
  const gitDirectory = await runGit(path, ["rev-parse", "--absolute-git-dir"]);
  if (!gitDirectory.ok) return NOT_GIT_CHECKOUT_DETAIL;

  const commonDirectory = await runGit(path, GIT_COMMON_DIR_ARGUMENTS);
  if (commonDirectory.output !== gitDirectory.output) return LINKED_WORKTREE_DETAIL;

  const branch = await runGit(path, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (!branch.ok) return "detached HEAD";

  if (branch.output !== defaultBranch) return `on ${branch.output}, not ${defaultBranch}`;

  const status = await runGit(path, ["status", "--porcelain", "--untracked-files=no"]);
  if (!status.ok) return getErrorLine(status.output);
  if (status.output) return "uncommitted changes";
  return null;
}

/** Returns the branch the remote's HEAD points at, falling back to the workspace default. */
async function getDefaultBranch(path: string, runGit: GitRunner): Promise<string> {
  const remoteHead = await runGit(path, ["symbolic-ref", "-q", `${REMOTE_HEAD_PREFIX}HEAD`]);
  if (!remoteHead.ok || !remoteHead.output.startsWith(REMOTE_HEAD_PREFIX)) return DEFAULT_BRANCH;
  return remoteHead.output.slice(REMOTE_HEAD_PREFIX.length);
}

/** Classifies a git error: a lock held by an overlapping run is a skip, anything else a failure. */
function getGitFailure(target: string, output: string): SyncResult {
  if (LOCK_ERROR_MARKERS.some((marker) => output.includes(marker))) {
    return { target, outcome: "skipped", detail: SYNC_LOCKED_DETAIL };
  }
  return { target, outcome: "failed", detail: getErrorLine(output) };
}

/** Picks git's own error line, which says more than the trailing advice lines. */
function getErrorLine(output: string): string {
  const lines = output.split("\n").filter(Boolean);
  return lines.find((line) => GIT_ERROR_PREFIXES.some((prefix) => line.startsWith(prefix))) ?? lines.pop() ?? GIT_FAILED_DETAIL;
}

/** Returns the abbreviated commit hash shown in sync output. */
function shortenCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT_LENGTH);
}

/**
 * Runs the fetch through the identity wrapper, so it uses the checkout's agent
 * credential; local commands skip the wrapper's startup cost, as `check` does.
 */
function runWorkspaceGit(cwd: string, args: string[]): Promise<GitOutcome> {
  const tool = args[0] === FETCH_SUBCOMMAND ? join(getWrapperDirectory(), GIT_TOOL) : findTool(GIT_TOOL);
  return runCommand(tool, cwd, args);
}
