import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getWorkspaceRoot } from "./config";
import {
  ALL_BRANCH_PUSH_OPTIONS,
  ALL_BRANCHES_GLOB,
  BRANCH_REF_PREFIX,
  FORCE_REFSPEC_PREFIX,
  GIT_COMMAND_TIMEOUT_MILLISECONDS,
  GIT_TOOL,
  PUSH_CURRENT_BRANCH_HINT,
  PUSH_GUARD_ARCHIVE_FILE_NAME,
  PUSH_GUARD_ARCHIVE_PREFIX,
  PUSH_GUARD_FAILED_PREFIX,
  PUSH_GUARD_TREE_DIRECTORY_NAME,
  PROTECTED_PUSH_BRANCHES,
  REFSPEC_SEPARATOR,
  REPO_OPTION,
  REPO_OPTION_PREFIX,
  TAG_REF_PREFIX,
  TAR_TOOL,
} from "../constants";
import { findTool, gitOutput, resolvePushRemote, splitGitOutput } from "./git";
import type { GitOutcome, runCommand } from "./git";
import {
  PUSH_OPTION_DEFINITIONS,
  parsePushArguments,
  pushOptionSpellings,
  type ParsedPushArguments,
} from "./policy";
import { formatRemoteLabel, isWikiRemoteUrl, parseRemote } from "./remote";
import { LayerError, type Config, type ParsedRemote, type RepoInfo } from "./types";

/** Git push options that leave the refs being pushed to the current branch. */
const SAFE_PUSH_OPTIONS = new Set(
  PUSH_OPTION_DEFINITIONS.flatMap((option) => {
    const spellings = pushOptionSpellings(option);
    if (option.safe) {
      const short = option.short ? [`-${option.short}`] : [];
      return [...short, ...spellings];
    }
    return option.safeNegated ? spellings.slice(1) : [];
  }),
);

/** Push options that delete a remote ref. */
const DELETE_PUSH_OPTIONS = new Set(
  PUSH_OPTION_DEFINITIONS.flatMap((option) =>
    option.deletes ? [...(option.short ? [`-${option.short}`] : []), option.long] : [],
  ),
);

/** Prefix of `--force-with-lease=<refname>:<expect>`, which leaves the ref being pushed unchanged. */
const FORCE_WITH_LEASE_PREFIX = "--force-with-lease=";

/** Push options that force-update the pushed ref. */
const FORCE_PUSH_OPTIONS = new Set(["--force", "-f", "--force-with-lease", "--force-if-includes"]);

/** Prefixes of force push options whose value is attached to the option. */
const FORCE_PUSH_OPTION_PREFIXES = ["--force-with-lease=", "--force-if-includes="];

/** Global git inputs from the push plan that the guard's own queries cannot mirror. */
export interface PushGuardOptions {
  /** Global `-c` and `--config-env` overrides before `push`. */
  configOverrides?: string[];
  /** Global options that select another repository or namespace. */
  repositoryOptions?: string[];
  /** Git environment the push will run with. */
  env?: NodeJS.ProcessEnv;
}

/**
 * Vets a push to a repository listed under `checkouts` by extracting the
 * checkout's HEAD tree and running the configured guard over it, refusing
 * unsupported push forms and configuration and throwing a LayerError carrying
 * the guard's output when the guard fails. `pushArgs` are the git arguments
 * after `push`; the guard runs from the workspace root through `run`.
 */
export async function runPushGuard(
  config: Config,
  repo: RepoInfo,
  pushArgs: string[],
  run: typeof runCommand,
  options: PushGuardOptions = {},
): Promise<void> {
  const pushGuard = config.push_guard;
  const gitEnv = options.env ?? process.env;
  const parsed = parsePushArguments(pushArgs);
  const branch = repo.branch;

  refuseProtectedPushDestinations(config, parsed, pushArgs, branch, repo.root, gitEnv, options);

  if (!pushGuard || pushGuard.length === 0) return;

  refuseGuardGlobalOptions(options);
  if (!branch) throw unsupportedPushError("detached HEAD");
  validatePushOptions(parsed.options);

  const remoteName = parsed.positionals[0] ?? resolvePushRemote(repo.root, branch, gitEnv);
  validateRemoteSettings(repo.root, remoteName, gitEnv);
  validatePushPositionals(parsed.positionals, parsed.options, branch, repo.root, gitEnv);
  const remotes = resolveGuardedRemotes(config, repo.root, remoteName, gitEnv);
  if (remotes.length === 0) return;

  const archiveDirectory = mkdtempSync(join(tmpdir(), PUSH_GUARD_ARCHIVE_PREFIX));
  try {
    const treeDirectory = extractHead(repo.root, archiveDirectory, gitEnv);
    const [program, ...argv] = pushGuard;
    for (const remote of remotes) {
      const extraArgs = getCheckoutGuardArguments(config, remote);
      const outcome = await run(program, getWorkspaceRoot(), [...argv, treeDirectory, ...extraArgs]);
      if (!outcome.ok) throw guardFailure(remote, outcome);
    }
  } finally {
    rmSync(archiveDirectory, { recursive: true, force: true });
  }
}

/** Returns any extra `push_guard_args` configured for `remote`, matched case-insensitively. */
function getCheckoutGuardArguments(config: Config, remote: ParsedRemote): string[] {
  const target = formatRemoteLabel(remote).toLowerCase();
  for (const [label, args] of Object.entries(config.push_guard_args ?? {})) {
    if (label.toLowerCase() === target) return args;
  }
  return [];
}

/** Refuses global git options the guard's own git queries would not see. */
function refuseGuardGlobalOptions(options: PushGuardOptions): void {
  const override = options.configOverrides?.[0];
  if (override !== undefined) throw unsupportedPushError(`git config override ${override}`);
  const repositoryOption = options.repositoryOptions?.[0];
  if (repositoryOption !== undefined) throw unsupportedPushError(`global option ${repositoryOption}`);
}

/** Refuses push options outside the allowlist, including clustered short options. */
function validatePushOptions(options: string[]): void {
  for (const option of options) {
    if (!isAllowedPushOption(option)) throw unsupportedPushError(`option ${option}`);
  }
}

/** Refuses a push repository that is not a named remote or a refspec that is not the current branch's HEAD or a tag. */
function validatePushPositionals(
  positionals: string[],
  options: string[],
  branch: string,
  checkoutPath: string,
  gitEnv: NodeJS.ProcessEnv,
): void {
  if (positionals.length > 2) throw unsupportedPushError("multiple refspecs");
  const [repository, refspec] = positionals;
  if (repository !== undefined && !getRemoteNames(checkoutPath, gitEnv).includes(repository)) {
    throw unsupportedPushError(`repository ${repository} is not a named remote`);
  }
  if (
    refspec !== undefined &&
    !isCurrentHeadRefspec(refspec, branch) &&
    !isTagRefspec(refspec, options, checkoutPath, gitEnv)
  ) {
    throw unsupportedPushError(`refspec ${refspec}`);
  }
}

/** Reads the names `git remote` knows for a checkout. */
function getRemoteNames(checkoutPath: string, gitEnv: NodeJS.ProcessEnv): string[] {
  return splitGitOutput(gitOutput(checkoutPath, ["remote"], gitEnv));
}

/** Reports whether an option only adjusts a push of the current branch. */
function isAllowedPushOption(option: string): boolean {
  if (SAFE_PUSH_OPTIONS.has(option)) return true;
  return option.startsWith(FORCE_WITH_LEASE_PREFIX) && option.length > FORCE_WITH_LEASE_PREFIX.length;
}

/** Reports whether a refspec names the current branch or its HEAD, without a destination. */
function isCurrentHeadRefspec(refspec: string, branch: string): boolean {
  return refspec === "HEAD" || refspec === branch || refspec === `refs/heads/${branch}`;
}

/** Reports whether a refspec pushes only a tag: an explicit tag ref, HEAD into a tag ref, or a bare name resolving to a local tag. Globs, deletions, revision expressions and forced updates never pass. */
function isTagRefspec(
  refspec: string,
  options: string[],
  checkoutPath: string,
  gitEnv: NodeJS.ProcessEnv,
): boolean {
  if (refspec.includes("*") || hasForcePushOption(options)) return false;
  const parts = refspec.split(":");
  if (parts.length > 2) return false;
  const [source, destination] = parts;
  if (destination !== undefined) {
    return (
      (source === "HEAD" || isExistingTagRef(source, checkoutPath, gitEnv)) &&
      isValidTagRef(destination, checkoutPath, gitEnv)
    );
  }
  if (isValidTagRef(source, checkoutPath, gitEnv)) return isExistingTagRef(source, checkoutPath, gitEnv);
  if (source.startsWith("+") || source.startsWith("refs/")) return false;
  return refExists(`${TAG_REF_PREFIX}${source}`, checkoutPath, gitEnv);
}

/** Reports whether a ref names a tag in full and is a well-formed ref. */
function isValidTagRef(ref: string, checkoutPath: string, gitEnv: NodeJS.ProcessEnv): boolean {
  return isExplicitTagRef(ref) && gitOutput(checkoutPath, ["check-ref-format", ref], gitEnv) !== null;
}

/** Reports whether a ref names an existing local tag. Without this, a branch named like the tag ref could be resolved instead. */
function isExistingTagRef(ref: string, checkoutPath: string, gitEnv: NodeJS.ProcessEnv): boolean {
  return isValidTagRef(ref, checkoutPath, gitEnv) && refExists(ref, checkoutPath, gitEnv);
}

/** Reports whether a ref exists in a checkout. */
function refExists(ref: string, checkoutPath: string, gitEnv: NodeJS.ProcessEnv): boolean {
  return gitOutput(checkoutPath, ["show-ref", "--verify", "--quiet", ref], gitEnv) !== null;
}

/** Reports whether a remote-tracking branch ref exists locally. */
function hasRemoteBranch(
  remoteName: string,
  branch: string,
  checkoutPath: string,
  gitEnv: NodeJS.ProcessEnv,
): boolean {
  return refExists(`refs/remotes/${remoteName}/${branch}`, checkoutPath, gitEnv);
}

/** Returns the branch names a ref updates when pushed, expanding HEAD and globs. */
function getRefDestinationBranches(ref: string, branch: string | undefined): string[] {
  if (ref === "HEAD") return branch ? [branch] : [];
  if (ref.startsWith(TAG_REF_PREFIX)) return [];
  if (ref.startsWith(BRANCH_REF_PREFIX)) {
    const name = ref.slice(BRANCH_REF_PREFIX.length);
    return name === ALL_BRANCHES_GLOB ? [...PROTECTED_PUSH_BRANCHES] : [name];
  }
  if (ref === ALL_BRANCHES_GLOB) return [...PROTECTED_PUSH_BRANCHES];
  return [ref];
}

/** Returns the branch names a refspec updates on the remote. */
function getRefspecDestinationBranches(refspec: string, branch: string | undefined): string[] {
  const unforced = refspec.startsWith(FORCE_REFSPEC_PREFIX)
    ? refspec.slice(FORCE_REFSPEC_PREFIX.length)
    : refspec;
  const [source, destination] = unforced.split(REFSPEC_SEPARATOR);
  if (source === "" && destination === "") return [...PROTECTED_PUSH_BRANCHES];
  if (destination !== undefined) return getRefDestinationBranches(destination, branch);
  return getRefDestinationBranches(source, branch);
}

/** Reports whether a branch-name pattern with `*` globs matches a branch name. */
function matchesDestinationPattern(pattern: string, branch: string): boolean {
  const segments = pattern.split(ALL_BRANCHES_GLOB);
  if (segments.length === 1) return pattern === branch;
  const lastSegment = segments[segments.length - 1];
  if (!branch.startsWith(segments[0])) return false;
  if (!branch.endsWith(lastSegment)) return false;
  if (branch.length < segments[0].length + lastSegment.length) return false;
  let position = segments[0].length;
  for (const segment of segments.slice(1, -1)) {
    const found = branch.indexOf(segment, position);
    if (found === -1) return false;
    position = found + segment.length;
  }
  return position + lastSegment.length <= branch.length;
}

/** Adds every protected branch matched by a push destination pattern to `destinations`. */
function addProtectedDestinations(destinations: Set<string>, destination: string): void {
  for (const branch of PROTECTED_PUSH_BRANCHES) {
    const qualifiedBranch = `${BRANCH_REF_PREFIX}${branch}`;
    const matchesName = matchesDestinationPattern(destination, branch);
    const matchesQualified = matchesDestinationPattern(destination, qualifiedBranch);
    if (matchesName || matchesQualified) destinations.add(branch);
  }
}

/** Returns the protected branches a push updates on the remote. */
function getProtectedPushDestinations(
  parsed: ParsedPushArguments,
  branch: string | undefined,
): string[] {
  const destinations = new Set<string>();
  if (parsed.options.some((option) => ALL_BRANCH_PUSH_OPTIONS.includes(option))) {
    for (const protectedBranch of PROTECTED_PUSH_BRANCHES) {
      addProtectedDestinations(destinations, protectedBranch);
    }
  }
  const refspecs = parsed.positionals.slice(1);
  if (refspecs.length === 0) {
    if (branch) addProtectedDestinations(destinations, branch);
    return [...destinations];
  }
  for (const refspec of refspecs) {
    for (const destination of getRefspecDestinationBranches(refspec, branch)) {
      addProtectedDestinations(destinations, destination);
    }
  }
  return [...destinations];
}

/** Returns the repository named by a `--repo` push option, if any. */
function getRepoOptionValue(options: string[]): string | undefined {
  const option = options.find((entry) => entry.startsWith(REPO_OPTION_PREFIX));
  return option?.slice(REPO_OPTION_PREFIX.length);
}

/** Returns the repository a push names explicitly, through `--repo` or as its first positional. */
function getPushRepository(parsed: ParsedPushArguments, pushArgs: string[]): string | undefined {
  if (parsed.positionals[0] !== undefined) return parsed.positionals[0];
  const attached = getRepoOptionValue(parsed.options);
  if (attached !== undefined) return attached;
  for (let index = 0; index < pushArgs.length; index++) {
    if (pushArgs[index] === "--") return undefined;
    if (pushArgs[index] === REPO_OPTION) return pushArgs[index + 1];
  }
  return undefined;
}

/** Throws the refusal for a direct push to a protected branch the remote already has. */
function throwProtectedPushRefusal(destination: string): never {
  throw new LayerError(
    `refusing direct push to ${destination}; deliver via a pull request from a worktree branch `
    + "(direct pushes are allowed only while the remote branch does not exist)",
  );
}

/** Reports whether a push updates only known wiki remotes without forcing, deleting, globbing, or overriding config. */
function isSafeWikiPush(
  config: Config,
  parsed: ParsedPushArguments,
  remoteName: string,
  isNamedRemote: boolean,
  checkoutPath: string,
  gitEnv: NodeJS.ProcessEnv,
  options: PushGuardOptions,
): boolean {
  if (!isNamedRemote) return false;
  if (parsed.uncertain) return false;
  if ((options.configOverrides?.length ?? 0) > 0) return false;
  if ((options.repositoryOptions?.length ?? 0) > 0) return false;
  if (hasForcePushOption(parsed.options)) return false;
  if (parsed.options.some((option) => DELETE_PUSH_OPTIONS.has(option))) return false;
  if (parsed.options.some((option) => ALL_BRANCH_PUSH_OPTIONS.includes(option))) return false;
  const refspecs = parsed.positionals.slice(1);
  if (
    refspecs.some(
      (refspec) =>
        refspec.startsWith(FORCE_REFSPEC_PREFIX) ||
        refspec.startsWith(REFSPEC_SEPARATOR) ||
        refspec.includes(ALL_BRANCHES_GLOB),
    )
  ) {
    return false;
  }
  if (getUnsafeRemoteSetting(checkoutPath, remoteName, gitEnv) !== null) return false;
  let urls: string[];
  try {
    urls = getPushUrls(checkoutPath, remoteName, gitEnv);
  } catch (error) {
    if (error instanceof LayerError) return false;
    throw error;
  }
  return urls.every((url) => isWikiRemoteUrl(url, config.hosts));
}

/** Refuses a push whose destinations include a protected branch the remote already has. */
function refuseProtectedPushDestinations(
  config: Config,
  parsed: ParsedPushArguments,
  pushArgs: string[],
  branch: string | undefined,
  checkoutPath: string,
  gitEnv: NodeJS.ProcessEnv,
  options: PushGuardOptions,
): void {
  const destinations = getProtectedPushDestinations(parsed, branch);
  if (destinations.length === 0) return;
  const repository = getPushRepository(parsed, pushArgs);
  const remoteName = repository ?? resolvePushRemote(checkoutPath, branch, gitEnv);
  const isNamedRemote = repository === undefined
    || getRemoteNames(checkoutPath, gitEnv).includes(repository);
  // Forge wikis have no pull requests, so allow non-destructive updates to their default branch.
  if (isSafeWikiPush(config, parsed, remoteName, isNamedRemote, checkoutPath, gitEnv, options)) return;
  for (const destination of destinations) {
    if (!isNamedRemote || hasRemoteBranch(remoteName, destination, checkoutPath, gitEnv)) {
      throwProtectedPushRefusal(destination);
    }
  }
}

/** Reports whether any push option force-updates the pushed ref. */
function hasForcePushOption(options: string[]): boolean {
  return options.some(
    (option) =>
      FORCE_PUSH_OPTIONS.has(option) ||
      FORCE_PUSH_OPTION_PREFIXES.some((prefix) => option.startsWith(prefix)),
  );
}

/** Reports whether a ref names a tag in full, with a non-empty tag name. */
function isExplicitTagRef(ref: string): boolean {
  return ref.startsWith(TAG_REF_PREFIX) && ref.length > TAG_REF_PREFIX.length;
}

/** Returns a description of the first git setting that makes a push send refs beyond HEAD, or null if none. */
function getUnsafeRemoteSetting(checkoutPath: string, remoteName: string, gitEnv: NodeJS.ProcessEnv): string | null {
  if (gitOutput(checkoutPath, ["config", "--bool", "--get", `remote.${remoteName}.mirror`], gitEnv) === "true") {
    return `remote ${remoteName} has mirror set`;
  }
  if (gitOutput(checkoutPath, ["config", "--get-all", `remote.${remoteName}.push`], gitEnv) !== null) {
    return `remote ${remoteName} has a push refspec`;
  }
  if ((gitOutput(checkoutPath, ["config", "--get", "push.default"], gitEnv) ?? "").toLowerCase() === "matching") {
    return "push.default is matching";
  }
  if (gitOutput(checkoutPath, ["config", "--bool", "--get", "push.followTags"], gitEnv) === "true") {
    return "push.followTags is true";
  }
  return null;
}

/** Refuses git settings that would make a push send refs beyond the current branch's HEAD. */
function validateRemoteSettings(checkoutPath: string, remoteName: string, gitEnv: NodeJS.ProcessEnv): void {
  const detail = getUnsafeRemoteSetting(checkoutPath, remoteName, gitEnv);
  if (detail !== null) throw unsupportedPushError(detail);
}

/** Returns every distinct guarded checkout remote matched by any push URL of `remoteName`. */
function resolveGuardedRemotes(
  config: Config,
  checkoutPath: string,
  remoteName: string,
  gitEnv: NodeJS.ProcessEnv,
): ParsedRemote[] {
  const checkouts = new Set(Object.values(config.checkouts ?? {}).map((label) => label.toLowerCase()));
  const seen = new Set<string>();
  const guarded: ParsedRemote[] = [];
  for (const url of getPushUrls(checkoutPath, remoteName, gitEnv)) {
    const remote = parseRemote(url, config.hosts);
    if (!remote) throw unsupportedPushError(`push URL ${url} is not a known remote`);
    const label = formatRemoteLabel(remote).toLowerCase();
    if (!checkouts.has(label) || seen.has(label)) continue;
    seen.add(label);
    guarded.push(remote);
  }
  return guarded;
}

/** Returns every push URL configured for a remote, expanding `pushInsteadOf`. */
function getPushUrls(checkoutPath: string, remoteName: string, gitEnv: NodeJS.ProcessEnv): string[] {
  const urls = splitGitOutput(gitOutput(checkoutPath, ["remote", "get-url", "--push", "--all", remoteName], gitEnv));
  if (urls.length === 0) throw unsupportedPushError(`cannot read push URL for remote ${remoteName}`);
  return urls;
}

/** Extracts the checkout's HEAD tree into a private directory and returns its path. */
function extractHead(checkoutPath: string, archiveDirectory: string, gitEnv: NodeJS.ProcessEnv): string {
  const archivePath = join(archiveDirectory, PUSH_GUARD_ARCHIVE_FILE_NAME);
  const treeDirectory = join(archiveDirectory, PUSH_GUARD_TREE_DIRECTORY_NAME);
  mkdirSync(treeDirectory);
  try {
    execFileSync(findTool(GIT_TOOL), ["archive", "--format=tar", `--output=${archivePath}`, "HEAD"], {
      cwd: checkoutPath,
      stdio: ["ignore", "ignore", "pipe"],
      env: gitEnv,
    });
    execFileSync(findTool(TAR_TOOL), ["-xf", archivePath, "-C", treeDirectory], {
      stdio: ["ignore", "ignore", "pipe"],
    });
  } catch (error) {
    throw new LayerError(`cannot archive HEAD of ${checkoutPath}: ${(error as Error).message}`);
  }
  return treeDirectory;
}

function guardFailure(remote: ParsedRemote, outcome: GitOutcome): LayerError {
  const timeout = outcome.timedOut ? ` timed out after ${GIT_COMMAND_TIMEOUT_MILLISECONDS} ms` : "";
  return new LayerError(`${PUSH_GUARD_FAILED_PREFIX} for ${formatRemoteLabel(remote)}${timeout}: ${outcome.output}`);
}

function unsupportedPushError(detail: string): LayerError {
  return new LayerError(`push guard refused ${detail}; ${PUSH_CURRENT_BRANCH_HINT}`);
}
