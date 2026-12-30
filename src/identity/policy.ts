import { realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";

import { getOptionValues, splitArguments } from "./command-line";
import {
  ARG_METHOD,
  ARG_RAW_FIELD,
  BASE_BRANCH_OPTION,
  BASE_BRANCH_SHORT_OPTION,
  END_OF_OPTIONS_TOKEN,
  FORGE_API,
  FORGE_GITHUB,
  GH_TOOL,
  GITHUB_API_BODY_FIELD_PREFIX,
  GITHUB_COMMENT_PATCH_PATH_PATTERN,
  GITHUB_HOSTNAME,
  GT_TOOL,
  HEAD_BRANCH_OPTION,
  HEAD_BRANCH_SHORT_OPTION,
  HELP_FLAGS,
  HTTP_METHOD_PATCH,
  MATCH_HEAD_COMMIT_OPTION,
  PUSH_HELP_FLAGS,
  REPO_OPTIONS,
  STATUS_HINT,
} from "../constants";
import { formatRepoName } from "./remote";
import { LayerError, type ParsedRemote, type Use } from "./types";

/** Definition of one git push option, shared by argument parsing and guard validation. */
export interface PushOptionDefinition {
  /** Long option name, without a `--no-` prefix. */
  long: string;
  /** Short option letter, if the option has one. */
  short?: string;
  /** Whether git accepts the `--no-` form as the same option. */
  negatable?: boolean;
  /** Whether the option consumes the following argument as its value. */
  takesValue?: boolean;
  /** Whether the guard allows this option and, when negatable, its negated form. */
  safe?: boolean;
  /** Whether the guard allows the negated form when the positive form is not safe. */
  safeNegated?: boolean;
  /** Whether the option deletes a remote ref. */
  deletes?: boolean;
}

/** Every git push option, with the value, negation and guard properties the planner needs. */
export const PUSH_OPTION_DEFINITIONS: readonly PushOptionDefinition[] = [
  { long: "--verbose", short: "v", negatable: true, safe: true },
  { long: "--quiet", short: "q", negatable: true, safe: true },
  { long: "--repo", negatable: true, takesValue: true },
  { long: "--all", negatable: true },
  { long: "--branches", negatable: true },
  { long: "--mirror", negatable: true },
  { long: "--delete", short: "d", negatable: true, deletes: true },
  { long: "--tags", negatable: true, safeNegated: true },
  { long: "--dry-run", short: "n", negatable: true, safe: true },
  { long: "--porcelain", negatable: true, safe: true },
  { long: "--force", short: "f", negatable: true, safe: true },
  { long: "--force-with-lease", negatable: true, safe: true },
  { long: "--force-if-includes", negatable: true, safe: true },
  { long: "--recurse-submodules", negatable: true, takesValue: true },
  { long: "--thin", negatable: true, safe: true },
  { long: "--receive-pack", negatable: true, takesValue: true },
  { long: "--exec", negatable: true, takesValue: true },
  { long: "--set-upstream", short: "u", negatable: true, safe: true },
  { long: "--progress", negatable: true, safe: true },
  { long: "--prune", negatable: true },
  { long: "--follow-tags", negatable: true, safeNegated: true },
  { long: "--signed", negatable: true },
  { long: "--atomic", negatable: true, safe: true },
  { long: "--push-option", short: "o", negatable: true, takesValue: true },
  { long: "--verify", negatable: true, safe: true },
  { long: "--ipv4", short: "4", safe: true },
  { long: "--ipv6", short: "6", safe: true },
];

/** git push options that consume the next argument as their value. */
export const PUSH_VALUE_OPTIONS = new Set(
  PUSH_OPTION_DEFINITIONS.flatMap((option) =>
    option.takesValue ? [option.long, ...(option.short ? [`-${option.short}`] : [])] : [],
  ),
);

/** git push short options that do not take a value; `-h` is handled as help. */
const PUSH_FLAG_SHORT_OPTIONS = new Set(
  PUSH_OPTION_DEFINITIONS.flatMap((option) => (option.short && !option.takesValue ? [option.short] : [])),
);

/** Returns the long spellings of a push option: its name and, when negatable, its `--no-` form. */
export function pushOptionSpellings(option: PushOptionDefinition): string[] {
  return option.negatable ? [option.long, `--no-${option.long.slice(2)}`] : [option.long];
}

/** Every long option git push accepts, including negated forms. */
const PUSH_LONG_OPTIONS = new Set(PUSH_OPTION_DEFINITIONS.flatMap(pushOptionSpellings));

/** Parsed arguments after `git push`: options, positionals, help and whether parsing was uncertain. */
export interface ParsedPushArguments {
  options: string[];
  positionals: string[];
  help: boolean;
  uncertain: boolean;
}

/** Parses git push arguments, honoring short option clusters and unambiguous long option abbreviations. */
export function parsePushArguments(args: string[]): ParsedPushArguments {
  const state: ParsedPushArguments = { options: [], positionals: [], help: false, uncertain: false };
  let endOfOptions = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (endOfOptions || !arg.startsWith("-") || arg === "-") {
      state.positionals.push(arg);
      continue;
    }
    if (arg === "--") {
      endOfOptions = true;
      continue;
    }
    if (arg.startsWith("--")) {
      if (parsePushLongArgument(arg, state)) index++;
      continue;
    }
    if (parsePushShortArgument(arg, state)) index++;
  }
  return { ...state, help: state.help && !state.uncertain };
}

/** Parses one long push option and reports whether it consumes the following argument. */
function parsePushLongArgument(arg: string, state: ParsedPushArguments): boolean {
  if (PUSH_HELP_FLAGS.includes(arg)) {
    state.help = true;
    state.options.push(arg);
    return false;
  }

  const equals = arg.indexOf("=");
  const name = equals >= 0 ? arg.slice(0, equals) : arg;
  const value = equals >= 0 ? arg.slice(equals + 1) : undefined;
  const option = canonicalPushLongOption(name);
  if (!option) {
    state.uncertain = true;
    state.options.push(arg);
    return false;
  }

  state.options.push(value === undefined ? option : `${option}=${value}`);
  return value === undefined && PUSH_VALUE_OPTIONS.has(option);
}

/** Returns the full long push option for an exact or unambiguous abbreviated name, or null. */
function canonicalPushLongOption(name: string): string | null {
  if (PUSH_LONG_OPTIONS.has(name)) return name;
  const matches = [...PUSH_LONG_OPTIONS].filter((option) => option.startsWith(name));
  return matches.length === 1 ? matches[0] : null;
}

/** Parses one short push option cluster and reports whether it consumes the following argument. */
function parsePushShortArgument(arg: string, state: ParsedPushArguments): boolean {
  for (let position = 1; position < arg.length; position++) {
    const letter = arg[position];
    if (PUSH_HELP_FLAGS.includes(`-${letter}`)) {
      state.help = true;
      state.options.push(`-${letter}`);
      continue;
    }
    if (PUSH_VALUE_OPTIONS.has(`-${letter}`)) {
      state.options.push(`-${letter}`);
      return position === arg.length - 1;
    }
    if (!PUSH_FLAG_SHORT_OPTIONS.has(letter)) {
      state.uncertain = true;
      state.options.push(`-${letter}`);
      continue;
    }
    state.options.push(`-${letter}`);
  }
  return false;
}

/** git config options that take the next argument as their value. */
const CONFIG_VALUE_OPTIONS = new Set(["--type", "--default"]);
/** git config options that make the command a read. */
const CONFIG_READ_OPTIONS = new Set(["--get", "--get-all", "--get-regexp", "--list", "-l"]);
/** gh and gt options whose value must not be read as the command or subcommand. */
const FORGE_VALUE_OPTIONS = new Set([
    "--repo",
    "-R",
    "--host",
    "--hostname",
    "--user",
    "--jq",
    "--template",
    "--csv",
    "--body",
    "-b",
    "--title",
    "-t",
    BASE_BRANCH_OPTION,
    BASE_BRANCH_SHORT_OPTION,
    HEAD_BRANCH_OPTION,
    HEAD_BRANCH_SHORT_OPTION,
    "--label",
    "-l",
    "--assignee",
    "-a",
    "--reviewer",
    "-r",
    "--milestone",
    "-m",
    "--limit",
    "-L",
    "--state",
    "-s",
    "--author",
    "--search",
    "--web",
    "-w",
    "--editor",
    "-e",
    MATCH_HEAD_COMMIT_OPTION,
]);

export type Access = "read" | "write" | "commit" | "push" | "create" | "deny";

export interface ToolPlan {
  access: Access;
  use?: Use;
  selection: boolean;
  reason?: string;
}

export interface GitPlan extends ToolPlan {
  cwd: string;
  subcommand: string;
  /** Arguments after `push`, set on push plans so the guard can vet the push. */
  pushArgs?: string[];
  /** Global `-c`/`--config-env` overrides before the subcommand. */
  configOverrides?: string[];
  /** Global options that make git read another repository or namespace. */
  repositoryOptions?: string[];
  /** True when the parsed invocation only asks git for help or its version. */
  help?: boolean;
}

export interface GitPlanOptions {
  /** Resolve `-C` paths physically and refuse paths that are not directories (used with a push guard). */
  resolvePhysicalDirectories?: boolean;
}

/** Global git options that select another repository or namespace. */
const REPOSITORY_OPTIONS = ["--git-dir", "--work-tree", "--namespace"];
const REPOSITORY_OPTION_NAMES = new Set(REPOSITORY_OPTIONS);
const REPOSITORY_ASSIGNMENT = new RegExp(`^(${REPOSITORY_OPTIONS.join("|")})=`);
/** Global git flag that makes git treat the current directory as a bare repository. */
const REPOSITORY_FLAGS = new Set(["--bare"]);

/** Global git options that consume the following argument as their value. */
const GIT_VALUE_OPTIONS = new Set([
  "-C",
  "-c",
  ...REPOSITORY_OPTIONS,
  "--config-env",
  "--exec-path",
  "--super-prefix",
  "--shallow-file",
  "--attr-source",
]);

const CONFIG_WRITE_FLAGS = new Set([
  "--set",
  "--add",
  "--unset",
  "--unset-all",
  "--replace-all",
  "--remove-section",
  "--rename-section",
  "--edit",
  "--set-all",
]);

const GIT_READ = new Set([
  "status",
  "log",
  "diff",
  "show",
  "rev-parse",
  "ls-files",
  "ls-tree",
  "blame",
  "grep",
  "cat-file",
  "for-each-ref",
  "shortlog",
  "whatchanged",
  "describe",
  "merge-base",
  "name-rev",
  "count-objects",
  "fsck",
  "show-ref",
  "check-ignore",
  "check-attr",
  "var",
  "version",
  "help",
  "archive",
  "bundle",
  "format-patch",
  "range-diff",
  "request-pull",
  "verify-commit",
  "verify-tag",
  "diff-tree",
  "diff-index",
  "diff-files",
]);

const GIT_COMMIT = new Set(["commit", "merge", "rebase", "cherry-pick", "revert", "am"]);
const GIT_WRITE = new Set([
  "add",
  "apply",
  "checkout",
  "clean",
  "filter-branch",
  "gc",
  "maintenance",
  "mv",
  "notes",
  "prune",
  "reflog",
  "replace",
  "repack",
  "reset",
  "restore",
  "rm",
  "sparse-checkout",
  "stash",
  "switch",
  "tag",
  "update-ref",
  "symbolic-ref",
  "submodule",
  "worktree",
  "branch",
  "remote",
  "config",
]);
const GIT_CREATE = new Set(["clone", "init"]);

export function planGit(args: string[], cwd: string, options: GitPlanOptions = {}): GitPlan {
  let directory = cwd;
  const configOverrides: string[] = [];
  const repositoryOptions: string[] = [];
  let help = false;
  let index = 0;

  while (index < args.length) {
    const arg = args[index];
    if (arg === "--") {
      index++;
      break;
    }
    if (!arg.startsWith("-")) break;
    if (HELP_FLAGS.includes(arg)) {
      help = true;
      index++;
      continue;
    }

    if (arg === "-C" || arg.startsWith("-C") && arg.length > 2) {
      const value = arg === "-C" ? args[++index] : arg.slice(2);
      if (value === undefined) throw new LayerError("git -C needs a path");
      directory = options.resolvePhysicalDirectories
        ? resolvePhysicalDirectory(directory, value)
        : resolve(directory, value);
      index++;
      continue;
    }
    if (arg === "-c" || arg === "--config-env") {
      const value = args[++index];
      if (!value) throw new LayerError(`git ${arg} needs a value`);
      configOverrides.push(value);
      index++;
      continue;
    }
    if (arg.startsWith("-c") && arg.length > 2) {
      configOverrides.push(arg.slice(2));
      index++;
      continue;
    }
    if (arg.startsWith("--config-env=")) {
      configOverrides.push(arg.slice("--config-env=".length));
      index++;
      continue;
    }
    if (REPOSITORY_OPTION_NAMES.has(arg)) {
      const value = args[++index];
      if (!value) throw new LayerError(`git ${arg} needs a value`);
      repositoryOptions.push(arg);
      index++;
      continue;
    }
    const repositoryAssignment = REPOSITORY_ASSIGNMENT.exec(arg);
    if (repositoryAssignment) {
      repositoryOptions.push(repositoryAssignment[1]);
      index++;
      continue;
    }
    if (REPOSITORY_FLAGS.has(arg)) {
      repositoryOptions.push(arg);
      index++;
      continue;
    }
    if (GIT_VALUE_OPTIONS.has(arg)) {
      index += 2;
      continue;
    }
    index++;
  }

  const globalOptions = { configOverrides, repositoryOptions };
  const subcommand = args[index] ?? "";
  const subArgs = args.slice(index + 1);
  const firstSubArg = subArgs[0];
  const subcommandHelp =
    subcommand === "push"
      ? parsePushArguments(subArgs).help
      : firstSubArg !== undefined && HELP_FLAGS.includes(firstSubArg);
  if (help || subcommandHelp) {
    return { cwd: directory, subcommand, access: "read", selection: false, help: true, ...globalOptions };
  }

  for (const override of configOverrides) {
    const key = override.split("=", 1)[0].toLowerCase();
    if (
      key.startsWith("user.") ||
      key.startsWith("author.") ||
      key.startsWith("committer.") ||
      key.startsWith("credential.") ||
      key.startsWith("url.") ||
      key.startsWith("remote.") ||
      key.startsWith("http.") ||
      key === "core.sshcommand" ||
      key === "gpg.program" ||
      key === "commit.gpgsign"
    ) {
      throw new LayerError(`git -c ${override} would bypass the identity layer`);
    }
  }

  const rejectAuthor = subArgs.some(
    (arg) => arg === "--author" || arg.startsWith("--author=") || arg === "--committer" || arg.startsWith("--committer="),
  );
  if (rejectAuthor) {
    throw new LayerError(`--author/--committer are owned by the identity layer; ${STATUS_HINT}`);
  }

  if (!subcommand || subcommand === "--version" || subcommand === "-v" || subcommand === "--help" || subcommand === "-h") {
    return { cwd: directory, subcommand, access: "read", selection: false, ...globalOptions };
  }

  if (GIT_CREATE.has(subcommand)) {
    return { cwd: directory, subcommand, access: "create", selection: false, ...globalOptions };
  }
  if (GIT_READ.has(subcommand)) {
    return { cwd: directory, subcommand, access: "read", selection: false, ...globalOptions };
  }
  if (subcommand === "config") return { ...planGitConfig(directory, subArgs), ...globalOptions };
  if (subcommand === "remote") return { ...planGitRemote(directory, subArgs), ...globalOptions };
  if (subcommand === "branch" || subcommand === "tag" || subcommand === "stash" || subcommand === "worktree" || subcommand === "submodule" || subcommand === "notes") {
    return { ...planGitSubcommand(directory, subcommand, subArgs), ...globalOptions };
  }
  if (subcommand === "fetch" || subcommand === "pull" || subcommand === "ls-remote") {
    return { cwd: directory, subcommand, access: "read", use: "read", selection: true, ...globalOptions };
  }
  if (subcommand === "push") {
    return {
      cwd: directory,
      subcommand,
      access: "push",
      use: "push",
      selection: true,
      pushArgs: subArgs,
      ...globalOptions,
    };
  }
  if (GIT_COMMIT.has(subcommand)) {
    return { cwd: directory, subcommand, access: "commit", use: "commit", selection: true, ...globalOptions };
  }
  if (GIT_WRITE.has(subcommand)) {
    return { cwd: directory, subcommand, access: "write", use: "write", selection: true, ...globalOptions };
  }

  return {
    cwd: directory,
    subcommand,
    access: "deny",
    selection: true,
    reason: `unsupported git command: git ${subcommand}`,
    ...globalOptions,
  };
}

function resolvePhysicalDirectory(directory: string, value: string): string {
  try {
    let current = isAbsolute(value) ? parse(value).root : realpathSync(directory);
    if (!statSync(current).isDirectory()) throw new Error("not a directory");
    for (const component of value.split("/")) {
      if (!component || component === ".") continue;
      if (component === "..") {
        current = dirname(current);
        continue;
      }
      current = realpathSync(join(current, component));
      if (!statSync(current).isDirectory()) throw new Error("not a directory");
    }
    if (!statSync(current).isDirectory()) throw new Error("not a directory");
    return current;
  } catch {
    throw new LayerError(`git -C ${value} is not an accessible directory`);
  }
}

function planGitConfig(cwd: string, args: string[]): GitPlan {
  const write = args.some((arg) => CONFIG_WRITE_FLAGS.has(arg)) || hasConfigValue(args);
  if (args.includes("--global") || args.includes("--system")) {
    return { cwd, subcommand: "config", access: "deny", selection: true, reason: "the identity layer does not allow git config writes" };
  }
  if (write) {
    return { cwd, subcommand: "config", access: "deny", selection: true, reason: "the identity layer owns git config; use it to read only" };
  }
  return { cwd, subcommand: "config", access: "read", selection: false };
}

function hasConfigValue(args: string[]): boolean {
  const { options, positionals } = splitArguments(args, CONFIG_VALUE_OPTIONS);
  if (options.some((option) => CONFIG_READ_OPTIONS.has(option))) return false;
  return positionals.length >= 2;
}

function planGitRemote(cwd: string, args: string[]): GitPlan {
  if (args.length === 0 || args.some((arg) => ["-v", "--verbose", "get-url", "show"].includes(arg))) {
    return { cwd, subcommand: "remote", access: "read", selection: false };
  }
  return { cwd, subcommand: "remote", access: "deny", selection: true, reason: "the identity layer owns remotes; do not change them" };
}

function planGitSubcommand(cwd: string, subcommand: string, args: string[]): GitPlan {
  const first = args.find((arg) => !arg.startsWith("-"));
  const read =
    (subcommand === "branch" &&
      (!first || ["--list", "-a", "--show-current", "-v", "--contains", "--merged", "--no-merged"].some((a) => args.includes(a)))) ||
    (subcommand === "tag" && (!first || args.includes("--list") || args.includes("-l"))) ||
    (subcommand === "stash" && (first === "list" || first === "show")) ||
    (subcommand === "worktree" && first === "list") ||
    (subcommand === "submodule" && (!first || first === "status" || first === "summary")) ||
    (subcommand === "notes" && (first === "list" || first === "show"));

  if (read) return { cwd, subcommand, access: "read", selection: false };
  return { cwd, subcommand, access: "write", use: "write", selection: true };
}

export function planGh(args: string[], remote: ParsedRemote | null): ToolPlan {
  return planForgeCommand(GH_TOOL, args, remote, (label, command, subcommand, commandArgs) =>
    planGithubCommand(label, command, subcommand, commandArgs, remote),
  );
}

export function planGt(args: string[], remote: ParsedRemote | null): ToolPlan {
  return planForgeCommand(GT_TOOL, args, remote, planGiteaCommand);
}

/** Plans a gh or gt command: help is a read, `--repo` must match the checkout, the rest goes to the forge's planner. */
function planForgeCommand(
  tool: string,
  args: string[],
  remote: ParsedRemote | null,
  planCommand: (label: string, command: string, subcommand: string, args: string[]) => ToolPlan,
): ToolPlan {
  if (args.length === 0 || args.some((arg) => HELP_FLAGS.includes(arg))) {
    return { access: "read", selection: false };
  }
  checkRepoOption(args, remote);
  const { command, subcommand } = commandAndSubcommand(args);
  return planCommand(`${tool} ${command} ${subcommand}`.trim(), command, subcommand, args);
}

/** Returns forge arguments' positionals, with option values excluded. */
export function getForgePositionals(args: string[]): string[] {
  return splitArguments(args, FORGE_VALUE_OPTIONS).positionals;
}

/** Splits forge arguments into their command and subcommand positionals. */
export function commandAndSubcommand(args: string[]): { command: string; subcommand: string } {
  const [command = "", subcommand = ""] = getForgePositionals(args);
  return { command, subcommand };
}

function checkRepoOption(args: string[], remote: ParsedRemote | null): void {
  for (const value of getOptionValues(args, REPO_OPTIONS)) {
    if (!value) throw new LayerError("--repo needs owner/name");
    if (!remote) throw new LayerError("--repo needs a known checkout remote");
    const expected = formatRepoName(remote);
    if (value !== expected && value !== remote.canonical) {
      throw new LayerError(`--repo ${value} does not match this checkout (${expected}); run the command in the repo`);
    }
  }
}

function planGithubCommand(
  label: string,
  command: string,
  subcommand: string,
  args: string[],
  remote: ParsedRemote | null,
): ToolPlan {
  if (command === "pr") {
    if (subcommand === "create") return { access: "write", use: "pr", selection: true };
    if (subcommand === "comment") return { access: "write", use: "comment", selection: true };
    if (subcommand === "review") return { access: "write", use: "review", selection: true };
    if (subcommand === "merge") return { access: "write", use: "merge", selection: true };
    if (["view", "list", "diff", "checks", "status"].includes(subcommand)) {
      return { access: "read", use: "read", selection: true };
    }
    if (["edit", "close", "reopen", "ready", "lock", "unlock"].includes(subcommand)) {
      return { access: "write", use: "pr", selection: true };
    }
  }
  if (command === "issue") {
    if (subcommand === "create") return { access: "write", use: "issue", selection: true };
    if (subcommand === "comment") return { access: "write", use: "comment", selection: true };
    if (["view", "list", "status"].includes(subcommand)) return { access: "read", use: "read", selection: true };
    if (["edit", "close", "reopen", "lock", "unlock"].includes(subcommand)) {
      return { access: "write", use: "issue", selection: true };
    }
  }
  if (command === "repo") {
    if (subcommand === "view") return { access: "read", use: "read", selection: true };
    if (subcommand === "create") return { access: "write", use: "admin", selection: true };
  }
  if (command === "release") {
    if (["view", "list"].includes(subcommand)) return { access: "read", use: "read", selection: true };
  }
  const actionsPlan = planRunOrWorkflowCommand(GH_TOOL, command, subcommand, args);
  if (actionsPlan) return actionsPlan;
  if (command === FORGE_API) return planApi(args, remote);
  if (command === "auth") return { access: "deny", selection: true, reason: "the identity layer owns gh auth" };
  return { access: "deny", selection: true, reason: `unsupported command: ${label}` };
}

function planGiteaCommand(label: string, command: string, subcommand: string, args: string[]): ToolPlan {
  if (command === "pr") {
    if (subcommand === "create") return { access: "write", use: "pr", selection: true };
    if (subcommand === "comment") return { access: "write", use: "comment", selection: true };
    if (subcommand === "merge") return { access: "write", use: "merge", selection: true };
    if (["view", "list", "diff", "checks", "status"].includes(subcommand)) return { access: "read", use: "read", selection: true };
    if (["edit", "close", "reopen"].includes(subcommand)) return { access: "write", use: "pr", selection: true };
  }
  if (command === "issue") {
    if (subcommand === "create") return { access: "write", use: "issue", selection: true };
    if (subcommand === "comment") return { access: "write", use: "comment", selection: true };
    if (["view", "list"].includes(subcommand)) return { access: "read", use: "read", selection: true };
    if (["edit", "close", "reopen"].includes(subcommand)) return { access: "write", use: "issue", selection: true };
  }
  if (command === "branch" && ["delete", "rm"].includes(subcommand)) {
    return { access: "write", use: "write", selection: true };
  }
  const actionsPlan = planRunOrWorkflowCommand(GT_TOOL, command, subcommand, args);
  if (actionsPlan) return actionsPlan;
  if (command === "repo" && subcommand === "view") return { access: "read", use: "read", selection: true };
  if (command === "api") return planApi(args);
  if (command === "auth") return { access: "deny", selection: true, reason: "the identity layer owns gt auth" };
  return { access: "deny", selection: true, reason: `unsupported command: ${label}` };
}

const ACTIONS_RUN_COMMAND = "run";
const ACTIONS_WORKFLOW_COMMAND = "workflow";
const ACTIONS_RERUN_SUBCOMMAND = "rerun";
const ACTIONS_FAILED_FLAG = "--failed";
const ACTIONS_FAILED_OPTION_PREFIX = "--failed=";
const ACTIONS_FAILED_ENABLED_VALUE = "true";
const ACTIONS_READ_SUBCOMMANDS = new Set(["view", "list", "download"]);
const ACTIONS_RERUN_VALUE_OPTIONS = new Set([...FORGE_VALUE_OPTIONS, "-j", "--job", "--remote", "--cwd"]);

/** Returns whether option tokens before `--` enable `--failed` without any disabling override. */
function hasOnlyEnablingFailedFlag(args: string[]): boolean {
  let sawFailed = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === END_OF_OPTIONS_TOKEN) break;
    if (ACTIONS_RERUN_VALUE_OPTIONS.has(arg)) {
      index += 1;
      continue;
    }
    if (arg === ACTIONS_FAILED_FLAG) {
      sawFailed = true;
      continue;
    }
    if (!arg.startsWith(ACTIONS_FAILED_OPTION_PREFIX)) continue;
    if (arg.slice(ACTIONS_FAILED_OPTION_PREFIX.length) !== ACTIONS_FAILED_ENABLED_VALUE) return false;
    sawFailed = true;
  }
  return sawFailed;
}

/** Plans workflow and run commands shared by gh and gt, restricting reruns to failed jobs. */
function planRunOrWorkflowCommand(tool: string, command: string, subcommand: string, args: string[]): ToolPlan | null {
  const isActionsCommand = command === ACTIONS_RUN_COMMAND || command === ACTIONS_WORKFLOW_COMMAND;
  if (isActionsCommand && ACTIONS_READ_SUBCOMMANDS.has(subcommand)) {
    return { access: "read", use: "read", selection: true };
  }
  if (command !== ACTIONS_RUN_COMMAND || subcommand !== ACTIONS_RERUN_SUBCOMMAND) return null;
  if (!hasOnlyEnablingFailedFlag(args)) {
    return {
      access: "deny",
      selection: true,
      reason: `${tool} ${ACTIONS_RUN_COMMAND} ${ACTIONS_RERUN_SUBCOMMAND} needs ${ACTIONS_FAILED_FLAG}; rerunning successful jobs is not allowed`,
    };
  }
  return { access: "write", use: "write", selection: true };
}

function isGithubRemote(remote: ParsedRemote): boolean {
  const host = remote.host.toLowerCase();
  return host === FORGE_GITHUB || host === GITHUB_HOSTNAME;
}

function isAllowedGithubCommentPatch(args: string[], remote: ParsedRemote | null): boolean {
  if (args[0] !== FORGE_API || !remote || !isGithubRemote(remote)) return false
  let method = ""
  let bodyFields = 0
  const positionals: string[] = []
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index] ?? ""
    if (arg === ARG_METHOD || arg === "--method") {
      method = (args[index + 1] ?? "").toUpperCase()
      index += 1
      continue
    }
    if (arg.startsWith("--method=")) {
      method = arg.slice("--method=".length).toUpperCase()
      continue
    }
    if (arg === ARG_RAW_FIELD || arg === "--raw-field") {
      const field = args[index + 1] ?? ""
      if (!field.startsWith(GITHUB_API_BODY_FIELD_PREFIX)) return false
      bodyFields += 1
      index += 1
      continue
    }
    if (arg.startsWith("--raw-field=")) {
      const field = arg.slice("--raw-field=".length)
      if (!field.startsWith(GITHUB_API_BODY_FIELD_PREFIX)) return false
      bodyFields += 1
      continue
    }
    if (arg.startsWith("-")) return false
    positionals.push(arg)
  }
  if (method !== HTTP_METHOD_PATCH || bodyFields !== 1 || positionals.length !== 1) return false
  const match = GITHUB_COMMENT_PATCH_PATH_PATTERN.exec(positionals[0] ?? "")
  if (!match) return false
  return match[1]?.toLowerCase() === formatRepoName(remote).toLowerCase()
}

function planApi(args: string[], githubRemote: ParsedRemote | null = null): ToolPlan {
  if (githubRemote && isAllowedGithubCommentPatch(args, githubRemote)) {
    return { access: "write", use: "comment", selection: true }
  }
  const methodIndex = args.findIndex((arg) => arg === ARG_METHOD || arg === "--method");
  const method = methodIndex >= 0 ? (args[methodIndex + 1] ?? "GET").toUpperCase() : "GET";
  const writes = args.some(
    (arg) =>
      arg === ARG_RAW_FIELD ||
      arg === "-F" ||
      arg === "--field" ||
      arg === "--raw-field" ||
      arg === "--input" ||
      arg.startsWith("--field=") ||
      arg.startsWith("--raw-field="),
  );
  if (method === "GET" && !writes) return { access: "read", use: "read", selection: true };
  return { access: "deny", selection: true, reason: "the identity layer allows read-only API calls; use the specific command" };
}
