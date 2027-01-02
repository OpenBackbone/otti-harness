import type { Config } from "../src/identity/types"

/** File name of the synthetic GitHub App private key under the test credentials path. */
export const TEST_CREDENTIAL_KEY = "test.pem"
/** ID of the synthetic GitHub App identity. */
export const TEST_GITHUB_IDENTITY_ID = "github-test"
/** Description of the synthetic Gitea identity. */
export const TEST_GITEA_IDENTITY_DESCRIPTION = "Gitea agent for example repositories"
/** Description of the synthetic GitHub identity. */
export const TEST_GITHUB_IDENTITY_DESCRIPTION = "GitHub App for the Otti repository"
/** Installation token returned by fake GitHub App token exchanges. */
export const TEST_GITHUB_TOKEN = "ghs_test"
/** Shell command passed through shell-hook tests. */
export const TEST_SHELL_COMMAND = "git status"
/** POSIX shell used to run replaced failure commands in tests. */
export const TEST_SHELL_PATH = "/bin/sh"
/** Minimal PATH used in shell hook failure tests. */
export const TEST_MINIMAL_PATH = "/usr/bin:/bin"
/** Detail of the simulated provider failure. */
export const TEST_INJECTION_FAILURE_DETAIL = "token exchange failed"
/** Full injected failure message expected by tests. */
export const TEST_INJECTION_FAILURE_MESSAGE = `cannot apply identity ${TEST_GITHUB_IDENTITY_ID}: ${TEST_INJECTION_FAILURE_DETAIL}`
/** Prefix of a broken-selection failure message. */
export const TEST_SELECTION_FAILURE_PREFIX = "identity selection cannot be applied"
/** Public message for unexpected provider errors. */
export const TEST_UNEXPECTED_FAILURE_MESSAGE = "unexpected identity provider error"
/** Directory name used for one test checkout. */
export const TEST_CHECKOUT_DIRECTORY = "checkout"
/** Directory name used for the malformed-remote checkout. */
export const TEST_MALFORMED_CHECKOUT_DIRECTORY = "malformed-checkout"
/** Content written to the tracked file before a hook commit test. */
export const TEST_FILE_CONTENT = "updated content\n"
/** Git config key used to verify preserving existing shell config entries. */
export const TEST_GIT_CONFIG_KEY = "core.autocrlf"
/** Git config value paired with TEST_GIT_CONFIG_KEY. */
export const TEST_GIT_CONFIG_VALUE = "false"

/** Synthetic identity plugin config used by tests. */
export const TEST_IDENTITY_CONFIG: Config = {
  credentialsPath: "~/credentials",
  hosts: {
    gitea: {
      canonical: "ssh://git@192.0.2.10:222/",
      web: "https://gitea.example.test",
      ssh_alias: "gitea-bot",
      gt_user: "example-agent",
    },
    github: {
      canonical: "https://github.com/",
      aliases: ["github-agent"],
    },
  },
  identities: [
    {
      id: "gitea-bot",
      host: "gitea",
      account: "example-agent",
      name: "OpenCode Agent",
      email: "example-agent@noreply.gitea.example.test",
      description: TEST_GITEA_IDENTITY_DESCRIPTION,
      provider: "gitea",
      repos: ["example/*"],
      agent: true,
    },
    {
      id: TEST_GITHUB_IDENTITY_ID,
      host: "github",
      account: "test[bot]",
      name: "Test Bot",
      email: "123+test[bot]@users.noreply.github.com",
      description: TEST_GITHUB_IDENTITY_DESCRIPTION,
      provider: "github-app",
      repos: ["OpenBackbone/otti"],
      agent: true,
      app: { id: 12345, installation: 67890, key: TEST_CREDENTIAL_KEY },
    },
    {
      id: "owner-gitea",
      host: "gitea",
      account: "example-owner",
      provider: "owner",
      agent: false,
    },
  ],
}

export const TEST_PLUGIN_OPTIONS = { identity: TEST_IDENTITY_CONFIG }

/** Prefix of every temporary directory a test creates. */
export const TEMPORARY_DIRECTORY_PREFIX = "agent-identity-test-"
/** Body of the stand-in tool binaries. */
export const FAKE_TOOL_SCRIPT = "#!/bin/sh\n"
/** Git options that give test commits an author without touching any config. */
export const TEST_COMMIT_IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@example.test"]
/** File the sync test commits to and edits. */
export const TRACKED_FILE_NAME = "README.md"
/** Canonical GitHub URL of the Otti checkout. */
export const OTTI_REMOTE_URL = "https://github.com/OpenBackbone/otti.git"
/** Gitea remote using the configured SSH alias. */
export const GITEA_REMOTE_URL = "ssh://git@gitea-bot/example/Agents.git"
/** ID of the gitea agent identity in selection tests. */
export const GITEA_AGENT_IDENTITY_ID = "gitea-bot"
/** Body of the invalid selection file in selection tests. */
export const INVALID_SELECTION_CONTENT = "not json\n"
/** Git arguments initializing a test repository. */
export const GIT_INIT_ARGUMENTS = ["init", "-q", "-b", "main"]
/** Git arguments adding a remote in tests, before the remote name and URL. */
export const GIT_REMOTE_ADD_ARGUMENTS = ["remote", "add"]
/** Author line expected when the configured gitea identity commits. */
export const TEST_GITEA_AUTHOR = "OpenCode Agent <example-agent@noreply.gitea.example.test>"

/** Synthetic reviewer constants used by otti-reviewer tests. */
export const TEST_REVIEWER_PROVIDER_ID = "example-provider"
export const TEST_REVIEWER_MODEL_ID = "example-model"
export const TEST_REVIEWER_MODEL_VARIANT = "low"
export const TEST_REVIEWER_MODEL_SPEC = `${TEST_REVIEWER_PROVIDER_ID}/${TEST_REVIEWER_MODEL_ID}#${TEST_REVIEWER_MODEL_VARIANT}`
export const TEST_REVIEWER_MODEL_WITHOUT_VARIANT = `${TEST_REVIEWER_PROVIDER_ID}/${TEST_REVIEWER_MODEL_ID}`
export const TEST_REVIEWER_AGENT_ID = "custom-reviewer"
export const TEST_OTHER_AGENT_ID = "other-agent"
export const TEST_REVIEWER_DESCRIPTION = "Synthetic reviewer for automated tests"
export const TEST_RULES_PRIMARY_PATH = "/abs/rules/core.md"
export const TEST_RULES_SECONDARY_PATH = "/abs/rules/lang.md"
export const TEST_RULES_HOME_RELATIVE_PATH = "~/rules/core.md"
export const TEST_RULES_RELATIVE_PATH = "rules/core.md"
export const TEST_CODING_RULES_PRIMARY = "# Primary coding rules\n\nUse named constants.\n"
export const TEST_CODING_RULES_SECONDARY = "# Secondary coding rules\n\nKeep branches flat.\n"
export const TEST_DEFAULT_CREATED_SESSION_ID = "ses_created"
export const TEST_REVIEW_SESSION_ID = "ses_review_1"
export const TEST_PARENT_SESSION_ID = "ses_parent_1"
export const TEST_OTHER_PARENT_SESSION_ID = "ses_parent_other"
export const TEST_REVIEW_TARGET = "example/demo#42 at 0123456789abcdef"
export const TEST_REVIEW_WORKTREE = "/workspace/.worktrees/demo"
export const TEST_REVIEW_GOAL = "Add helper without duplicating existing utilities"
export const TEST_REVIEW_OUT_OF_SCOPE = "CLI flags"
export const TEST_REVIEW_NOTES = "Fix range: aaa..bbb"
export const TEST_STALE_APPROVE_REPLY = "OLD APPROVE"
export const TEST_REVIEW_REPLY = "Coding rules check: pass\n\nAPPROVE"
export const TEST_REVIEW_ERROR_MESSAGE = "model request failed"
export const TEST_INVALID_MODEL_SPECS = ["no-slash", "/model", "provider/", "provider/model#", "provider/#low"] as const
export const TEST_MESSAGE_ID_OLD = "msg_old"
export const TEST_MESSAGE_ID_NEW = "msg_new"
export const TEST_MESSAGE_ID_USER = "msg_user"
export const TEST_MESSAGE_ID_REPLY = "msg_reply"
export const TEST_MESSAGE_ID_ERROR = "msg_err"
