import { join } from "node:path"

/** Plugin ID, also the prefix of every plugin log line. */
export const PLUGIN_ID = "otti-harness"
export const LOG_PREFIX = `${PLUGIN_ID}:`

/** Namespace of the task workflow tools: effective tool IDs are `otti_<name>`. */
export const TOOL_NAMESPACE = "otti"
/** Storage key prefix under which per-session Context records are stored. */
export const STORAGE_KEY_CONTEXT = `${PLUGIN_ID}.context`
/** Description of the otti-agents tool namespace shown to the model. */
export const NOTE_TOOL_NAMESPACE_DESCRIPTION = "otti-agents per-session notes over the plugin Context"
export const TOOL_NAMES = {
  noteAdd: "note_add",
  noteList: "note_list",
  noteSupersede: "note_supersede",
  todoAdd: "todo_add",
  todoList: "todo_list",
  todoSet: "todo_set",
} as const

/** Returns the effective tool ID the model sees, e.g. `otti_task_start`. */
export function fullToolName(name: string): string {
  return `${TOOL_NAMESPACE}_${name}`
}

/** First-class session todo statuses and ID prefix. */
export const TODO_STATUS_PENDING = "pending"
export const TODO_STATUS_IN_PROGRESS = "in_progress"
export const TODO_STATUS_DONE = "done"
export const TODO_STATUS_BLOCKED = "blocked"
export const TODO_STATUSES = [TODO_STATUS_PENDING, TODO_STATUS_IN_PROGRESS, TODO_STATUS_DONE, TODO_STATUS_BLOCKED] as const
export const TODO_ID_PREFIX = "T"

/** Kinds of durable Context notes; freeform notes are the default kind. */
export const NOTE_KIND_NOTE = "note"
export const NOTE_KIND_OWNER_INSTRUCTION = "owner_instruction"
export const NOTE_KIND_REQUIREMENT = "requirement"
export const NOTE_KIND_DECISION = "decision"
export const NOTE_KIND_BLOCKER = "blocker"
export const NOTE_KIND_OPEN_QUESTION = "open_question"
export const NOTE_KIND_CAVEAT = "caveat"
export const NOTE_KIND_FAILED_APPROACH = "failed_approach"
export const NOTE_KINDS = [
  NOTE_KIND_NOTE,
  NOTE_KIND_OWNER_INSTRUCTION,
  NOTE_KIND_REQUIREMENT,
  NOTE_KIND_DECISION,
  NOTE_KIND_BLOCKER,
  NOTE_KIND_OPEN_QUESTION,
  NOTE_KIND_CAVEAT,
  NOTE_KIND_FAILED_APPROACH,
] as const

/** Lifecycle status of a Context note; superseded notes stay stored but stop rendering. */
export const NOTE_STATUS_ACTIVE = "active"
export const NOTE_STATUS_SUPERSEDED = "superseded"
export const NOTE_STATUSES = [NOTE_STATUS_ACTIVE, NOTE_STATUS_SUPERSEDED] as const

/** ID prefix for Context notes and registered waits. */
export const NOTE_ID_PREFIX = "N"

/** Subagent roles recognized when injecting harness briefs. */
export const SUBAGENT_ROLE_REVIEWER = "reviewer"
export const SUBAGENT_ROLE_WORKER = "worker"
export const SUBAGENT_ROLE_ERRAND_RUNNER = "errand-runner"
/** Agent mode the plugin assigns to configured subagent roles. */
export const SUBAGENT_MODE = "subagent"
/** Permission action denied to read-only subagent roles. */
export const PERMISSION_ACTION_EDIT = "edit"
/** Permission effect denying an action. */
export const PERMISSION_EFFECT_DENY = "deny"
/** Resource pattern matching every resource in a permission rule. */
export const PERMISSION_RESOURCE_ALL = "*"
/** Session hook fired before a prompt runs; briefs are synced there. */
export const SESSION_PROMPT_HOOK = "prompt"
/** Session hook fired on compaction; the deterministic summary is rendered there. */
export const SESSION_COMPACTION_HOOK = "compaction"
/** Bullet prefix for rendered Context lists. */
export const LIST_BULLET_PREFIX = "-"
/** Heading of the deterministic compaction summary. */
export const CONTEXT_TRUNCATION_HEADING = "Deterministic session-context compaction (harness-generated; no model summary)."
/** Closing line of the deterministic compaction summary. */
export const CONTEXT_RESUME_LINE = "Resume from this state; reread the Context after compaction."
/** Key of the plugin-managed session instruction entry carrying briefs. */
export const AGENTS_INSTRUCTION_ENTRY_KEY = `${PLUGIN_ID}.agents`
/** Bundled behaviour-guidelines asset injected into every session. */
export const BEHAVIOUR_GUIDELINES_RELATIVE_PATH = "src/agents/prompts/behaviour-guidelines.md"
/** Heading above the behaviour-guidelines section of the injected instruction. */
export const BEHAVIOUR_GUIDELINES_HEADING = "## Behaviour guidelines"
/** Heading above the coding-guidelines section of the injected instruction. */
export const CODING_GUIDELINES_HEADING = "## Coding guidelines"

export const GITHUB_HOSTNAME = "github.com"

export const NOTE_SEPARATOR = "\n\n"
export const FIRST_REPEAT_COUNT = 2
export const LINE_SEPARATOR = "\n"
export const HOME_DIRECTORY_PREFIX = "~/"

export const CODING_RULES_PROMPT_RELATIVE_PATH = "src/task/prompts/coding-rules.md"
export const CODING_RULES_RUST_RELATIVE_PATH = "src/task/prompts/rust.md"
/** Brief for the reviewer role, which posts the Auto-Review verdict on the pull request itself. */
export const REVIEWER_BRIEF_RELATIVE_PATH = "src/task/prompts/reviewer.md"
export const WORKER_BRIEF_RELATIVE_PATH = "src/task/prompts/worker.md"
export const ERRAND_RUNNER_BRIEF_RELATIVE_PATH = "src/task/prompts/errand-runner.md"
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
/** Error for a checkout whose push remote is missing or not in the registry. */
export const UNKNOWN_PUSH_REMOTE_MESSAGE = "checkout has no known push remote";
/** Detail of the problem when a selection file exists but cannot be read or parsed. */
export const UNREADABLE_SELECTION_DETAIL = "selection file is unreadable or invalid; fix or remove it, then run";
/** Detail of the refusal for work in a checkout that is not registered. */
export const UNREGISTERED_CHECKOUT_DETAIL =
  "is not registered in the workspace layout or the registry checkouts; register it first or stop and ask the owner";
/** Git arguments printing a checkout's common directory as an absolute path. */
export const GIT_COMMON_DIR_ARGUMENTS = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
/** Git config key naming the main worktree path for a separate git directory. */
export const CORE_WORKTREE_CONFIG_KEY = "core.worktree";
/** Git arguments reading the configured main worktree path for a separate git directory. */
export const GIT_CORE_WORKTREE_ARGUMENTS = ["config", "--get", CORE_WORKTREE_CONFIG_KEY];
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

/** Real tools the wrappers stand in for. */
export const GIT_TOOL = "git";
export const GH_TOOL = "gh";
export const GT_TOOL = "gt";

/** Environment variable naming the identity registry file. */
export const CONFIG_PATH_ENV = "AGENT_IDENTITY_CONFIG";
/** Environment variable naming the workspace root the shell runs in. */
export const WORKSPACE_ENV = "AGENT_IDENTITY_WORKSPACE";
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

/** Registry file name, next to the wrapper directory in `.opencode`. */
export const OPENCODE_DIRECTORY_NAME = ".opencode";
export const REGISTRY_FILE_NAME = "identities.yaml";
/** Directory in `.opencode` holding the git/gh/gt/agent-identity wrappers. */
export const WRAPPER_DIRECTORY_NAME = "bin";
/** Git's metadata entry in a checkout: a directory in a main checkout, a file in a linked worktree. */
export const GIT_DIRECTORY_NAME = ".git";
/** Prefix of the one-line `.git` file in a linked worktree naming its git directory. */
export const GITDIR_FILE_PREFIX = "gitdir: ";
/** File inside a linked worktree's git directory naming the shared main git directory. */
export const COMMON_DIR_FILE_NAME = "commondir";
/** Per-checkout file in the git directory that records the selected identity. */
export const SELECTION_FILE_NAME = "agent-identity.json";
/** Workspace layout listing every repo, relative to the workspace root. */
export const WORKSPACE_LAYOUT_PATH = "workspace.yaml";
/** Ingress routes that give model hosts their web hostname, relative to the workspace root. */
export const INGRESS_ROUTES_PATH = "routes.yaml";

/** CLI option naming the workspace root. */
export const WORKSPACE_OPTION = "--workspace";
/** Label of the workspace root checkout in check and sync output. */
export const ROOT_CHECKOUT_LABEL = ".";

/** Remote a checkout fetches from and pushes to unless git config names another. */
export const DEFAULT_REMOTE = "origin";
/** Branch a checkout follows when its remote does not name a default branch. */
export const DEFAULT_BRANCH = "main";

/** Longest a non-blocking git command may run before it counts as failed. */
export const GIT_COMMAND_TIMEOUT_MILLISECONDS = 60_000;
/** Git setting that fails instead of prompting for credentials. */
export const GIT_TERMINAL_PROMPT_ENV = "GIT_TERMINAL_PROMPT";
/** GIT_TERMINAL_PROMPT value that disables prompts. */
export const GIT_TERMINAL_PROMPT_DISABLED = "0";
/** Check and sync detail for a listed checkout that is not on disk. */
export const MISSING_CHECKOUT_DETAIL = "checkout missing (clone it)";
/** Check and sync detail for a listed path that is not a git checkout. */
export const NOT_GIT_CHECKOUT_DETAIL = "not a git checkout";

/** Prefix of hidden file names skipped when listing wrapper commands. */
export const HIDDEN_FILE_PREFIX = ".";
/** Shell hook that runs before a shell is created. */
export const SHELL_CREATE_BEFORE_HOOK = "create.before" as const;
/** Separator between segments of a forge API path. */
export const API_PATH_SEPARATOR = "/";
/** Environment variable that relocates the gt config directory. */
export const GITEA_CLI_CONFIG_DIR_ENV = "GITEA_CLI_CONFIG_DIR";
/** gt's config directory under the home directory on macOS. */
export const GITEA_CLI_DIRECTORY = join("Library", "Application Support", "gitea-cli");
/** gt's host list in its config directory. */
export const GITEA_CLI_HOSTS_FILENAME = "hosts.yml";
/** Port gt pairs with the SSH alias in `ssh_host`. */
export const DEFAULT_SSH_PORT = 22;

/** Detail reported when a required workspace skill configuration file is absent. */
export const MISSING_SKILLS_CONFIG_DETAIL = "missing; cannot verify registered skills";
/** Workspace OpenCode configuration file listing active skill directories. */
export const OPENCODE_CONFIG_FILENAME = "opencode.json";
/** Workspace pudu configuration file listing checked skill globs. */
export const PUDU_CONFIG_FILENAME = "pudu.toml";
/** Skill directory paths recognized inside each workspace checkout. */
export const SKILL_DIRECTORY_CANDIDATES = ["skills", join(".opencode", "skills"), join(".agents", "skills")];
/** Entry file name inside a directory-based skill. */
export const SKILL_ENTRY_FILENAME = "SKILL.md";
/** Glob suffix appended to a skill directory path in `pudu.toml`. */
export const PUDU_SKILL_GLOB_SUFFIX = `/*/${SKILL_ENTRY_FILENAME}`;
/** Prefixes identifying remote HTTP skill catalogs in `opencode.json`. */
export const HTTP_URL_PREFIXES = ["http://", "https://"];
/** Environment variable naming the current user's home directory. */
export const HOME_ENV = "HOME";
/** Standalone home directory symbol in configuration files. */
export const HOME_DIRECTORY_SYMBOL = "~";

/** Plugin package root, exported to workspace wrappers. */
export const PLUGIN_ROOT_ENV = "OTTI_HARNESS_ROOT";
/** Plugin package root for otti-identity wrappers; PLUGIN_ROOT_ENV stays as the legacy alias. */
export const IDENTITY_ROOT_ENV = "OTTI_IDENTITY_ROOT";
/** Environment overrides for workspace-specific identity paths. */
export const WORKSPACE_LAYOUT_PATH_ENV = "OTTI_IDENTITY_WORKSPACE_LAYOUT";
export const INGRESS_ROUTES_PATH_ENV = "OTTI_IDENTITY_INGRESS_ROUTES";
/** Identity plugin option defaults. */
export const DEFAULT_IDENTITY_ENABLED = true;
export const DEFAULT_IDENTITY_REGISTRY_PATH = ".opencode/identities.yaml";
export const DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH = WORKSPACE_LAYOUT_PATH;
export const DEFAULT_IDENTITY_INGRESS_ROUTES_PATH = INGRESS_ROUTES_PATH;
