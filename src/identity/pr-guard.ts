import { existsSync } from "node:fs";

import { getOptionValues } from "./command-line";
import {
  BASE_BRANCH_OPTION,
  BASE_BRANCH_SHORT_OPTION,
  DEFAULT_BRANCH,
  DEFAULT_REMOTE,
  FETCH_SUBCOMMAND,
  FORGE_HEAD_BRANCH_SEPARATOR,
  GIT_TOOL,
  HEAD_BRANCH_OPTION,
  HEAD_BRANCH_SHORT_OPTION,
  MERGE_CAPABILITY,
  PR_COMMAND,
  PR_CREATE_SUBCOMMAND,
  PR_GUARD_FAILED_PREFIX,
  PR_POLICY_REPOSITORY_NAME_OPTION,
  PR_POLICY_WORKING_TREE_OPTION,
  PYTHON_PROGRAM,
  REMOTE_HEAD_PREFIX,
} from "../constants";
import type { runCommand } from "./git";
import { commandAndSubcommand } from "./policy";
import { formatRepoName } from "./remote";
import { LayerError, type Identity, type ParsedRemote, type RepoInfo } from "./types";

/** Inputs for one pr-create guard run. */
export interface PrGuardRequest {
  checkerPath: string;
  repo: RepoInfo;
  remote: ParsedRemote;
  args: string[];
}

/** Reports whether forge arguments create a pull request. */
export function isPrCreateCommand(args: string[]): boolean {
  const { command, subcommand } = commandAndSubcommand(args);
  if (command !== PR_COMMAND) return false;
  return subcommand === PR_CREATE_SUBCOMMAND;
}

/** Returns the last base branch named in args, or the default branch. */
export function getPrCreateBaseBranch(args: string[]): string {
  const values = getOptionValues(args, [BASE_BRANCH_OPTION, BASE_BRANCH_SHORT_OPTION]);
  return values.at(-1) ?? DEFAULT_BRANCH;
}

/** Returns the branch part of a head value, dropping any `owner:` prefix. */
function getHeadBranchName(value: string): string {
  return value.split(FORGE_HEAD_BRANCH_SEPARATOR).at(-1) ?? value;
}

/** Refuses a pr create whose head is not the checked-out branch. */
function checkPrCreateHead(args: string[], branch: string): void {
  const heads = getOptionValues(args, [HEAD_BRANCH_OPTION, HEAD_BRANCH_SHORT_OPTION]);
  const other = heads.find((value) => getHeadBranchName(value) !== branch);
  if (other === undefined) return;
  throw new LayerError(
    `pr guard evaluates the checked-out branch ${branch}; run pr create from a checkout of ${getHeadBranchName(other)}`,
  );
}

/** Runs the PR policy checker over the checked-out branch before pr create. */
export async function runPrGuard(request: PrGuardRequest, run: typeof runCommand): Promise<void> {
  const branch = request.repo.branch;
  if (!branch) throw new LayerError("pr guard needs a checked-out branch (detached HEAD)");
  checkPrCreateHead(request.args, branch);
  if (!existsSync(request.checkerPath)) {
    throw new LayerError(`pr guard: policy checker missing at ${request.checkerPath}`);
  }
  const baseBranch = getPrCreateBaseBranch(request.args);
  const fetchOutcome = await run(GIT_TOOL, request.repo.root, [
    FETCH_SUBCOMMAND,
    DEFAULT_REMOTE,
    baseBranch,
  ]);
  if (!fetchOutcome.ok) {
    throw new LayerError(
      `${PR_GUARD_FAILED_PREFIX} for ${formatRepoName(request.remote)}: `
      + `could not fetch ${baseBranch} from ${DEFAULT_REMOTE}:\\n${fetchOutcome.output}`,
    );
  }
  const outcome = await run(PYTHON_PROGRAM, request.repo.root, [
    request.checkerPath,
    PR_POLICY_WORKING_TREE_OPTION,
    request.repo.root,
    PR_POLICY_REPOSITORY_NAME_OPTION,
    formatRepoName(request.remote),
    BASE_BRANCH_OPTION,
    `${REMOTE_HEAD_PREFIX}${baseBranch}`,
  ]);
  if (!outcome.ok) {
    throw new LayerError(
      `${PR_GUARD_FAILED_PREFIX} for ${formatRepoName(request.remote)}:\n${outcome.output}`,
    );
  }
}

/** Warns when the creating identity cannot merge its own pull request. */
export function warnIfIdentityCannotMerge(identity: Identity): void {
  if (identity.uses.includes(MERGE_CAPABILITY)) return;
  console.error(`pr guard: ${identity.id} cannot merge; this PR needs the owner's merge`);
}
