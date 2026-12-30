import { existsSync } from "node:fs";

import { getOptionValues } from "./command-line";
import {
  API_PATH_SEPARATOR,
  AUTO_TASK_MARKER_PREFIX,
  END_OF_OPTIONS_TOKEN,
  GT_API_SUBCOMMAND,
  GT_TOOL,
  HEAD_SHA_PATTERN,
  LINE_SEPARATOR,
  MATCH_HEAD_COMMIT_OPTION,
  MERGE_CAPABILITY,
  MERGE_GUARD_FAILED_PREFIX,
  MERGE_PR_NUMBER_POSITION,
  PR_COMMAND,
  PULLS_PATH_SEGMENT,
  PYTHON_PROGRAM,
  REFERENCE_SEPARATOR,
  REPO_OPTIONS,
  REPOS_PATH_SEGMENT,
  TASK_REFERENCE_PATTERN,
} from "../constants";
import type { runCommand } from "./git";
import { commandAndSubcommand, getForgePositionals } from "./policy";
import { formatRepoName } from "./remote";
import { LayerError, type ParsedRemote } from "./types";

/** Inputs for one pr-merge guard run. */
export interface MergeGuardRequest {
  scriptPath: string;
  repoRoot: string;
  remote: ParsedRemote;
  args: string[];
  env: NodeJS.ProcessEnv;
}

/** The pull request fields the merge guard reads from the forge API. */
interface MergeTargetPullRequest {
  body?: string;
  head?: { sha?: string };
}

/** Reports whether forge arguments merge a pull request. */
export function isPrMergeCommand(args: string[]): boolean {
  const { command, subcommand } = commandAndSubcommand(args);
  if (command !== PR_COMMAND) return false;
  return subcommand === MERGE_CAPABILITY;
}

/** Returns the repository a merge acts on: the last --repo value, else the checkout remote. */
function getMergeRepositoryName(args: string[], remote: ParsedRemote): string {
  return getOptionValues(args, REPO_OPTIONS).at(-1) ?? formatRepoName(remote);
}

/** Returns the pull request number named in merge arguments. */
function getMergePullNumber(args: string[]): string {
  const number = getForgePositionals(args)[MERGE_PR_NUMBER_POSITION];
  if (!number) throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: pr merge needs a PR number`);
  return number;
}

/** Returns the forge API path of one pull request. */
function getPullApiPath(repositoryName: string, number: string): string {
  return [REPOS_PATH_SEGMENT, repositoryName, PULLS_PATH_SEGMENT, number].join(API_PATH_SEPARATOR);
}

/** Parses one forge API pull request response. */
function parsePullRequest(output: string, target: string): MergeTargetPullRequest {
  try {
    return JSON.parse(output) as MergeTargetPullRequest;
  } catch {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: cannot parse ${target} from the forge API`);
  }
}

/** Returns the single Auto-Task reference in a pull request body. */
function getAutoTaskReference(body: string | undefined, target: string): string {
  const markers = (body ?? "")
    .split(LINE_SEPARATOR)
    .filter((line) => line.startsWith(AUTO_TASK_MARKER_PREFIX))
    .map((line) => line.slice(AUTO_TASK_MARKER_PREFIX.length).trim());
  if (markers.length !== 1) {
    throw new LayerError(
      `${MERGE_GUARD_FAILED_PREFIX}: ${target} needs exactly one Auto-Task marker, found ${markers.length}`,
    );
  }
  const reference = markers[0];
  if (!TASK_REFERENCE_PATTERN.test(reference)) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: ${target} names an invalid task reference: ${reference}`);
  }
  return reference;
}

/** Returns the head SHA of a pull request fetched from the forge API. */
function getHeadSha(pr: MergeTargetPullRequest, target: string): string {
  const sha = pr.head?.sha;
  if (!sha || !HEAD_SHA_PATTERN.test(sha)) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: cannot read the head SHA of ${target}`);
  }
  return sha;
}

/** Returns the arguments before the option terminator, where options still parse as options. */
function getOptionArgs(args: string[]): string[] {
  const terminatorIndex = args.indexOf(END_OF_OPTIONS_TOKEN);
  return terminatorIndex === -1 ? args : args.slice(0, terminatorIndex);
}

/** Refuses a merge whose --match-head-commit does not name the checked head SHA. */
function checkSuppliedHeadSha(args: string[], headSha: string, target: string): void {
  const supplied = getOptionValues(getOptionArgs(args), [MATCH_HEAD_COMMIT_OPTION]);
  if (supplied.some((value) => value !== headSha)) {
    throw new LayerError(
      `${MERGE_GUARD_FAILED_PREFIX}: --match-head-commit does not match the checked head SHA of ${target}`,
    );
  }
}

/**
 * Runs the task merge preflight before a pr merge and refuses when it fails.
 * Returns the checked head SHA, or null for non-merge commands.
 */
/** Returns merge arguments gaining the checked head SHA when none was supplied. */
export function getMergeExecArgs(args: string[], checkedHeadSha: string | null): string[] {
  if (!checkedHeadSha) return args;
  if (getOptionValues(getOptionArgs(args), [MATCH_HEAD_COMMIT_OPTION]).length > 0) return args;
  const insertAt = getOptionArgs(args).length;
  return [...args.slice(0, insertAt), MATCH_HEAD_COMMIT_OPTION, checkedHeadSha, ...args.slice(insertAt)];
}

export async function runMergeGuard(
  request: MergeGuardRequest,
  run: typeof runCommand,
): Promise<string | null> {
  if (!isPrMergeCommand(request.args)) return null;
  if (!existsSync(request.scriptPath)) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: merge preflight missing at ${request.scriptPath}`);
  }
  const repositoryName = getMergeRepositoryName(request.args, request.remote);
  const number = getMergePullNumber(request.args);
  const target = [repositoryName, number].join(REFERENCE_SEPARATOR);
  const fetchOutcome = await run(
    GT_TOOL,
    request.repoRoot,
    [GT_API_SUBCOMMAND, getPullApiPath(repositoryName, number)],
    request.env,
  );
  if (!fetchOutcome.ok) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX} for ${target}:\n${fetchOutcome.output}`);
  }
  const pr = parsePullRequest(fetchOutcome.output, target);
  const taskReference = getAutoTaskReference(pr.body, target);
  const headSha = getHeadSha(pr, target);
  checkSuppliedHeadSha(request.args, headSha, target);
  const outcome = await run(
    PYTHON_PROGRAM,
    request.repoRoot,
    [request.scriptPath, taskReference, target, headSha],
    request.env,
  );
  if (!outcome.ok) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX} for ${target}:\n${outcome.output}`);
  }
  return headSha;
}
