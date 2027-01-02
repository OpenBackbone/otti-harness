/** Plugin ID, also the prefix of every plugin log line. */
export const PLUGIN_ID = "otti-harness"
export const LOG_PREFIX = `${PLUGIN_ID}:`

export const GITHUB_HOSTNAME = "github.com"
export const GITHUB_TOKEN_USERNAME = "x-access-token"
export const GITHUB_EXTRA_HEADER_KEY = `http.https://${GITHUB_HOSTNAME}/.extraHeader`
export const GITHUB_EXTRA_HEADER_PREFIX = "Authorization: Basic "
export const GH_TOKEN_ENV = "GH_TOKEN"
export const GH_HOST_ENV = "GH_HOST"
export const GITEA_CLI_USER_ENV = "GITEA_CLI_USER"

export const HOME_DIRECTORY_PREFIX = "~/"

export const FILE_ENCODING = "utf8"

/** Git identity skill bundled with otti-identity. */
export const GIT_SKILL_ID = "git"
export const GIT_SKILL_RELATIVE_PATH = "src/identity/skills/git/SKILL.md"
export const GIT_SKILL_AUTOINVOKE = true

// Shared names and values of the identity layer; the plugin, tools and tests
// import them from here instead of repeating the literals.

/** Agent-facing tools that list and select identities. */
export const IDENTITY_LIST_TOOL = "identity_list"
export const IDENTITY_SWITCH_TOOL = "identity_switch"
export const IDENTITY_LIST_TOOL_DESCRIPTION =
  "List the agent identities available for a checkout, their descriptions and the current selection. Ask the owner when unsure which identity to use."
export const IDENTITY_SWITCH_TOOL_DESCRIPTION =
  "Select one available agent identity for a checkout worktree before forge operations."
export const DIRECTORY_INPUT_KEY = "directory"
export const IDENTITY_INPUT_KEY = "identity"
export const DIRECTORY_INPUT_DESCRIPTION = "Checkout or worktree path; defaults to the session directory"
export const IDENTITY_INPUT_DESCRIPTION = "Identity id from identity_list"

/** Error for a command run outside any git checkout. */
export const NOT_IN_CHECKOUT_MESSAGE = "not in a git checkout"
/** Error for a checkout whose push remote is missing or not in the configured hosts. */
export const UNKNOWN_PUSH_REMOTE_MESSAGE = "checkout has no known push remote"
/** Placeholder for a remote URL that cannot be parsed safely. */
export const REDACTED_REMOTE_PLACEHOLDER = "<unparseable remote>"
/** Detail when no identity is selected for the checkout. */
export const NO_IDENTITY_SELECTED_DETAIL = `no identity selected; use ${IDENTITY_SWITCH_TOOL} or ask the owner`
/** Detail when a checkout has no applicable agent identity. */
export const NO_APPLICABLE_IDENTITY_DETAIL = "no agent identity applies to this checkout; ask the owner"
/** Detail of the problem when a selection file exists but cannot be read or parsed. */
export const UNREADABLE_SELECTION_DETAIL = `selection file is unreadable or invalid; fix or remove it, then use ${IDENTITY_SWITCH_TOOL}`

/** Real tool name used in provider environment entries. */
export const GIT_TOOL = "git"

/** Git's count and key/value variable prefixes for injected config entries. */
export const GIT_CONFIG_COUNT_ENV = "GIT_CONFIG_COUNT"
export const GIT_CONFIG_KEY_PREFIX = "GIT_CONFIG_KEY_"
export const GIT_CONFIG_VALUE_PREFIX = "GIT_CONFIG_VALUE_"

/** Per-checkout file in the git directory that records the selected identity. */
export const SELECTION_FILE_NAME = "agent-identity.json"

/** Remote a checkout fetches from and pushes to unless git config names another. */
export const DEFAULT_REMOTE = "origin"

/** Shell hook that runs before a shell is created. */
export const SHELL_CREATE_BEFORE_HOOK = "create.before" as const
/** Command prefix that prints a fail-closed identity error to stderr and exits nonzero. */
export const SHELL_FAILURE_COMMAND_PREFIX = "printf '%s\\n' "
export const SHELL_FAILURE_COMMAND_SUFFIX = " >&2; exit 1"
/** Maximum length of a failure message shown to the model. */
export const FAILURE_MESSAGE_MAX_LENGTH = 300
/** Fallback when a failure message sanitizes to nothing. */
export const IDENTITY_FAILURE_FALLBACK = "identity error"
/** Cached installation tokens refresh this long before their expiry. */
export const TOKEN_EXPIRY_MARGIN_MILLISECONDS = 60_000

// Shared names and values of the reviewer layer; the plugin, tool and tests
// import them from here instead of repeating the literals.

/** Plugin ID of otti-reviewer, also used as the default reviewer subagent ID. */
export const REVIEWER_PLUGIN_ID = "otti-reviewer"
export const REVIEWER_DEFAULT_DESCRIPTION =
  "Reviews a change against the configured coding rules first, then code quality; read-only and returns findings to the root agent."
export const REVIEWER_SUBAGENT_MODE = "subagent" as const
export const REVIEWER_PROMPT_RELATIVE_PATH = "src/reviewer/prompts/reviewer.md"
/** Baked-in read-only permission rule for the reviewer subagent. */
export const REVIEWER_PERMISSIONS = [
  { action: "edit", resource: "*", effect: "deny" as const },
] as const

/** Option section names shared by option parsing and error messages. */
export const OPTIONS_FIELD = "options"
export const REVIEWER_OPTIONS_FIELD = "reviewer"
export const REVIEWER_AGENT_ID_FIELD = "agentId"
export const REVIEWER_DESCRIPTION_FIELD = "description"
export const REVIEWER_MODEL_FIELD = "model"
export const REVIEWER_CODING_RULES_FIELD = "codingRules"
export const REVIEWER_MODEL_FORMAT_MESSAGE = "must be formatted as provider/model or provider/model#variant"
export const CODING_RULES_EMPTY_MESSAGE = "must list at least one file path"
export const ABSOLUTE_PATH_MESSAGE = "must be absolute or start with ~/"

/** Headings and separators used when composing reviewer instructions and prompts. */
export const REVIEWER_PROMPT_HEADING = "## Review procedure"
export const CODING_RULES_HEADING = "## Coding rules"
export const CODING_RULES_FILE_HEADING_PREFIX = "### "
export const PARAGRAPH_SEPARATOR = "\n\n"
export const LINE_SEPARATOR = "\n"

/** Agent-facing tool that starts or resumes a review in the reviewer subagent. */
export const REQUEST_REVIEW_TOOL = "requestReview"
export const REQUEST_REVIEW_TOOL_DESCRIPTION =
  "Run the configured read-only reviewer subagent on a change and return its findings and verdict (APPROVE or CHANGES) to the root agent. Pass sessionID to re-review fixes in the same reviewer session."
export const REVIEW_TARGET_KEY = "target"
export const REVIEW_WORKTREE_KEY = "worktree"
export const REVIEW_GOAL_KEY = "goal"
export const REVIEW_OUT_OF_SCOPE_KEY = "outOfScope"
export const REVIEW_NOTES_KEY = "notes"
export const REVIEW_SESSION_ID_KEY = "sessionID"
export const REVIEW_OUTPUT_KEY = "review"
export const REVIEW_TARGET_DESCRIPTION = "Change or PR reference and full head SHA (for example owner/repo#1 at <sha>)"
export const REVIEW_WORKTREE_DESCRIPTION = "Checkout or worktree path containing the change to review"
export const REVIEW_GOAL_DESCRIPTION = "Goal and completion criteria for the change"
export const REVIEW_OUT_OF_SCOPE_DESCRIPTION = "Explicit non-goals for this change"
export const REVIEW_NOTES_DESCRIPTION = "Optional reuse map, CI output, or fix range for re-review"
export const REVIEW_SESSION_ID_DESCRIPTION = "Previous reviewer sessionID to resume for re-review"
export const REVIEW_OUTPUT_SESSION_ID_DESCRIPTION = "Reviewer sessionID to pass back for re-review"
export const REVIEW_OUTPUT_TEXT_DESCRIPTION = "Findings and verdict returned by the reviewer subagent"

/** Labels used in formatted review prompts and tool output. */
export const REVIEW_TARGET_LABEL = "Target:"
export const REVIEW_WORKTREE_LABEL = "Worktree:"
export const REVIEW_GOAL_LABEL = "Goal and Done when:"
export const REVIEW_OUT_OF_SCOPE_LABEL = "Out of scope:"
export const REVIEW_NOTES_LABEL = "Notes:"
export const REVIEW_SESSION_ID_LABEL = "sessionID:"
export const REVIEWER_SESSION_TITLE_PREFIX = "Review:"

/** JSON Schema primitive type names used in tool input and output schemas. */
export const SCHEMA_OBJECT_TYPE = "object" as const
export const SCHEMA_STRING_TYPE = "string" as const

/** Message kinds and separators checked when reading the final assistant reply. */
export const ASSISTANT_MESSAGE_TYPE = "assistant"
export const TEXT_CONTENT_TYPE = "text"
export const MODEL_PROVIDER_SEPARATOR = "/"
export const MODEL_VARIANT_SEPARATOR = "#"
export const REVIEW_MISSING_REPLY_MESSAGE = "reviewer session finished without an assistant text reply"
export const REVIEW_FAILED_MESSAGE = "reviewer session failed"
export const REVIEW_TOOL_TRANSFORM_MISSING_MESSAGE = "cannot register requestReview: tool.transform is unavailable"
export const REVIEW_INVALID_SESSION_PREFIX = "cannot reuse reviewer session"
export const REVIEW_SESSION_AGENT_MISMATCH_DETAIL = "agent is not"
export const REVIEW_SESSION_PARENT_MISSING_DETAIL = "calling sessionID is required"
export const REVIEW_SESSION_PARENT_MISMATCH_DETAIL = "parent session does not match"
