import { getOptionValues } from "./command-line";
import {
  API_PATH_SEPARATOR,
  AUTO_TASK_MARKER_PREFIX,
  BRANCHES_PATH_SEGMENT,
  COMMENTS_PATH_SEGMENT,
  COMMITS_PATH_SEGMENT,
  DIFF_PATH_SUFFIX,
  END_OF_OPTIONS_TOKEN,
  FILES_PATH_SEGMENT,
  HEAD_SHA_PATTERN,
  ISSUES_PATH_SEGMENT,
  MATCH_HEAD_COMMIT_OPTION,
  MERGE_CAPABILITY,
  MERGE_GUARD_FAILED_PREFIX,
  MERGE_PR_NUMBER_POSITION,
  PR_COMMAND,
  PULLS_PATH_SEGMENT,
  REFERENCE_SEPARATOR,
  REPO_OPTIONS,
  REPOS_PATH_SEGMENT,
  STATUS_PATH_SEGMENT,
  TASK_REFERENCE_PATTERN,
  USER_API_PATH,
} from "../constants";
import {
  checkSkipMarkers,
  checkSourceDiffCoverage,
  getProtectedPathsForRepo,
} from "./diff-policy";
import { splitLines } from "./markdown";
import {
  checkBranchProtection,
  checkCommitStatus,
  checkPlanComments,
  checkPullRequestFiles,
  checkPullRequestShape,
  checkReviewComments,
  type BranchProtection,
  type CommitStatus,
  type PullRequestShape,
} from "./preflight";
import type { MergePolicy } from "./config";
import type { runCommand } from "./git";
import {
  checkStrictLabels,
  fetchApiOutput,
  fetchComments,
  fetchPullFiles,
  fetchRecord,
  isNonNegativeInteger,
  refuseMerge,
} from "./merge-api";
import { commandAndSubcommand, getForgePositionals } from "./policy";
import { formatRepoName } from "./remote";
import { LayerError, type ParsedRemote } from "./types";

/** Inputs for one pr-merge guard run. */
export interface MergeGuardRequest {
  repoRoot: string;
  remote: ParsedRemote;
  args: string[];
  env: NodeJS.ProcessEnv;
  expectedAuthor: string;
  policy: MergePolicy;
}

/** Issue fields read from the forge API for the linked task issue. */
interface MergeTaskIssue {
  state?: unknown;
  pull_request?: unknown;
  comments?: unknown;
  labels?: unknown;
}

/** Pull request fields read from the forge API before merging. */
interface MergeTargetPullRequest extends PullRequestShape {
  comments?: unknown;
  changed_files?: unknown;
  labels?: Array<{ name?: string }>;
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

/** Returns the single Auto-Task reference in a pull request body. */
function getAutoTaskReference(body: string | undefined, target: string): string {
  const markers = splitLines(body ?? "")
    .filter((line) => line.startsWith(AUTO_TASK_MARKER_PREFIX))
    .map((line) => line.slice(AUTO_TASK_MARKER_PREFIX.length).trim());
  if (markers.length !== 1) {
    throw new LayerError(
      `${MERGE_GUARD_FAILED_PREFIX}: ${target} needs exactly one Auto-Task marker, found ${markers.length}`,
    );
  }
  return markers[0];
}

function parseTaskReference(reference: string, target: string): { repo: string; issue: string } {
  if (!TASK_REFERENCE_PATTERN.test(reference)) {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: ${target} names an invalid task reference: ${reference}`);
  }
  const [repo, issue] = reference.split(REFERENCE_SEPARATOR);
  const [owner, name] = repo.split(API_PATH_SEPARATOR);
  if (owner === "." || owner === ".." || name === "." || name === "..") {
    throw new LayerError(`${MERGE_GUARD_FAILED_PREFIX}: ${target} names an invalid task reference: ${reference}`);
  }
  return { repo, issue };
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

/** Returns merge arguments gaining the checked head SHA when none was supplied. */
export function getMergeExecArgs(args: string[], checkedHeadSha: string | null): string[] {
  if (!checkedHeadSha) return args;
  if (getOptionValues(getOptionArgs(args), [MATCH_HEAD_COMMIT_OPTION]).length > 0) return args;
  const insertAt = getOptionArgs(args).length;
  return [...args.slice(0, insertAt), MATCH_HEAD_COMMIT_OPTION, checkedHeadSha, ...args.slice(insertAt)];
}

/**
 * Runs the TypeScript task merge preflight against the forge API before a pr merge.
 * Returns the checked head SHA, or null for non-merge commands.
 */
export async function runMergeGuard(
  request: MergeGuardRequest,
  run: typeof runCommand,
): Promise<string | null> {
  if (!isPrMergeCommand(request.args)) return null;
  const repositoryName = getMergeRepositoryName(request.args, request.remote);
  const number = getMergePullNumber(request.args);
  const target = [repositoryName, number].join(REFERENCE_SEPARATOR);
  const repoRoot = [REPOS_PATH_SEGMENT, repositoryName].join(API_PATH_SEPARATOR);
  const pullPath = [repoRoot, PULLS_PATH_SEGMENT, number].join(API_PATH_SEPARATOR);
  const { expectedAuthor, policy } = request;

  const initialPull = await fetchRecord<MergeTargetPullRequest>(request, run, pullPath, target);
  const taskRef = getAutoTaskReference(initialPull.body, target);
  const task = parseTaskReference(taskRef, target);
  const headSha = getHeadSha(initialPull, target);
  checkSuppliedHeadSha(request.args, headSha, target);

  if (!expectedAuthor) refuseMerge(target, "expected forge account is required");
  if ((policy.requireCi || policy.requireBranchProtection) && policy.requiredChecks.length === 0) {
    refuseMerge(target, "task.requiredChecks must be configured");
  }

  const user = await fetchRecord<{ login?: unknown }>(request, run, USER_API_PATH, target);
  if (user.login !== expectedAuthor) refuseMerge(target, "wrong forge identity");

  const taskPath = [REPOS_PATH_SEGMENT, task.repo, ISSUES_PATH_SEGMENT, task.issue].join(API_PATH_SEPARATOR);
  const taskIssue = await fetchRecord<MergeTaskIssue>(request, run, taskPath, target);
  if (taskIssue.state !== "open" || taskIssue.pull_request) refuseMerge(target, "expected an open task issue");
  checkStrictLabels(taskIssue.labels, policy.needsHumanLabels, taskRef, target);

  if (policy.requirePlan) {
    if (!isNonNegativeInteger(taskIssue.comments)) refuseMerge(target, "incomplete or changed task comment list");
    const planComments = await fetchComments(
      request,
      run,
      [taskPath, COMMENTS_PATH_SEGMENT].join(API_PATH_SEPARATOR),
      target,
      taskIssue.comments,
    );
    if (planComments.length !== taskIssue.comments) refuseMerge(target, "incomplete or changed task comment list");
    const planProblem = checkPlanComments(planComments, {
      expectedAuthor,
      priorArtHeading: policy.priorArtHeading,
    });
    if (planProblem) refuseMerge(target, planProblem);
  }

  if (policy.requireBranchProtection) {
    const branchPath = [repoRoot, BRANCHES_PATH_SEGMENT, encodeURIComponent(policy.baseBranch)].join(
      API_PATH_SEPARATOR,
    );
    const branch = await fetchRecord<BranchProtection>(request, run, branchPath, target);
    const branchProblem = checkBranchProtection(branch, policy.requiredChecks);
    if (branchProblem) refuseMerge(target, branchProblem);
  }

  if (policy.requireCi) {
    const statusPath = [repoRoot, COMMITS_PATH_SEGMENT, headSha, STATUS_PATH_SEGMENT].join(
      API_PATH_SEPARATOR,
    );
    const status = await fetchRecord<CommitStatus>(request, run, statusPath, target);
    const ciProblem = checkCommitStatus(status, policy.requiredChecks);
    if (ciProblem) refuseMerge(target, ciProblem);
  }

  const prePull = await fetchRecord<MergeTargetPullRequest>(request, run, pullPath, target);
  if (prePull.head?.sha !== headSha) refuseMerge(target, "head changed before preflight");
  if (!isNonNegativeInteger(prePull.changed_files)) refuseMerge(target, "empty or incomplete diff");
  const files = await fetchPullFiles(
    request,
    run,
    [pullPath, FILES_PATH_SEGMENT].join(API_PATH_SEPARATOR),
    target,
    prePull.changed_files,
  );
  if (policy.requireReview && !isNonNegativeInteger(prePull.comments)) {
    refuseMerge(target, "incomplete or changed comment list");
  }
  const prComments = policy.requireReview
    ? await fetchComments(
        request,
        run,
        [repoRoot, ISSUES_PATH_SEGMENT, number, COMMENTS_PATH_SEGMENT].join(API_PATH_SEPARATOR),
        target,
        prePull.comments as number,
      )
    : [];
  if (policy.requireReview) {
    const reviewProblem = checkReviewComments(prComments, headSha, { expectedAuthor });
    if (reviewProblem) refuseMerge(target, reviewProblem);
  }

  const pull = await fetchRecord<MergeTargetPullRequest>(request, run, pullPath, target);
  if (policy.requireReview && (!isNonNegativeInteger(pull.comments) || prComments.length !== pull.comments)) {
    refuseMerge(target, "incomplete or changed comment list");
  }
  checkStrictLabels(pull.labels, policy.needsHumanLabels, target, target);
  const shapeProblem = checkPullRequestShape(pull, {
    repo: repositoryName,
    baseBranch: policy.baseBranch,
    sha: headSha,
    taskRef,
    expectedAuthor,
    needsHumanLabels: policy.needsHumanLabels,
  });
  if (shapeProblem) refuseMerge(target, shapeProblem);

  const fileProblem = checkPullRequestFiles(files, pull.changed_files as number, {
    protectedPaths: getProtectedPathsForRepo(
      policy.protectedPaths,
      policy.repositoryProtectedPaths,
      repositoryName,
    ),
    generatedPaths: policy.generatedPaths,
    maxChangedLines: policy.maxChangedLines,
    protectTests: policy.protectTests,
  });
  if (fileProblem) refuseMerge(target, fileProblem);

  const diff = await fetchApiOutput(request, run, `${pullPath}${DIFF_PATH_SUFFIX}`, target, false);
  let skipViolations: string[];
  let coverageProblem: string | undefined;
  try {
    coverageProblem = checkSourceDiffCoverage(
      diff,
      files as Array<{ filename: string; status: string; additions: number }>,
      policy.generatedPaths,
    );
    skipViolations = checkSkipMarkers(diff, policy.generatedPaths);
  } catch (error) {
    refuseMerge(target, (error as Error).message);
  }
  if (coverageProblem) refuseMerge(target, coverageProblem);
  if (skipViolations.length > 0) refuseMerge(target, skipViolations[0]);

  return headSha;
}
