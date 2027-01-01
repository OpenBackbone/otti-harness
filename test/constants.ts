import { join } from "node:path"
import {
  API_PATH_SEPARATOR,
  CORE_WORKTREE_CONFIG_KEY,
  DEFAULT_DISCUSSION_AGENTS,
  FORGE_GITHUB,
  GIT_DIRECTORY_NAME,
  PULLS_PATH_SEGMENT,
  REPOS_PATH_SEGMENT,
  TASK_STATE_COMMENT_MARKER,
} from "../src/constants"

export const TEST_SHA_A = "1111111111111111111111111111111111111111"
export const TEST_SHA_B = "2222222222222222222222222222222222222222"
export const TEST_TASK_REF = "acme/widget#42"
export const TEST_ISSUE_URL = "https://github.com/acme/widget/issues/42"
export const TEST_NOW = "2026-01-02T03:04:05.000Z"
export const TEST_LATER = "2026-01-02T04:05:06.000Z"
export const TEST_BRANCH = "42-add-widget"
export const TEST_PLAN_TEXT = "Ship the widget"
export const TEST_RELEASE_BRANCH = "release"
export const TEST_REPO_LABEL = "acme/widget"
export const TEST_SOURCE_REPO = "/workspace/widget"
export const TEST_REPO_PATH = "apps/widget"
export const TEST_WORKSPACE = "/workspace"
export const TEST_WORKTREE_PATH = "/workspace/.worktrees/42-add-widget/widget"
export const TEST_GITHUB_URL = "https://github.com/acme/widget.git"
export const TEST_GITEA_HOST = "git.example.test"
export const TEST_GITEA_URL = `ssh://git@${TEST_GITEA_HOST}/acme/widget.git`
export const TEST_TEMP_PREFIX = "otti-harness-test-"
export const TEST_REVIEWER_AGENT = "reviewer"
export const TEST_CUSTOM_REVIEWER_AGENT = "reviewer-astra-test"
export const TEST_IMPLEMENTER_AGENT = "implementer"
export const TEST_FAMILY_A = "deepseek"
export const TEST_FAMILY_B = "openai"
export const TEST_SESSION_ID = "session-test"
export const TEST_SESSION_ID_A = "session-a"
export const TEST_SESSION_ID_B = "session-b"
export const TEST_CHILD_SESSION_ID = "child-of-a"
export const TEST_GRANDCHILD_SESSION_ID = "grandchild-of-a"
export const TEST_CYCLE_SESSION_A = "cycle-1"
export const TEST_CYCLE_SESSION_B = "cycle-2"
export const TEST_OTHER_TASK_REF = "acme/widget#99"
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

/* Identity layer test fixtures and constants. */
/** Fixtures captured or derived for the tests. */
export const TEST_DATA_DIRECTORY = join(import.meta.dir, "fixtures", "identity");
export const TEST_CUSTOM_IDENTITY_OPTIONS = {
  enabled: false,
  registryPath: ".config/identities.yaml",
  workspaceLayoutPath: "layout/workspace.yaml",
  ingressRoutesPath: "layout/routes.yaml",
  prPolicyCheckerPath: "checks/policy.py",
  sync: false,
};

/** Registry with one Gitea agent and one owner identity. */
export const TEST_REGISTRY_PATH = join(TEST_DATA_DIRECTORY, "identities.yaml");
/** Workspace whose Gitea host is resolved from its layout and ingress routes. */
export const MODEL_WORKSPACE_DIRECTORY = join(TEST_DATA_DIRECTORY, "model-workspace");
/** Registry of the model workspace. */
export const MODEL_REGISTRY_PATH = join(MODEL_WORKSPACE_DIRECTORY, "registry", "identities.yaml");
/** Environment variable the shell searches for tools. */
export const PATH_ENV = "PATH";
/** Prefix of every temporary directory a test creates. */
export const TEMPORARY_DIRECTORY_PREFIX = "agent-identity-test-";
/** Body of the stand-in tool binaries. */
export const FAKE_TOOL_SCRIPT = "#!/bin/sh\n";
/** Git options that give test commits an author without touching any config. */
export const TEST_COMMIT_IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@example.test"];
/** File the sync test commits to and edits. */
export const TRACKED_FILE_NAME = "README.md";
/** Git's index lock, which an overlapping git process holds. */
export const INDEX_LOCK_FILE_NAME = "index.lock";
/** Workspace path of a wiki checkout in push guard tests. */
export const WIKI_CHECKOUT_PATH = "wiki";
/** Canonical GitHub URL of a wiki repository in push guard tests. */
export const WIKI_REMOTE_URL = "https://github.com/OpenBackbone/otti.wiki.git";
/** Wiki-like URL with an extra path segment that must not be treated as a wiki repository. */
export const WIKI_EXTRA_SEGMENT_URL = "https://github.com/OpenBackbone/otti.wiki/extra.git";
/** Non-wiki URL carrying `.wiki` in a query string that must not be treated as a wiki repository. */
export const WIKI_QUERY_URL = "https://github.com/OpenBackbone/otti?x=.wiki";
/** Non-wiki URL carrying `.wiki` in a fragment that must not be treated as a wiki repository. */
export const WIKI_FRAGMENT_URL = "https://github.com/OpenBackbone/otti#.wiki";
/** Wiki URL on an unregistered host that must not bypass branch protection. */
export const UNKNOWN_HOST_WIKI_URL = "https://unknown.example/org/repo.wiki.git";
/** Workspace path of the public Otti checkout in push guard tests. */
export const OTTI_CHECKOUT_PATH = "public/OpenBackbone/otti";
/** `checkouts` label of the Otti GitHub repository. */
export const OTTI_REMOTE_LABEL = "github/OpenBackbone/otti";
/** Canonical GitHub URL of the Otti checkout. */
export const OTTI_REMOTE_URL = "https://github.com/OpenBackbone/otti.git";
/** Workspace path of a second public checkout in multi-URL push guard tests. */
export const BLOG_CHECKOUT_PATH = "blog";
/** `checkouts` label of the second public GitHub repository in push guard tests. */
export const BLOG_REMOTE_LABEL = "github/example/blog";
/** Canonical GitHub URL of the second public checkout in push guard tests. */
export const BLOG_REMOTE_URL = "https://github.com/example/blog.git";
/** Stand-in push guard program used by the tests. */
export const TEST_PUSH_GUARD = "guard";
/** Tag name used by the push guard tag tests. */
export const TEST_TAG_NAME = "v1.2.3";
/** Branch-only name used by the push guard tag tests, with no matching tag. */
export const TEST_MISSING_TAG_BRANCH_NAME = "v9.9.9";
/** ID of the gitea agent identity in selection tests. */
export const GITEA_AGENT_IDENTITY_ID = "gitea-bot";
/** Workspace-relative path of the unregistered repo in registration tests. */
export const UNREGISTERED_CHECKOUT_PATH = join("apps", "new-repo");
/** Name of the worktrees directory inside a workspace root in tests. */
export const WORKTREES_DIRECTORY_NAME = ".worktrees";
/** Separate git directory mimicking a submodule-style repo metadata path inside `.git/modules`. */
export const SEPARATE_GIT_DIR_PATH = join(GIT_DIRECTORY_NAME, "modules", "otti");
/** Git init option storing metadata in a separate git directory. */
export const GIT_SEPARATE_DIR_OPTION = "--separate-git-dir";
/** Git arguments setting `core.worktree` in a test repository. */
export const GIT_SET_CORE_WORKTREE_ARGUMENTS = ["config", CORE_WORKTREE_CONFIG_KEY];
/** Body of the invalid selection file in selection tests. */
export const INVALID_SELECTION_CONTENT = "not json\n";
/** Git arguments initializing a test repository. */
export const GIT_INIT_ARGUMENTS = ["init", "-q"];
/** Git arguments adding a remote in tests, before the remote name and URL. */
export const GIT_REMOTE_ADD_ARGUMENTS = ["remote", "add"];
/** Git arguments adding a linked worktree in tests, before its branch option and path. */
export const GIT_WORKTREE_ADD_ARGUMENTS = ["worktree", "add"];
/** Git option naming a new branch in tests. */
export const TEST_NEW_BRANCH_OPTION = "-b";
/** Pull request number used by merge guard tests. */
export const TEST_PR_NUMBER = "12";
/** Head SHA used by merge guard tests. */
export const TEST_HEAD_SHA = "0123456789abcdef0123456789abcdef01234567";
/** Other full-length SHA used as a mismatched head in merge guard tests. */
export const TEST_OTHER_HEAD_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
/** Task reference named by the Auto-Task marker in merge guard tests. */
export const TEST_TASK_REFERENCE = "example/Agents#305";
/** Repository of the checkout merge guard tests run in. */
export const MERGE_TEST_REPOSITORY = "OpenBackbone/otti";
/** Forge API path of the pull request merge guard tests fetch. */
export const MERGE_TEST_PULL_PATH =
  [REPOS_PATH_SEGMENT, MERGE_TEST_REPOSITORY, PULLS_PATH_SEGMENT, TEST_PR_NUMBER].join(API_PATH_SEPARATOR);
/** Workspace-relative path of the repo checkout in skill check tests. */
export const SKILL_TEST_CHECKOUT_PATH = "apps/demo-app";
/** Canonical test-host remote URL matching `testdata/identities.yaml` in skill check tests. */
export const SKILL_TEST_REMOTE_URL = "ssh://git@gitea/example/Agents.git";
/** Skill ID created inside the skill check test fixture. */
export const SKILL_TEST_ID = "demo-skill";
/** Placeholder file keeping an empty skill directory tracked in tests. */
export const GITKEEP_FILENAME = ".gitkeep";
/** Placeholder skill body written in skill check tests. */
export const TEST_SKILL_CONTENT = "---\nname: Demo\ndescription: Test skill\n---\n";
/** Remote HTTP skill catalog URL skipped by local skill path checks in tests. */
export const TEST_HTTP_SKILL_CATALOG_URL = "https://example.test/skills/";
/** TOML key naming checked skill globs in `pudu.toml` fixtures. */
export const PUDU_SKILLS_GLOB_KEY = "skills_glob";
/** YAML header opening a workspace layout repository list in test fixtures. */
export const WORKSPACE_REPOS_YAML_HEADER = "repos:";
/** YAML item prefix naming a repository path in test fixtures. */
export const WORKSPACE_REPO_PATH_PREFIX = "  - path: ";
/** Fixture directory name with a valid gitea-cli hosts.yml mapping. */
export const GITEA_CLI_VALID_FIXTURE = "gitea-cli-valid";
/** Fixture directory name with a missing gitea-cli ssh_host mapping. */
export const GITEA_CLI_MISSING_FIXTURE = "gitea-cli-missing";

/** Fixture names used by push-guard committed-tree tests. */
export const TEST_COMMITTED_LEAK_FILENAME = "committed-leak.txt";
export const TEST_UNTRACKED_LEAK_FILENAME = "untracked-leak.txt";
export const TEST_IGNORED_LEAK_FILENAME = "ignored-leak.txt";
export const TEST_LEAK_CONTENT = "secret";
export const TEST_LEAK_DIRECTORY_NAME = "target";
/** Custom discussion agent list used by options tests. */
export const TEST_CUSTOM_DISCUSSION_AGENTS = [...DEFAULT_DISCUSSION_AGENTS, "architect"];
/** Shared todo IDs and secondary PR metadata for workflow and store tests. */
export const TEST_GROUP_TITLE = "Ship the widget";
export const TEST_GROUP_TASK_TITLE = "Add the widget";
export const TEST_GROUP_TASK_TITLE_B = "Document the widget";
export const TEST_DEFINITION_OF_DONE = "Widget renders in the app and its tests pass";
export const TEST_CONTEXT_NOTE = "The widget renders through the blue path";
export const TEST_BEHAVIOUR_GUIDELINES = "Understand before adding";
export const TEST_CODING_GUIDELINES = "Name functions with verbs";
export const TEST_GROUP_TASK_ID_3 = "T3";
export const TEST_UNKNOWN_GROUP_TASK_ID = "T99";
export const TEST_TODO_ID_1 = "T1";
export const TEST_TODO_ID_2 = "T2";
export const TEST_PR_REVIEWER_AGENT = "reviewer-pr-astra";
export const TEST_PR_REFERENCE = "acme/widget#7";
export const TEST_REPLAN_REASON = "The widget scope changed with the new spec";
export const TEST_STOP_REASON = "Stop shipping the widget today";
export const TEST_NOTE_ID_1 = "N1";
export const TEST_NOTE_ID_2 = "N2";
export const TEST_NOTE_ID_3 = "N3";
export const TEST_WAIT_ID_1 = "W1";
export const TEST_WAIT_ID_2 = "W2";
export const TEST_CI_URL = "https://ci.example.invalid/widget/runs/1";
export const TEST_BRANCH_NAME = "widget-branch";
export const TEST_SECOND_PR_NUMBER = 8;
export const TEST_SECOND_PR_KEY = `${TEST_REPO_LABEL}#${TEST_SECOND_PR_NUMBER}`;
/** Shared issue-comment fixtures for forge adapter tests. */
export const TEST_GITEA_ISSUE_URL = `https://${TEST_GITEA_HOST}/${TEST_REPO_LABEL}/issues/42`;
export const TEST_BOT_AUTHOR = "bot-user";
export const TEST_OTHER_AUTHOR = "other-user";
export const TEST_GITEA_COMMENT_ID = 81;
export const TEST_FOREIGN_COMMENT_ID = 9999;
export const TEST_GITHUB_COMMENT_ID = 8215574458;
export const TEST_QUOTED_PLAN_COMMENT = `Auto-Plan\n\nPersist state in ${TASK_STATE_COMMENT_MARKER}.`;
export const TEST_NEW_ISSUE_INPUT = { title: "Add widget", body: "Spec body" };
