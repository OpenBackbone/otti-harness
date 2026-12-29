import { FORGE_GITHUB } from "../src/constants"

export const TEST_SHA_A = "1111111111111111111111111111111111111111"
export const TEST_SHA_B = "2222222222222222222222222222222222222222"
export const TEST_TASK_REF = "acme/widget#42"
export const TEST_ISSUE_URL = "https://github.com/acme/widget/issues/42"
export const TEST_NOW = "2026-01-02T03:04:05.000Z"
export const TEST_LATER = "2026-01-02T04:05:06.000Z"
export const TEST_BRANCH = "42-add-widget"
export const TEST_RELEASE_BRANCH = "release"
export const TEST_REPO_LABEL = "acme/widget"
export const TEST_SOURCE_REPO = "/workspace/widget"
export const TEST_WORKTREE_PATH = "/workspace/.worktrees/42-add-widget/widget"
export const TEST_GITHUB_URL = "https://github.com/acme/widget.git"
export const TEST_GITEA_HOST = "git.example.test"
export const TEST_GITEA_URL = `ssh://git@${TEST_GITEA_HOST}/acme/widget.git`
export const TEST_TEMP_PREFIX = "otti-harness-test-"
export const TEST_REVIEWER_AGENT = "reviewer"
export const TEST_IMPLEMENTER_AGENT = "implementer"
export const TEST_FAMILY_A = "deepseek"
export const TEST_FAMILY_B = "openai"
export const TEST_SESSION_ID = "session-test"
export const TEST_LOCAL_REPO = "/workspace/local-repo"
export const TEST_PULL_REQUEST = {
  key: `${TEST_REPO_LABEL}#7`,
  number: 7,
  url: "https://github.com/acme/widget/pull/7",
  forge: FORGE_GITHUB,
  repo: TEST_REPO_LABEL,
  worktreePath: TEST_WORKTREE_PATH,
  title: "Add widget",
  headSHA: TEST_SHA_A,
  state: "open" as const,
}
