/** Plugin ID, also the prefix of every plugin log line. */
export const PLUGIN_ID = "otti-harness"
export const LOG_PREFIX = `${PLUGIN_ID}:`

/** Namespace of the task workflow tools: effective tool IDs are `otti_<name>`. */
export const TOOL_NAMESPACE = "otti"
export const TOOL_NAMESPACE_DESCRIPTION = "otti-harness deterministic task workflow tools"
export const TOOL_NAMES = {
  taskStart: "task_start",
  taskPlan: "task_plan",
  taskOpenPr: "task_open_pr",
  taskReview: "task_review",
  taskMerge: "task_merge",
  taskFinish: "task_finish",
  taskStatus: "task_status",
} as const

/** Tool descriptions shown to the model; each names its place in the workflow. */
export const TOOL_DESCRIPTIONS = {
  taskStart:
    "Start a task: verify the issue, create one worktree per repo on the task branch, and record the task. Call before any edit in a new task.",
  taskPlan:
    "Record the implementation plan as an Auto-Plan comment on the task issue and unlock edits in the task worktrees.",
  taskOpenPr:
    "Push the task branch, check the diff policy, open the pull request, and move the task to reviewing.",
  taskReview:
    "Record a reviewer verdict for the current pull request head. The reviewer must come from a different model family than the implementer.",
  taskMerge:
    "Run the merge preflight (approval at the current head, CI green, policy, labels) and merge the approved pull request.",
  taskFinish:
    "Remove clean task worktrees and local branches, then mark the task finished.",
  taskStatus: "Show the active task stage, worktrees, pull requests, and next step.",
} as const

/** Returns the effective tool ID the model sees, e.g. `otti_task_start`. */
export function fullToolName(name: string): string {
  return `${TOOL_NAMESPACE}_${name}`
}

/** Storage keys; each task record is one JSON value. */
export const STORAGE_KEY_TASK = `${PLUGIN_ID}.task`

/** Key of the per-session instruction entry that summarizes the active task. */
export const INSTRUCTION_ENTRY_KEY = `${PLUGIN_ID}.task`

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
export const STAGES = [
  STAGE_STARTED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_APPROVED,
  STAGE_FINISHED,
] as const
export const EDITABLE_STAGES: ReadonlySet<string> = new Set([
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_APPROVED,
])

/** Review verdicts. */
export const VERDICT_APPROVE = "approve"
export const VERDICT_CHANGES = "changes"
export const VERDICTS = [VERDICT_APPROVE, VERDICT_CHANGES] as const

/** Forge names and forge detection inputs. */
export const FORGE_AUTO = "auto"
export const FORGE_GITHUB = "github"
export const FORGE_GITEA = "gitea"
export const FORGE_LOCAL = "local"
export const FORGE_NAMES = [FORGE_AUTO, FORGE_GITHUB, FORGE_GITEA, FORGE_LOCAL] as const
export const DEFAULT_FORGE = FORGE_AUTO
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
export const FORGE_PR = "pr"
export const FORGE_CREATE = "create"
export const FORGE_VIEW = "view"
export const FORGE_COMMENT = "comment"
export const FORGE_CHECKS = "checks"
export const FORGE_MERGE = "merge"
export const ARG_TITLE = "--title"
export const ARG_BODY = "--body"
export const ARG_BASE = "--base"
export const ARG_HEAD = "--head"
export const ARG_MATCH_HEAD_COMMIT = "--match-head-commit"
export const ARG_DELETE_BRANCH = "--delete-branch"
export const FLAG_JSON = "--json"
export const FLAG_YES = "--yes"

/** JSON fields requested from forge CLIs. */
export const ISSUE_JSON_FIELDS = "state,title,labels"
export const GITHUB_PR_JSON_FIELDS = "number,url,headRefOid,state,labels,body,baseRefName"
export const GITEA_PR_JSON_FIELDS = "number,url,head_sha,state,labels,merged,body,base"
export const CHECKS_JSON_FIELDS = "name,state"

/** Check states that count as passing. */
export const FORGE_JSON_SUCCESS_STATES = new Set([
  "success",
  "skipped",
  "skipping",
  "neutral",
  "pass",
])

/** Hook names and effect values the plugin registers on. */
export const TOOL_EXECUTE_BEFORE_HOOK = "execute.before"
export const TOOL_EXECUTE_AFTER_HOOK = "execute.after"
export const PERMISSION_EVALUATE_HOOK = "evaluate"
export const SESSION_CONTEXT_HOOK = "context"
export const SESSION_PROMPT_HOOK = "prompt"
export const PERMISSION_EFFECT_DENY = "deny"

/** Task workflow defaults. */
export const DEFAULT_BASE_BRANCH = "main"
export const DEFAULT_WORKTREE_ROOT = ".worktrees"
export const DEFAULT_MAX_CHANGED_LINES = 800
export const DEFAULT_NEEDS_HUMAN_LABELS = ["needs-human"]
export const DEFAULT_PROTECTED_PATHS = [
  "AGENTS.md",
  "SKILL.md",
  "CODEOWNERS",
  "skills/**",
  ".opencode/**",
  ".gitea/**",
  ".github/**",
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
  "compose*.yml",
  "compose*.yaml",
  "docker-compose*.yml",
  "docker-compose*.yaml",
  "deploy/**",
  "migrations/**",
  "**/migrations/**",
  "*auth*/**",
  "*secret*/**",
  "*credential*/**",
  "**/auth/**",
  "**/authn/**",
  "**/authz/**",
  "**/oauth/**",
  "**/sso/**",
  "**/rbac/**",
  "**/security/**",
  "**/crypto/**",
  "**/secrets/**",
  "**/credentials/**",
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
  "**/fixtures/**",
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
export const MERGE_METHODS = ["merge", "squash", "rebase"] as const
export const DEFAULT_MERGE_METHOD = "merge"
export const MERGE_METHOD_FLAGS: Readonly<Record<string, string>> = {
  merge: "--merge",
  squash: "--squash",
  rebase: "--rebase",
}

/** Branch derivation and validation. */
export const BRANCH_SLUG_MAX_LENGTH = 40
export const BRANCH_NAME_PATTERN = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\/$)[A-Za-z0-9._/-]+$/
export const BRANCH_SLUG_SEPARATOR = "-"
export const BRANCH_SLUG_INVALID = /[^a-z0-9]+/g
export const SHA_PATTERN = /^[0-9a-f]{40}$/

/** Task reference and review comment conventions. */
export const TASK_REF_SEPARATOR = "#"
export const TASK_REF_PATTERN = /^([^\s#/]+\/[^\s#]+)#(\d+)$/
export const ISSUE_URL_PATH_PATTERN = /^\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)\/?$/
export const PR_URL_NUMBER_PATTERN = /\/(?:pull|pulls)\/(\d+)\/?$/
export const AUTO_PLAN_HEADER = "Auto-Plan"
export const AUTO_REVIEW_PREFIX = "Auto-Review"
export const AUTO_TASK_PREFIX = "Auto-Task"
export const REVIEW_VERDICT_PREFIX = "VERDICT:"
export const REVIEW_VERDICT_APPROVE_LINE = "VERDICT: APPROVE"
export const REVIEW_VERDICT_CHANGES_LINE = "VERDICT: CHANGES"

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
export const ISO_DATE_LENGTH = 10
export const UTC_DAY_START = "T00:00:00Z"
export const MILLISECONDS_PER_DAY = 86_400_000
export const MIN_RETENTION_DAYS = 1
export const MAX_LOGGED_CALLS = 10_000
export const HOME_DIRECTORY_PREFIX = "~/"

/** Coding rules skill bundled with the plugin. */
export const CODING_RULES_SKILL_ID = "coding-rules"
export const CODING_RULES_SKILL_NAME = "Coding rules"
export const CODING_RULES_SKILL_DESCRIPTION =
  "Must use whenever you write, refactor or review code: naming, comments, constants, functions, complexity, errors, reuse and tests."
export const CODING_RULES_SKILL_RELATIVE_PATH = "skills/coding-rules/SKILL.md"
export const CODING_RULES_SKILL_AUTOINVOKE = true
export const FILE_ENCODING = "utf8"

/** Command binaries configured by the user; defaults resolve through PATH. */
export const DEFAULT_BINARIES = {
  git: "git",
  gh: "gh",
  gt: "gt",
} as const

/** Command binary names used for missing-binary errors. */
export const COMMAND_NOT_FOUND_EXIT_CODE = 127

/** Shell commands that bypass the plugin's merge gate. */
export const DIRECT_FORGE_MERGE_PATTERN = /(?:^|[\s;&|(/])(?:gh|gt)\s+pr\s+merge(?:\s|$)/
export const DIRECT_FORGE_MERGE_DENIAL =
  "direct `gh pr merge` / `gt pr merge` is disabled by otti-harness: use the otti_task_merge tool, which runs the merge preflight"
