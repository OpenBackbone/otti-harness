/** Plugin ID, also the prefix of every plugin log line. */
export const PLUGIN_ID = "otti-harness"
export const LOG_PREFIX = `${PLUGIN_ID}:`

export const GITHUB_HOSTNAME = "github.com"

export const HOME_DIRECTORY_PREFIX = "~/"

export const FILE_ENCODING = "utf8"

/** Command binary names used for missing-binary errors. */
export const COMMAND_NOT_FOUND_EXIT_CODE = 127

/** Git identity skill bundled with otti-identity. */
export const GIT_SKILL_ID = "git"
export const GIT_SKILL_RELATIVE_PATH = "src/identity/skills/git/SKILL.md"
export const GIT_SKILL_AUTOINVOKE = true

// Shared names and values of the identity layer; the plugin, CLI, wrappers and
// tests import them from here instead of repeating the literals.

/** Name of the CLI, also the prefix of its messages. */
export const CLI_NAME = "agent-identity";
/** Prefix of every fatal error the CLI and wrappers print. */
export const ERROR_PREFIX = `${CLI_NAME}:`;

/** CLI command line that selects an identity, followed by its ID. */
export const USE_COMMAND = `${CLI_NAME} use`;
/** Error for a command run outside any git checkout. */
export const NOT_IN_CHECKOUT_MESSAGE = "not in a git checkout";
/** Error for a checkout whose push remote is missing or not in the configured hosts. */
export const UNKNOWN_PUSH_REMOTE_MESSAGE = "checkout has no known push remote";
/** Detail of the problem when a selection file exists but cannot be read or parsed. */
export const UNREADABLE_SELECTION_DETAIL = "selection file is unreadable or invalid; fix or remove it, then run";
/** Push flags that make git print its usage instead of pushing. */
export const PUSH_HELP_FLAGS = ["--help", "-h"];
/** Flags that only print help or a version, which every wrapper passes through. */
export const HELP_FLAGS = ["--version", ...PUSH_HELP_FLAGS];
/** `git -C <dir>` changes the working directory before the subcommand runs. */
export const GIT_CHANGE_DIRECTORY_OPTION = "-C";
/** `git --git-dir=<dir>` selects the repository metadata without changing the working directory. */
export const GIT_DIR_OPTION = "--git-dir";
/** Global git options taking a separate value argument, skipped when scanning for `-C`. */
export const GIT_GLOBAL_OPTIONS_WITH_VALUES = ["-c", "--work-tree", "--namespace", "--super-prefix", "--exec-path", "--config-env"];
/** Argument ending git's global options; everything after it is the subcommand's. */
export const GIT_END_OF_OPTIONS = "--";
/** Git's metadata entry in a checkout: a directory in a main checkout, a file in a linked worktree. */
export const GIT_DIRECTORY_NAME = ".git";

/** Real tools the wrappers stand in for. */
export const GIT_TOOL = "git";
export const GH_TOOL = "gh";
export const GT_TOOL = "gt";

/** Environment variable holding the validated identity config as JSON. */
export const CONFIG_ENV = "AGENT_IDENTITY_CONFIG";
/** Environment variable naming the directory that holds the agent-identity wrappers. */
export const BIN_DIR_ENV = "AGENT_IDENTITY_BIN";
/** Environment variable listing wrapper directories to skip when resolving a real tool binary. */
export const BIN_DIR_LIST_ENV = "AGENT_IDENTITY_BIN_DIRS";
/** Environment variable naming the tool a wrapper already handled, so nested calls run it directly. */
export const ACTIVE_TOOL_ENV = "AGENT_IDENTITY_ACTIVE";
/** Value of ACTIVE_TOOL_ENV while the resolver reads repo state. */
export const RESOLVER_ACTIVE_TOOL = "resolve";
/** Git's count of `GIT_CONFIG_KEY_n` / `GIT_CONFIG_VALUE_n` entries. */
export const GIT_CONFIG_COUNT_ENV = "GIT_CONFIG_COUNT";

/** Directory inside the plugin package holding the git/gh/gt/agent-identity wrappers. */
export const WRAPPER_DIRECTORY_NAME = "bin";
/** Per-checkout file in the git directory that records the selected identity. */
export const SELECTION_FILE_NAME = "agent-identity.json";

/** Remote a checkout fetches from and pushes to unless git config names another. */
export const DEFAULT_REMOTE = "origin";

/** Shell hook that runs before a shell is created. */
export const SHELL_CREATE_BEFORE_HOOK = "create.before" as const;
