import { join } from "node:path"

/** Plugin ID, also the prefix of every plugin log line. */
export const PLUGIN_ID = "otti-harness"
export const LOG_PREFIX = `${PLUGIN_ID}:`

/** Namespace of the task workflow tools: effective tool IDs are `otti_<name>`. */
export const TOOL_NAMESPACE = "otti"
export const TOOL_NAMES = {
  taskStart: "task_start",
  taskPlan: "task_plan",
  taskTodo: "task_todo",
  taskNote: "task_note",
  taskCheckpoint: "task_checkpoint",
  taskOpenPr: "task_open_pr",
  taskReview: "task_review",
  taskMerge: "task_merge",
  taskFinish: "task_finish",
  taskStatus: "task_status",
} as const

/** Names of the otti-agents task-group tools: effective IDs are `otti_group_<name>`. */
export const GROUP_TOOL_NAMES = {
  groupDraft: "group_draft",
  groupStart: "group_start",
  groupAddTask: "group_add_task",
  groupRecordPrMerged: "group_record_pr_merged",
  groupRequestFinish: "group_request_finish",
  groupReview: "group_review",
  groupRequestReplan: "group_request_replan",
  groupDecideReplan: "group_decide_replan",
  groupSetManualMerge: "group_set_manual_merge",
  groupNote: "group_note",
  groupStatus: "group_status",
} as const

/** Descriptions shown to the model for the task-group tools. */
export const GROUP_TOOL_DESCRIPTIONS = {
  groupDraft:
    "Draft a task group (title plus tasks with fixed definitions of done) into the session Context. Planning agents may draft; only build mode starts the group.",
  groupStart:
    "Start the drafted task group in build mode: lock its tasks and enable the editing gate. Build agents only.",
  groupAddTask:
    "Append one task with a fixed definition of done to the session task group; appended tasks always start pending. Call this before starting user-requested scope in a locked group that no open definition of done covers.",
  groupRecordPrMerged:
    "Record that a pr-delivery task's pull request has merged; a pr-delivery task cannot request finish or be approved until this is recorded.",
  groupRequestFinish:
    "Mark a pending task verifying once its definition of done is met; pr-delivery tasks only after their PR merged. Only an independent task reviewer may close it.",
  groupReview:
    "Record the task reviewer verdict for a verifying task and close or send it back. Task reviewer subagents from a different model family only; this never approves a pull request.",
  groupRequestReplan:
    "Report that the locked task group needs a replan and stop: the owner must permit closing or revising the group before any further edits.",
  groupDecideReplan:
    "Record the owner's replan decision relayed verbatim: close-group finishes the group with open tasks abandoned, deny clears the request and the group continues locked.",
  groupSetManualMerge:
    "Relay the owner's manual-merge instruction, given in plain language and relayed only through this tool: when enabled the human merges PRs and the root agent must not; only call this on the owner's explicit instruction.",
  groupNote: "Append a durable note to the session Context so it survives compaction.",
  groupStatus: "Show the session Context summary: task group, task states, definitions of done, notes, and next step.",
} as const

/** Returns the effective tool ID the model sees, e.g. `otti_task_start`. */
export function fullToolName(name: string): string {
  return `${TOOL_NAMESPACE}_${name}`
}

export const STORAGE_KEY_CONTEXT = `${PLUGIN_ID}.context`

export const AGENTS_INSTRUCTION_ENTRY_KEY = `${PLUGIN_ID}.agents`

/** Built-in tool names the workflow gates or watches. */
export const EDIT_TOOL_NAMES = ["write", "edit", "patch"] as const
export const SHELL_TOOL = "shell"
export const PERMISSION_ACTION_EDIT = "edit"
export const PERMISSION_ACTION_SHELL = "shell"

/** Task stages, in lifecycle order. */
export const STAGE_STARTED = "started"
export const STAGE_PLANNED = "planned"
export const STAGE_REVIEWING = "reviewing"
export const STAGE_APPROVED = "approved"
export const STAGE_FINISHED = "finished"

/** Review verdicts. */
export const VERDICT_APPROVE = "approve"
export const VERDICT_CHANGES = "changes"

/** First-class task todo statuses, sources, and ID prefix. */
export const TODO_STATUS_PENDING = "pending"
export const TODO_STATUS_IN_PROGRESS = "in_progress"
export const TODO_STATUS_REVIEWING = "reviewing"
export const TODO_STATUS_BLOCKED = "blocked"
export const TODO_STATUS_DONE = "done"
export const TODO_SOURCE_ISSUE = "issue"
export const TODO_SOURCE_PLAN = "plan"
export const TODO_SOURCE_FOLLOWUP = "followup"
export const TODO_SOURCE_REVIEW = "review"
export const TODO_ID_PREFIX = "T"
export const TODO_KIND_STUB = "stub"
export const TODO_KIND_IMPL = "impl"

/** Task-group lifecycle states for the otti-agents group machine. */
export const GROUP_STATE_DRAFT = "draft"
export const GROUP_STATE_LOCKED = "locked"
export const GROUP_STATE_FINISHED = STAGE_FINISHED
export const GROUP_STATES = [GROUP_STATE_DRAFT, GROUP_STATE_LOCKED, GROUP_STATE_FINISHED] as const

/** Per-task states inside a task group. */
export const GROUP_TASK_STATE_PENDING = TODO_STATUS_PENDING
export const GROUP_TASK_STATE_VERIFYING = "verifying"
export const GROUP_TASK_STATE_CLOSED = "closed"
export const GROUP_TASK_STATES = [
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  GROUP_TASK_STATE_CLOSED,
] as const

/** How a group task is delivered: through a merged pull request, or as a direct operation result. */
export const GROUP_TASK_KIND_PR_DELIVERY = "pr-delivery"
export const GROUP_TASK_KIND_OPERATION = "operation"
export const GROUP_TASK_KINDS = [GROUP_TASK_KIND_PR_DELIVERY, GROUP_TASK_KIND_OPERATION] as const

/** Owner decisions on a replan request, relayed verbatim by the root agent. */
export const GROUP_REPLAN_DECISION_CLOSE_GROUP = "close-group"
export const GROUP_REPLAN_DECISION_DENY = "deny"
export const GROUP_REPLAN_DECISIONS = [GROUP_REPLAN_DECISION_CLOSE_GROUP, GROUP_REPLAN_DECISION_DENY] as const

/** Verified delivery states of a pr-delivery task, in lifecycle order. */
export const DELIVERY_READY_FOR_REVIEW = "ready-for-review"
export const DELIVERY_MERGED = "merged"
export const DELIVERY_DEPLOYED = "deployed"
export const DELIVERY_VERIFIED = "verified"
export const DELIVERY_STATES = [
  DELIVERY_READY_FOR_REVIEW,
  DELIVERY_MERGED,
  DELIVERY_DEPLOYED,
  DELIVERY_VERIFIED,
] as const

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
export const WAIT_ID_PREFIX = "W"

/** Conditions a registered wait can block on. */
export const WAIT_CONDITION_SHELL = "shell"
export const WAIT_CONDITION_CI = "ci"
export const WAIT_CONDITION_DEPLOY = "deploy"
export const WAIT_CONDITION_REGISTRY = "registry"
export const WAIT_CONDITION_REVIEW = "review"
export const WAIT_CONDITIONS = [
  WAIT_CONDITION_SHELL,
  WAIT_CONDITION_CI,
  WAIT_CONDITION_DEPLOY,
  WAIT_CONDITION_REGISTRY,
  WAIT_CONDITION_REVIEW,
] as const

/** States of a registered wait. */
export const WAIT_STATE_WAITING = "waiting"
export const WAIT_STATE_COMPLETED = "completed"
export const WAIT_STATE_FAILED = "failed"
export const WAIT_STATE_TIMED_OUT = "timed-out"
export const WAIT_STATES = [
  WAIT_STATE_WAITING,
  WAIT_STATE_COMPLETED,
  WAIT_STATE_FAILED,
  WAIT_STATE_TIMED_OUT,
] as const

/** Prompt marker declaring a reviewer session's purpose is pull-request review, not task adjudication. */
export const PR_REVIEW_PROMPT_MARKER = "otti-harness:pr-review"

/** Subagent roles recognized when injecting harness briefs. */
export const SUBAGENT_ROLE_REVIEWER = "reviewer"
export const SUBAGENT_ROLE_PR_REVIEWER = "pr-reviewer"
export const SUBAGENT_ROLE_WORKER = "worker"
export const SUBAGENT_ROLE_ERRAND_RUNNER = "errand-runner"

/** Marker and schema version for the harness-managed issue state comment. */
export const TASK_STATE_COMMENT_MARKER = "<!-- otti-task-state:v1 -->"

export const FORGE_GITHUB = "github"
export const FORGE_GITEA = "gitea"
export const FORGE_LOCAL = "local"
export const GITHUB_HOSTNAME = "github.com"

/** Git command names and fixed arguments. */
export const GIT_REV_PARSE = "rev-parse"
export const GIT_SHOW_TOPLEVEL = "--show-toplevel"
export const GIT_VERIFY = "--verify"
export const GIT_QUIET = "--quiet"
export const GIT_LOCAL_BRANCH_PREFIX = "refs/heads/"
export const GIT_HEAD = "HEAD"
export const GIT_REMOTE = "remote"
export const GIT_GET_URL = "get-url"
export const GIT_FETCH = "fetch"
export const ORIGIN_REMOTE = "origin"
export const GIT_WORKTREE = "worktree"
export const GIT_LIST = "list"
export const GIT_ADD = "add"
export const GIT_REMOVE = "remove"
export const GIT_BRANCH = "branch"
export const GIT_SHOW_CURRENT = "--show-current"
export const GIT_FORCE_DELETE = "-D"
export const GIT_MERGE = "merge"
export const GIT_FF_ONLY = "--ff-only"
export const GIT_MERGE_BASE = "merge-base"
export const GIT_IS_ANCESTOR = "--is-ancestor"
export const GIT_PUSH = "push"
export const GIT_SET_UPSTREAM = "-u"
export const GIT_STATUS = "status"
export const GIT_PORCELAIN = "--porcelain"
export const GIT_DIFF = "diff"
export const GIT_NUMSTAT = "--numstat"
export const GIT_NAME_STATUS = "--name-status"
export const GIT_FIND_RENAMES = "--find-renames"
export const GIT_UNIFIED_ZERO = "--unified=0"
export const GIT_THREE_DOT = "..."

/** Forge command names and fixed arguments. */
export const FORGE_ISSUE = "issue"
export const FORGE_API = "api"
export const FORGE_VIEW = "view"
export const ARG_METHOD = "-X"
export const ARG_RAW_FIELD = "-f"
export const FLAG_JSON = "--json"
export const HTTP_METHOD_PATCH = "PATCH"
export const GITHUB_API_BODY_FIELD_PREFIX = "body="
export const GITHUB_COMMENT_PATCH_PATH_PATTERN =
  /^\/?repos\/((?!\.\.?\/)[A-Za-z0-9._-]+\/(?!\.\.?\/)[A-Za-z0-9._-]+)\/issues\/comments\/[1-9][0-9]*$/

/** Hook names and effect values the plugin registers on. */
export const TOOL_EXECUTE_BEFORE_HOOK = "execute.before"
export const PERMISSION_EVALUATE_HOOK = "evaluate"
export const SESSION_CONTEXT_HOOK = "context"
export const SESSION_PROMPT_HOOK = "prompt"
export const SESSION_COMPACTION_HOOK = "compaction"
export const PERMISSION_EFFECT_DENY = "deny"

/** Task workflow defaults. */
export const DEFAULT_BASE_BRANCH = "main"
export const DEFAULT_WORKTREE_ROOT = ".worktrees"
export const DEFAULT_MAX_CHANGED_LINES = 800
export const DEFAULT_NEEDS_HUMAN_LABELS = ["needs-human"]
export const DEFAULT_REQUIRE_BRANCH_PROTECTION = true
export const DEFAULT_API_PAGE_LIMIT = 50
export const DEFAULT_DISCUSSION_AGENTS = ["plan"]
export const DEFAULT_DETERMINISTIC_TRUNCATION = true
const SENSITIVE_PATH_NAMES = [
  "auth",
  "authn",
  "authz",
  "authentication",
  "authorization",
  "oauth",
  "sso",
  "rbac",
  "security",
  "crypto",
  "secret",
  "secrets",
  "credential",
  "credentials",
  "migration",
  "migrations",
  "alembic",
] as const
const PROTECTED_PATH_BASENAMES = [
  "AGENTS.md",
  "SKILL.md",
  "CODEOWNERS",
  "opencode.json",
  "opencode.jsonc",
  ".jscpd.json",
  "pudu.toml",
  "Cargo.toml",
  "Cargo.lock",
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "requirements*.txt",
  "Pipfile",
  "Pipfile.lock",
  "go.mod",
  "go.sum",
  "Gemfile",
  "Gemfile.lock",
  "composer.json",
  "composer.lock",
  "Dockerfile",
  "Dockerfile.*",
  "*.Dockerfile",
  "compose.yml",
  "compose.yaml",
  "compose.*.yml",
  "compose.*.yaml",
  "docker-compose.yml",
  "docker-compose.yaml",
  "docker-compose.*.yml",
  "docker-compose.*.yaml",
] as const
const PROTECTED_PATH_DIRECTORIES = [
  "skills",
  ".opencode",
  ".gitea",
  ".github",
  "deploy",
] as const
export const DEFAULT_PROTECTED_PATHS = [
  ...PROTECTED_PATH_BASENAMES.map((name) => `**/${name}`),
  ...PROTECTED_PATH_DIRECTORIES.flatMap((dir) => [`**/${dir}`, `**/${dir}/**`]),
  ...SENSITIVE_PATH_NAMES.flatMap((name) => [
    `**/${name}`,
    `**/${name}/**`,
    `**/${name}.*`,
    `**/${name}.*/**`,
    `**/${name}_*`,
    `**/${name}_*/**`,
    `**/${name}-*`,
    `**/${name}-*/**`,
  ]),
] as const
export const DEFAULT_GENERATED_PATHS = [
  "Cargo.lock",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "poetry.lock",
  "uv.lock",
  "Pipfile.lock",
  "composer.lock",
  "Gemfile.lock",
  "go.sum",
  "**/Cargo.lock",
  "**/package-lock.json",
  "**/pnpm-lock.yaml",
  "**/yarn.lock",
  "**/bun.lock",
  "**/bun.lockb",
  "**/poetry.lock",
  "**/uv.lock",
  "**/Pipfile.lock",
  "**/composer.lock",
  "**/Gemfile.lock",
  "**/go.sum",
  "**/node_modules/**",
  "**/.venv/**",
  "**/__pycache__/**",
  "**/.tox/**",
  "**/.mypy_cache/**",
  "**/.pytest_cache/**",
  "**/.ruff_cache/**",
  "**/__snapshots__/**",
  "**/test/fixtures/**",
  "**/tests/fixtures/**",
  "**/test/fixture/**",
  "**/tests/fixture/**",
  "**/tests/data/**",
  "**/test/data/**",
  "*.snap",
  "**/*.snap",
  "*.map",
  "**/*.map",
  "*.min.js",
  "**/*.min.js",
  "*.min.css",
  "**/*.min.css",
  "**/*_generated.*",
  "**/*.generated.*",
  "**/*.pb.*",
  "**/*_pb2.py",
] as const

/** Branch derivation and validation. */
export const BRANCH_SLUG_MAX_LENGTH = 40
export const BRANCH_NAME_PATTERN = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\/$)[A-Za-z0-9._/-]+$/
export const BRANCH_SLUG_SEPARATOR = "-"
export const BRANCH_SLUG_INVALID = /[^a-z0-9]+/g
export const SHA_PATTERN = /^[0-9a-f]{40}$/

export const AUTO_PLAN_HEADER = "Auto-Plan"
export const AUTO_REVIEW_PREFIX = "Auto-Review"
export const AUTO_REVIEW_HEADER_PATTERN = /^Auto-Review: ([0-9a-f]{40})$/
export const AUTO_TASK_PREFIX = "Auto-Task"
export const ISSUE_REF_PREFIX = "Refs"
export const DEFAULT_PRIOR_ART_HEADING = "## Prior art"
export const REVIEW_VERDICT_PREFIX = "VERDICT:"
export const REVIEW_VERDICT_APPROVE_LINE = "VERDICT: APPROVE"
export const REVIEW_VERDICT_CHANGES_LINE = "VERDICT: CHANGES"
export const VALID_PULL_FILE_STATUSES: ReadonlySet<string> = new Set([
  "added",
  "changed",
  "deleted",
  "renamed",
])
export const SKIP_LINE_BREAK_PATTERN = /\r\n|[\r\n\f\v\u001c\u001d\u001e\u0085\u2028\u2029]/
export const ATX_HEADING_PATTERN = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/
export const EMPTY_LIST_ITEM_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s*$/

/** Diff policy patterns. */
export const TEST_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  "test",
  "tests",
  "__tests__",
  "spec",
  "specs",
])
export const TEST_FILE_PATTERNS = [
  /^test_[^/]+$/i,
  /^conftest\.py$/i,
  /^[^/]+_test\.(?:py|go|rs)$/i,
  /^[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/i,
]
export const SOURCE_SUFFIXES: ReadonlySet<string> = new Set([
  ".bash",
  ".c",
  ".cjs",
  ".cpp",
  ".cts",
  ".go",
  ".h",
  ".hpp",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".py",
  ".pyi",
  ".rs",
  ".sh",
  ".ts",
  ".tsx",
  ".zsh",
])
export const SKIP_MARKER_PATTERNS: readonly RegExp[] = [
  /^\s*#!?\[\s*ignore(?:\s*=.*)?\s*\]/,
  /^\s*#!?\[\s*allow\b/,
  /^\s*@?pytest\.mark\.(?:skip|skipif|xfail)\b/,
  /^\s*pytest\.(?:skip|xfail)\s*\(/,
  /^\s*@unittest\.skip(?:If|Unless)?\b/,
  /^\s*@unittest\.expectedFailure\b/,
  /^\s*@(?:skip|skipIf|skipUnless|skipif|xfail|expectedFailure)\b/,
  /^\s*@mark\.(?:skip|skipif|xfail)\b/,
  /^\s*self\.skipTest\s*\(/,
  /^\s*(?:test|it|describe|context)\.(?:skip|only|todo)\s*\(/,
  /^\s*(?:xit|xtest|xdescribe)\s*\(/,
  /^\s*[tb]\.Skip(?:f|Now)?\s*\(/,
  /^\s*pytestmark\s*=.*(?:skip|xfail)\b/,
  /#\s*noqa\b/i,
  /#\s*type:\s*ignore\b/i,
  /#\s*pragma:\s*no\s*cover\b/i,
  /#\s*pylint:\s*disable\b/i,
  /#\s*nosec\b/i,
  /#\s*shellcheck\s+disable\b/i,
  /\/\/\s*eslint-disable\b/i,
  /\/\*\s*eslint-disable\b/i,
  /\/\/\s*@ts-(?:ignore|expect-error|nocheck)\b/i,
  /\/\/\s*nolint\b/i,
]
export const DIFF_HEADER_PREFIX = "diff --git "
export const TARGET_FILE_PREFIX = "+++ "
export const TARGET_REPOSITORY_PREFIX = "b/"
export const TARGET_NULL_PATH = "/dev/null"
export const HUNK_HEADER_PREFIX = "@@ "
export const HUNK_HEADER_PATTERN = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/
export const FENCE_OPEN_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/
export const FENCE_CLOSE_PATTERN = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
export const LIST_MARKER_PATTERN = /^( {0,3})(?:[-*+]|\d+[.)])([ \t]+|$)/
export const TASK_CHECKBOX_PATTERN = /^\[([ xX])\][ \t]+(.+?)\s*$/
export const MARKDOWN_TAB_WIDTH = 4
export const LIST_CODE_PADDING_THRESHOLD = 5
export const ISSUE_SNAPSHOT_HEADER = "Issue snapshot:"
export const ISSUE_SNAPSHOT_AUTHOR_LABEL = "Author:"
export const ISSUE_SNAPSHOT_TITLE_LABEL = "Title:"
export const ISSUE_SNAPSHOT_HASH_LABEL = "Hash:"
export const ISSUE_SNAPSHOT_DRIFT_LABEL = "Spec drift: WARNING"
export const ISSUE_SNAPSHOT_REMOVED_LABEL = "Removed checklist items:"
export const ISSUE_SNAPSHOT_BODY_LABEL = "Body:"
export const ISSUE_SNAPSHOT_UNKNOWN_AUTHOR = "unknown"
export const ADDED_LINE_PREFIX = "+"
export const DELETED_LINE_PREFIX = "-"
export const NO_NEWLINE_PREFIX = "\\"
export const CONTEXT_LINE_PREFIX = " "
export const DIFF_LINE_SEPARATOR = "\n"
export const TAB_SEPARATOR = "\t"
export const QUOTED_PATH_PREFIX = '"'
export const PATH_ESCAPE_PREFIX = "\\"
export const PATH_ESCAPES: Readonly<Record<string, string>> = {
  a: "\u0007",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  '"': '"',
}
export const OCTAL_DIGITS: ReadonlySet<string> = new Set(["0", "1", "2", "3", "4", "5", "6", "7"])
export const MAXIMUM_OCTAL_DIGITS = 3
export const OCTAL_BASE = 8
export const MAXIMUM_BYTE_VALUE = 0xff
export const INVALID_QUOTED_PATH_MESSAGE = "invalid quoted path in PR diff"

/** Defaults for runtime guards. */
export const DEFAULT_COMPACTION_INPUT_LIMIT = 235_000
export const MODEL_REFERENCE_SEPARATOR = "/"
export const DEFAULT_BACKGROUND_MAX_FOREGROUND_TIMEOUT_MS = 120_000
export const DEFAULT_BACKGROUND_MINIMUM_SLEEP_SECONDS = 30
export const COMMAND_FIELD = "command"
export const TIMEOUT_FIELD = "timeout"
export const BACKGROUND_FIELD = "background"
export const SLEEP_COMMAND_PATTERN = /\bsleep\s+(\d+(?:\.\d+)?)([smhd]?)\b/g
export const SECONDS_PER_MINUTE = 60
export const SECONDS_PER_HOUR = 3_600
export const SECONDS_PER_DAY = 86_400
export const SLEEP_UNIT_SECONDS: Readonly<Record<string, number>> = {
  "": 1,
  s: 1,
  m: SECONDS_PER_MINUTE,
  h: SECONDS_PER_HOUR,
  d: SECONDS_PER_DAY,
}

/** Loop guard constants, carried over from the DeepSeek loop guard. */
export const DEFAULT_LOOP_GUARD_MODEL_PATTERN = ".*"
export const LOOP_GUARD_MODEL_FLAGS = "i"
export const KEY_SEPARATOR = "\u0000"
export const NOTE_SEPARATOR = "\n\n"
export const FINGERPRINT_ALGORITHM = "sha256"
export const FINGERPRINT_ENCODING = "hex"
export const TOOL_PLACEHOLDER = "{tool}"
export const COUNT_PLACEHOLDER = "{count}"
export const FIRST_REPEAT_COUNT = 2
export const TOOL_MESSAGE_ROLE = "tool"
export const TOOL_CALL_PART_TYPE = "tool-call"
export const TOOL_RESULT_PART_TYPE = "tool-result"
export const TEXT_RESULT_TYPE = "text"
export const CONTENT_RESULT_TYPE = "content"
export const ERROR_RESULT_TYPE = "error"
export const TEXT_CONTENT_TYPE = "text"
export const DEFAULT_LOOP_GUARD_READ_TOOLS = ["read"]
export const DEFAULT_LOOP_GUARD_EXEMPT_TOOLS = ["question"]
export const DEFAULT_LOOP_GUARD_WARN_AT = 2
export const DEFAULT_LOOP_GUARD_CORRECT_AT = 3
export const DEFAULT_LOOP_GUARD_MESSAGES = {
  unchangedRead:
    "Same {tool} result as an earlier identical {tool} call above in this conversation; the content is unchanged. Use that result instead of reading again.",
  repeatWarning: "Note: this exact {tool} call has now returned the same result {count} times in a row.",
  repeatCorrection:
    "This exact {tool} call has returned the same result {count} times. Stop repeating it: try a different approach, or proceed with the evidence you already have.",
}
export const DEFAULT_LOOP_GUARD_VERDICT_DIRECTORY = `~/.local/share/opencode/${PLUGIN_ID}`
export const DEFAULT_LOOP_GUARD_RETENTION_DAYS = 30
export const VERDICT_FILE_PREFIX = "verdicts-"
export const VERDICT_FILE_SUFFIX = ".jsonl"
export const LINE_SEPARATOR = "\n"
export const LIST_BULLET_PREFIX = "-"
export const ISO_DATE_LENGTH = 10
export const UTC_DAY_START = "T00:00:00Z"
export const MILLISECONDS_PER_DAY = 86_400_000
export const MIN_RETENTION_DAYS = 1
export const MAX_LOGGED_CALLS = 10_000
export const HOME_DIRECTORY_PREFIX = "~/"

/** Prompt assets bundled with the plugin and injected by the harness. */
export const BEHAVIOUR_GUIDELINES_RELATIVE_PATH = "src/agents/prompts/behaviour-guidelines.md"
export const CODING_RULES_PROMPT_RELATIVE_PATH = "src/task/prompts/coding-rules.md"
export const CODING_RULES_RUST_RELATIVE_PATH = "src/task/prompts/rust.md"
/** Brief for the pr-reviewer role, which posts the Auto-Review verdict on the pull request itself. */
export const REVIEWER_BRIEF_RELATIVE_PATH = "src/task/prompts/reviewer.md"
export const WORKER_BRIEF_RELATIVE_PATH = "src/task/prompts/worker.md"
export const ERRAND_RUNNER_BRIEF_RELATIVE_PATH = "src/task/prompts/errand-runner.md"
export const GROUP_REVIEWER_BRIEF_RELATIVE_PATH = "src/agents/prompts/reviewer-brief.md"
export const FILE_ENCODING = "utf8"

/** Command binaries configured by the user; defaults resolve through PATH. */
export const DEFAULT_BINARIES = {
  git: "git",
  gh: "gh",
  gt: "gt",
} as const

/** Command binary names used for missing-binary errors. */
export const COMMAND_NOT_FOUND_EXIT_CODE = 127

/* Identity layer constants carried over from general-guard. */
// Shared names and values of the identity layer; the plugin, CLI, wrappers and
// tests import them from here instead of repeating the literals.

/** Name of the CLI, also the prefix of its messages. */
export const CLI_NAME = "agent-identity";
/** Prefix of every fatal error the CLI and wrappers print. */
export const ERROR_PREFIX = `${CLI_NAME}:`;

/** Hint that ends messages asking for an identity choice. */
export const STATUS_HINT = `run ${CLI_NAME} status`;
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
/** Hint in the error for a push form the guard cannot vet. */
export const PUSH_CURRENT_BRANCH_HINT = "push the current branch instead";
/** Prefix of the error when the configured push guard fails. */
export const PUSH_GUARD_FAILED_PREFIX = "push guard failed";
/** Prefix of the private temporary directory holding an archived checkout HEAD for the guard. */
export const PUSH_GUARD_ARCHIVE_PREFIX = "agent-identity-push-guard-";
/** Archive file name inside the push guard's temporary directory. */
export const PUSH_GUARD_ARCHIVE_FILE_NAME = "HEAD.tar";
/** Extracted tree directory name inside the push guard's temporary directory. */
export const PUSH_GUARD_TREE_DIRECTORY_NAME = "tree";
/** Program that unpacks the archived checkout for the push guard. */
export const TAR_TOOL = "tar";
/** Push flags that make git print its usage instead of pushing. */
export const PUSH_HELP_FLAGS = ["--help", "-h"];
/** Flags that only print help or a version, which every wrapper passes through. */
export const HELP_FLAGS = ["--version", ...PUSH_HELP_FLAGS];
/** The only host gh may talk to. */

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
/** gh and gt options naming the repo a command acts on. */
export const REPO_OPTIONS = ["--repo", "-R"];
/** CLI command that fast-forwards the shared checkouts. */
export const SYNC_COMMAND = "sync";
/** Label of the workspace root checkout in check and sync output. */
export const ROOT_CHECKOUT_LABEL = ".";

/** Remote a checkout fetches from and pushes to unless git config names another. */
export const DEFAULT_REMOTE = "origin";
/** Branch a checkout follows when its remote does not name a default branch. */
export const DEFAULT_BRANCH = "main";

/** Shortest gap between two plugin syncs, so bursts of sessions and subagents fetch once. */
export const SYNC_INTERVAL_MILLISECONDS = 5 * 60_000;
/** Longest a non-blocking git command may run before it counts as failed. */
export const GIT_COMMAND_TIMEOUT_MILLISECONDS = 60_000;
/** Git setting that fails instead of prompting for credentials. */
export const GIT_TERMINAL_PROMPT_ENV = "GIT_TERMINAL_PROMPT";
/** GIT_TERMINAL_PROMPT value that disables prompts. */
export const GIT_TERMINAL_PROMPT_DISABLED = "0";
/**
 * Checkouts fetched at once. OpenSSH's default MaxStartups drops connections past
 * 10 pending handshakes, which made a full parallel sync fail at random.
 */
export const SYNC_CONCURRENCY = 4;
/** Git subcommand sync runs through the wrapper, for the checkout's credential. */
export const FETCH_SUBCOMMAND = "fetch";
/** Ref prefix of the default remote's tracking branches. */
export const REMOTE_HEAD_PREFIX = `refs/remotes/${DEFAULT_REMOTE}/`;
/** Length of the abbreviated commits in sync output. */
export const SHORT_COMMIT_LENGTH = 7;
/** Prefixes of git's own error lines, which say more than its trailing advice. */
export const GIT_ERROR_PREFIXES = ["fatal:", "error:"];
/** Sync detail when git failed without printing anything. */
export const GIT_FAILED_DETAIL = "git exited with an error";
/** Git error fragments that mean another git process holds the checkout or a ref. */
export const LOCK_ERROR_MARKERS = [".lock'", "cannot lock ref"];
/** Sync detail for a checkout an overlapping run holds. */
export const SYNC_LOCKED_DETAIL = "another sync running";
/** Check and sync detail for a listed checkout that is not on disk. */
export const MISSING_CHECKOUT_DETAIL = "checkout missing (clone it)";
/** Check and sync detail for a listed path that is not a git checkout. */
export const NOT_GIT_CHECKOUT_DETAIL = "not a git checkout";
/** Sync detail for a checkout that is a linked worktree of another. */
export const LINKED_WORKTREE_DETAIL = "linked worktree";

/** Prefix of the plugin's sync log lines. */
export const SYNC_LOG_PREFIX = `${CLI_NAME} ${SYNC_COMMAND}:`;
/** Prefix of hidden file names skipped when listing wrapper commands. */
export const HIDDEN_FILE_PREFIX = ".";
/** Tool hook that runs before a tool executes. */
/** Shell hook that runs before a shell is created. */
export const SHELL_CREATE_BEFORE_HOOK = "create.before" as const;
/** Branches that may only be pushed while the remote branch does not exist yet. */
export const PROTECTED_PUSH_BRANCHES = [DEFAULT_BRANCH, "master"];
/** Repository name suffix identifying a forge wiki repository, which has no pull requests. */
export const WIKI_REPO_SUFFIX = ".wiki";
/** Prefix of a full branch ref, used to recognise branch destinations. */
export const BRANCH_REF_PREFIX = "refs/heads/";
/** Prefix of a full tag ref, used to recognise tag refspecs. */
export const TAG_REF_PREFIX = "refs/tags/";
/** Separator between a refspec's source and destination. */
export const REFSPEC_SEPARATOR = ":";
/** Prefix forcing a refspec update. */
export const FORCE_REFSPEC_PREFIX = "+";
/** Glob matching every branch in a refspec destination. */
export const ALL_BRANCHES_GLOB = "*";
/** Push options that update every branch on the remote. */
export const ALL_BRANCH_PUSH_OPTIONS = ["--all", "--branches", "--mirror"];
/** Push option naming the push repository. */
export const REPO_OPTION = "--repo";
/** Prefix of a `--repo=<repository>` push option with its value attached. */
export const REPO_OPTION_PREFIX = `${REPO_OPTION}=`;
/** Python program that runs the PR policy checker. */
export const PYTHON_PROGRAM = "python3";
/** Forge command that manages pull requests. */
export const PR_COMMAND = "pr";
/** Forge subcommand that creates a pull request. */
export const PR_CREATE_SUBCOMMAND = "create";
/** Option requiring a pull request merge to match a given head commit. */
export const MATCH_HEAD_COMMIT_OPTION = "--match-head-commit";
/** Position of a pull request number among merge command positionals (pr, merge, number). */
export const MERGE_PR_NUMBER_POSITION = 2;
/** Separator between segments of a forge API path. */
export const API_PATH_SEPARATOR = "/";
/** Separator between a repository name and an issue or pull request number in a reference. */
export const REFERENCE_SEPARATOR = "#";
/** Task reference naming an issue as `owner/repo#number`, as the merge preflight accepts. */
export const TASK_REFERENCE_PATTERN = /^[\w.-]+\/[\w.-]+#[1-9][0-9]*$/;
/** Full-length lowercase hexadecimal commit SHA, as the merge preflight accepts. */
export const HEAD_SHA_PATTERN = /^[0-9a-f]{40}$/;
/** Forge subcommand that calls the forge API directly. */
export const GT_API_SUBCOMMAND = "api";
/** First path segment of a forge API repository path. */
export const REPOS_PATH_SEGMENT = "repos";
/** Path segment naming a repository's pull requests in the forge API. */
export const PULLS_PATH_SEGMENT = "pulls";
/** Path segment naming a repository's issues in the forge API. */
export const ISSUES_PATH_SEGMENT = "issues";
/** Path segment naming issue or PR comments in the forge API. */
export const COMMENTS_PATH_SEGMENT = "comments";
/** Path segment naming a repository's branches in the forge API. */
export const BRANCHES_PATH_SEGMENT = "branches";
/** Path segment naming a repository's commits in the forge API. */
export const COMMITS_PATH_SEGMENT = "commits";
/** Path segment naming a commit's combined status in the forge API. */
export const STATUS_PATH_SEGMENT = "status";
/** Path segment naming a pull request's changed files in the forge API. */
export const FILES_PATH_SEGMENT = "files";
/** Forge API path returning the authenticated account. */
export const USER_API_PATH = "user";
/** Suffix appended to a pull request API path to fetch its raw unified diff. */
export const DIFF_PATH_SUFFIX = ".diff";
/** Marker prefix naming a pull request's task issue in its body. */
export const AUTO_TASK_MARKER_PREFIX = "Auto-Task:";
/** Prefix of refusal lines from the merge guard. */
export const MERGE_GUARD_FAILED_PREFIX = `${CLI_NAME}: merge guard refused`;
/** Line separator inside forge API text bodies. */
/** Token ending option parsing in forge arguments. */
export const END_OF_OPTIONS_TOKEN = "--";
/** Option naming a pull request's base branch, also the checker's base option. */
export const BASE_BRANCH_OPTION = "--base";
/** Short option naming a pull request's base branch. */
export const BASE_BRANCH_SHORT_OPTION = "-B";
/** Option naming a pull request's head branch. */
export const HEAD_BRANCH_OPTION = "--head";
/** Short option naming a pull request's head branch. */
export const HEAD_BRANCH_SHORT_OPTION = "-H";
/** Option passing the working tree to the PR policy checker. */
export const PR_POLICY_WORKING_TREE_OPTION = "--working-tree";
/** Option passing the repository name to the PR policy checker. */
export const PR_POLICY_REPOSITORY_NAME_OPTION = "--repository-name";
/** Workspace-relative path of the PR policy checker. */
export const PR_POLICY_CHECKER_PATH = "pr_policy.py";
/** Prefix of refusal lines from the pr-create guard. */
export const PR_GUARD_FAILED_PREFIX = `${CLI_NAME}: pr guard refused`;
/** Forge subcommand that edits an issue or pull request. */
export const FORGE_EDIT_SUBCOMMAND = "edit";
/** Prefix of refusal lines from the issue-edit guard. */
export const ISSUE_GUARD_FAILED_PREFIX = `${CLI_NAME}: issue guard refused`;
/** Separator between a pr create head's owner and branch name. */
export const FORGE_HEAD_BRANCH_SEPARATOR = ":";
/** Identity use a pull request creator needs to merge its own pull request. */
export const MERGE_CAPABILITY = "merge" as const;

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
/** Prefix of a home-relative path in configuration files. */
/** Standalone home directory symbol in configuration files. */
export const HOME_DIRECTORY_SYMBOL = "~";

/** Plugin package root, exported to workspace wrappers. */
export const PLUGIN_ROOT_ENV = "OTTI_HARNESS_ROOT";
/** Plugin package root for otti-identity wrappers; PLUGIN_ROOT_ENV stays as the legacy alias. */
export const IDENTITY_ROOT_ENV = "OTTI_IDENTITY_ROOT";
/** Environment overrides for workspace-specific identity paths. */
export const WORKSPACE_LAYOUT_PATH_ENV = "OTTI_IDENTITY_WORKSPACE_LAYOUT";
export const INGRESS_ROUTES_PATH_ENV = "OTTI_IDENTITY_INGRESS_ROUTES";
export const PR_POLICY_CHECKER_PATH_ENV = "OTTI_IDENTITY_PR_POLICY_CHECKER";
/** Environment variable carrying serialized task merge policy JSON to agent-exec. */
export const MERGE_POLICY_ENV = "OTTI_IDENTITY_MERGE_POLICY";
/** Identity plugin option defaults. */
export const DEFAULT_IDENTITY_ENABLED = true;
export const DEFAULT_IDENTITY_REGISTRY_PATH = ".opencode/identities.yaml";
export const DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH = WORKSPACE_LAYOUT_PATH;
export const DEFAULT_IDENTITY_INGRESS_ROUTES_PATH = INGRESS_ROUTES_PATH;
export const DEFAULT_IDENTITY_PR_POLICY_CHECKER_PATH = PR_POLICY_CHECKER_PATH;
export const DEFAULT_IDENTITY_SYNC = true;
