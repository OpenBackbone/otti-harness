import { join } from "node:path"

/** Fixtures captured or derived for the tests. */
export const TEST_DATA_DIRECTORY = join(import.meta.dir, "fixtures", "identity")
export const TEST_CUSTOM_IDENTITY_OPTIONS = {
  enabled: false,
  registryPath: ".config/identities.yaml",
  workspaceLayoutPath: "layout/workspace.yaml",
  ingressRoutesPath: "layout/routes.yaml",
}

/** Registry with one Gitea agent and one owner identity. */
export const TEST_REGISTRY_PATH = join(TEST_DATA_DIRECTORY, "identities.yaml")
/** Workspace whose Gitea host is resolved from its layout and ingress routes. */
export const MODEL_WORKSPACE_DIRECTORY = join(TEST_DATA_DIRECTORY, "model-workspace")
/** Registry of the model workspace. */
export const MODEL_REGISTRY_PATH = join(MODEL_WORKSPACE_DIRECTORY, "registry", "identities.yaml")
/** Environment variable the shell searches for tools. */
export const PATH_ENV = "PATH"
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
/** ID of the gitea agent identity in selection tests. */
export const GITEA_AGENT_IDENTITY_ID = "gitea-bot"
/** Body of the invalid selection file in selection tests. */
export const INVALID_SELECTION_CONTENT = "not json\n"
/** Git arguments initializing a test repository. */
export const GIT_INIT_ARGUMENTS = ["init", "-q"]
/** Git arguments adding a remote in tests, before the remote name and URL. */
export const GIT_REMOTE_ADD_ARGUMENTS = ["remote", "add"]
/** Workspace-relative path of the repo checkout in skill check tests. */
export const SKILL_TEST_CHECKOUT_PATH = "apps/demo-app"
/** Canonical test-host remote URL matching `testdata/identities.yaml` in skill check tests. */
export const SKILL_TEST_REMOTE_URL = "ssh://git@gitea/example/Agents.git"
/** Skill ID created inside the skill check test fixture. */
export const SKILL_TEST_ID = "demo-skill"
/** Placeholder file keeping an empty skill directory tracked in tests. */
export const GITKEEP_FILENAME = ".gitkeep"
/** Placeholder skill body written in skill check tests. */
export const TEST_SKILL_CONTENT = "---\nname: Demo\ndescription: Test skill\n---\n"
/** Remote HTTP skill catalog URL skipped by local skill path checks in tests. */
export const TEST_HTTP_SKILL_CATALOG_URL = "https://example.test/skills/"
/** TOML key naming checked skill globs in `pudu.toml` fixtures. */
export const PUDU_SKILLS_GLOB_KEY = "skills_glob"
/** YAML header opening a workspace layout repository list in test fixtures. */
export const WORKSPACE_REPOS_YAML_HEADER = "repos:"
/** YAML item prefix naming a repository path in test fixtures. */
export const WORKSPACE_REPO_PATH_PREFIX = "  - path: "
/** Fixture directory name with a valid gitea-cli hosts.yml mapping. */
export const GITEA_CLI_VALID_FIXTURE = "gitea-cli-valid"
/** Fixture directory name with a missing gitea-cli ssh_host mapping. */
export const GITEA_CLI_MISSING_FIXTURE = "gitea-cli-missing"
