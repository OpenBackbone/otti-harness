import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";

import { runCheck } from "../src/identity/check";
import {
  expandHome,
  getIngressRoutesPath,
  getWorkspaceLayoutPath,
  loadConfig,
  validateConfig,
} from "../src/identity/config";
import {
  ACTIVE_TOOL_ENV,
  ALL_BRANCH_PUSH_OPTIONS,
  ALL_BRANCHES_GLOB,
  BASE_BRANCH_OPTION,
  BIN_DIR_ENV,
  BRANCH_REF_PREFIX,
  BIN_DIR_LIST_ENV,
  COMMON_DIR_FILE_NAME,
  CONFIG_PATH_ENV,
  DEFAULT_BRANCH,
  DEFAULT_GENERATED_PATHS,
  DEFAULT_IDENTITY_REGISTRY_PATH,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_NEEDS_HUMAN_LABELS,
  DEFAULT_PRIOR_ART_HEADING,
  DEFAULT_PROTECTED_PATHS,
  DEFAULT_REMOTE,
  END_OF_OPTIONS_TOKEN,
  AUTO_TASK_MARKER_PREFIX,
  FETCH_SUBCOMMAND,
  FORCE_REFSPEC_PREFIX,
  GITEA_CLI_CONFIG_DIR_ENV,
  GIT_CONFIG_COUNT_ENV,
  GIT_DIRECTORY_NAME,
  GIT_TOOL,
  GT_API_SUBCOMMAND,
  GT_TOOL,
  HEAD_BRANCH_OPTION,
  HOME_DIRECTORY_PREFIX,
  HOME_ENV,
  WORKSPACE_ENV,
  INGRESS_ROUTES_PATH,
  INGRESS_ROUTES_PATH_ENV,
  PR_POLICY_CHECKER_PATH,
  PR_POLICY_CHECKER_PATH_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
  LINE_SEPARATOR,
  LINKED_WORKTREE_DETAIL,
  MERGE_CAPABILITY,
  MATCH_HEAD_COMMIT_OPTION,
  MERGE_GUARD_FAILED_PREFIX,
  MERGE_POLICY_ENV,
  MISSING_SKILLS_CONFIG_DETAIL,
  OPENCODE_CONFIG_FILENAME,
  PR_COMMAND,
  PR_CREATE_SUBCOMMAND,
  PR_POLICY_REPOSITORY_NAME_OPTION,
  PR_POLICY_WORKING_TREE_OPTION,
  PROTECTED_PUSH_BRANCHES,
  PUDU_CONFIG_FILENAME,
  PUDU_SKILL_GLOB_SUFFIX,
  PUSH_CURRENT_BRANCH_HINT,
  PYTHON_PROGRAM,
  REFERENCE_SEPARATOR,
  REFSPEC_SEPARATOR,
  REMOTE_HEAD_PREFIX,
  REPO_OPTION,
  REGISTRY_FILE_NAME,
  SELECTION_FILE_NAME,
  SKILL_DIRECTORY_CANDIDATES,
  SKILL_ENTRY_FILENAME,
  SYNC_LOCKED_DETAIL,
  UNREADABLE_SELECTION_DETAIL,
  UNREGISTERED_CHECKOUT_DETAIL,
  WORKSPACE_LAYOUT_PATH,
} from "../src/constants";
import { findTool, repoInfo, runCommand, type GitOutcome } from "../src/identity/git";
import { giteaGitEnv } from "../src/identity/providers/gitea";
import { githubGitEnv, mintToken, signJwt } from "../src/identity/providers/github-app";
import { formatRemoteLabel, matchesRepo, parseRemote } from "../src/identity/remote";
import { resolve, useIdentity } from "../src/identity/resolve";
import { getIdentityEnvironmentValues, getIdentityWorkspaceRoot } from "../src/identity/runtime";
import { readSelection, selectionPath, writeSelection } from "../src/identity/selection";
import { workspaceCheckouts } from "../src/identity/workspace";
import type { Config, Identity, ParsedRemote } from "../src/identity/types";
import { parseIdentityPluginOptions } from "../src/options";
import {
  BLOG_CHECKOUT_PATH,
  BLOG_REMOTE_LABEL,
  BLOG_REMOTE_URL,
  FAKE_TOOL_SCRIPT,
  INDEX_LOCK_FILE_NAME,
  MODEL_REGISTRY_PATH,
  MODEL_WORKSPACE_DIRECTORY,
  OTTI_CHECKOUT_PATH,
  OTTI_REMOTE_LABEL,
  OTTI_REMOTE_URL,
  PATH_ENV,
  TEMPORARY_DIRECTORY_PREFIX,
  TEST_COMMIT_IDENTITY,
  TEST_DATA_DIRECTORY,
  TEST_MISSING_TAG_BRANCH_NAME,
  TEST_COMMITTED_LEAK_FILENAME,
  TEST_IGNORED_LEAK_FILENAME,
  TEST_LEAK_CONTENT,
  TEST_LEAK_DIRECTORY_NAME,
  TEST_PUSH_GUARD,
  TEST_UNTRACKED_LEAK_FILENAME,
  TEST_REGISTRY_PATH,
  TEST_TAG_NAME,
  GIT_INIT_ARGUMENTS,
  GIT_REMOTE_ADD_ARGUMENTS,
  GIT_SEPARATE_DIR_OPTION,
  GIT_SET_CORE_WORKTREE_ARGUMENTS,
  GIT_WORKTREE_ADD_ARGUMENTS,
  GITEA_AGENT_IDENTITY_ID,
  GITEA_CLI_MISSING_FIXTURE,
  GITEA_CLI_VALID_FIXTURE,
  GITKEEP_FILENAME,
  INVALID_SELECTION_CONTENT,
  MERGE_TEST_PULL_PATH,
  MERGE_TEST_REPOSITORY,
  PUDU_SKILLS_GLOB_KEY,
  SKILL_TEST_CHECKOUT_PATH,
  SKILL_TEST_ID,
  SKILL_TEST_REMOTE_URL,
  TEST_HEAD_SHA,
  TEST_HTTP_SKILL_CATALOG_URL,
  TEST_NEW_BRANCH_OPTION,
  TEST_OTHER_HEAD_SHA,
  TEST_PR_NUMBER,
  TEST_SKILL_CONTENT,
  TEST_TASK_REFERENCE,
  TRACKED_FILE_NAME,
  UNREGISTERED_CHECKOUT_PATH,
  UNKNOWN_HOST_WIKI_URL,
  WIKI_CHECKOUT_PATH,
  WIKI_EXTRA_SEGMENT_URL,
  WIKI_FRAGMENT_URL,
  WIKI_QUERY_URL,
  WIKI_REMOTE_URL,
  WORKSPACE_REPO_PATH_PREFIX,
  WORKSPACE_REPOS_YAML_HEADER,
  WORKTREES_DIRECTORY_NAME,
  SEPARATE_GIT_DIR_PATH,
} from "./constants";


/** Identity variables redirecting registry/layout resolution: tests set them explicitly, never inherit them from the host shell. Bin-dir and plugin-root variables stay, since test subprocesses locate real tools through them. */
const AMBIENT_IDENTITY_ENV_VARS = [
  CONFIG_PATH_ENV,
  INGRESS_ROUTES_PATH_ENV,
  PR_POLICY_CHECKER_PATH_ENV,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH_ENV,
] as const;

/** Sets environment variables for one test and puts the previous values back afterwards. */
class ToolEnvironment {
  private readonly previous = new Map<string, string | undefined>();

  set(name: string, value: string | undefined): void {
    if (!this.previous.has(name)) this.previous.set(name, process.env[name]);
    if (value === undefined) {
      delete process.env[name];
      return;
    }
    process.env[name] = value;
  }

  restore(): void {
    for (const [name, value] of this.previous) {
      if (value === undefined) {
        delete process.env[name];
        continue;
      }
      process.env[name] = value;
    }
  }
}

/** Runs a test body in a fresh temporary directory, then restores the environment and removes it. */
async function withTemporaryDirectory(
  body: (root: string, environment: ToolEnvironment) => void | Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), TEMPORARY_DIRECTORY_PREFIX));
  const environment = new ToolEnvironment();
  for (const name of AMBIENT_IDENTITY_ENV_VARS) environment.set(name, undefined);
  try {
    await body(root, environment);
  } finally {
    environment.restore();
    rmSync(root, { recursive: true, force: true });
  }
}

/** Creates a directory holding an executable stand-in for a tool. */
function createToolDirectory(
  parent: string,
  directoryName: string,
  script = FAKE_TOOL_SCRIPT,
  toolName = GIT_TOOL,
): string {
  const directory = join(parent, directoryName);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, toolName), script, { mode: 0o755 });
  return directory;
}

/** Returns the registry path under a workspace root. */
function registryPath(root: string): string {
  return join(root, ".opencode", REGISTRY_FILE_NAME);
}

/** Creates a stand-in git directory and the environment for running agent-exec against it. */
function createAgentExecEnvironment(root: string, script = FAKE_TOOL_SCRIPT): Record<string, string> {
  const bin = createToolDirectory(root, "bin", script);
  return {
    PATH: [bin, ...(process.env.PATH ?? "").split(delimiter)].join(delimiter),
    [CONFIG_PATH_ENV]: registryPath(root),
    [BIN_DIR_ENV]: "",
    [BIN_DIR_LIST_ENV]: "",
  };
}

/** Runs the real git binary in a directory, bypassing any identity wrappers on PATH. */
function runGit(cwd: string, args: string[]): void {
  execFileSync(findTool(GIT_TOOL), args, { cwd });
}

/** Runs real git for runSync instead of the wrapper, so fetches need no identity. */
function runSyncGit(cwd: string, args: string[]): Promise<GitOutcome> {
  return runCommand(findTool(GIT_TOOL), cwd, args);
}

const AGENT_EXEC_PATH = join(import.meta.dir, "..", "src", "identity", "agent-exec.ts");

/** Runs the agent-exec entry point as a subprocess, returning its exit status and output. */
function runAgentExec(args: string[], cwd: string, env: Record<string, string>): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    ...env,
    GIT_PAGER: "cat",
    PAGER: "cat",
  };
  delete childEnv[ACTIVE_TOOL_ENV];
  const result = Bun.spawnSync([process.execPath, AGENT_EXEC_PATH, ...args], {
    cwd,
    env: childEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    status: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

/** Commits one change to the tracked file in a checkout. */
function commitChange(cwd: string, content: string): void {
  writeFileSync(join(cwd, TRACKED_FILE_NAME), content);
  runGit(cwd, ["add", TRACKED_FILE_NAME]);
  runGit(cwd, [...TEST_COMMIT_IDENTITY, "commit", "-q", "-m", content]);
}

const hosts = {
  gitea: {
    canonical: "ssh://git@192.0.2.10:222/",
    web: "https://gitea.example.test",
    aliases: ["gitea.example.test", "192.0.2.10:222", "gitea-bot"],
    ssh_alias: "gitea-bot",
    gt_user: "example-agent",
  },
  github: {
    canonical: "https://github.com/",
    web: "https://github.com",
    aliases: ["github.com", "github-agent"],
  },
};

const giteaRemote: ParsedRemote = {
  host: "gitea",
  owner: "example",
  repo: "Agents",
  raw: "ssh://git@gitea-bot/example/Agents.git",
  canonical: "ssh://git@192.0.2.10:222/example/Agents.git",
};

const githubTestIdentity: Identity = {
  id: "github-test",
  host: "github",
  account: "test[bot]",
  provider: "github-app",
  app: { id: 0, installation: 0, key: "/nope" },
  repos: ["OpenBackbone/otti"],
  uses: ["read"],
  agent: true,
};

/** One guard command invocation recorded by a fake runner. */
interface RunCall {
  program: string;
  cwd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

/** Creates a temporary git checkout whose push remote is `url`. */
function createCheckout(parent: string, name: string, url: string): string {
  const path = join(parent, name);
  mkdirSync(path, { recursive: true });
  runGit(path, ["init", "-q", "-b", DEFAULT_BRANCH]);
  runGit(path, ["remote", "add", DEFAULT_REMOTE, url]);
  commitChange(path, "initial");
  return path;
}

/** Builds a registry whose public checkout is the Otti GitHub repository. */
describe("remote", () => {
  test("normalizes gitea and github forms", () => {
    expect(parseRemote(giteaRemote.raw, hosts)).toMatchObject({
      host: "gitea",
      owner: "example",
      repo: "Agents",
    });
    expect(parseRemote("ssh://git@192.0.2.10:222/example/Agents.git", hosts)).toMatchObject({
      host: "gitea",
      owner: "example",
      repo: "Agents",
    });
    expect(parseRemote("https://gitea.example.test/example/Agents.git", hosts)).toMatchObject({
      host: "gitea",
      owner: "example",
      repo: "Agents",
    });
    expect(parseRemote("git@github.com:OpenBackbone/otti.git", hosts)).toMatchObject({
      host: "github",
      owner: "OpenBackbone",
      repo: "otti",
    });
    expect(parseRemote("https://github.com/OpenBackbone/otti", hosts)).toMatchObject({
      host: "github",
      owner: "OpenBackbone",
      repo: "otti",
    });
    expect(parseRemote("git@github-agent:OpenBackbone/otti.git", hosts)).toMatchObject({
      host: "github",
      owner: "OpenBackbone",
      repo: "otti",
    });
  });

  test("rejects unknown remotes", () => {
    expect(parseRemote("https://gitlab.com/a/b.git", hosts)).toBeNull();
    expect(parseRemote("not a url", hosts)).toBeNull();
  });

  test("matches repo patterns", () => {
    expect(matchesRepo({ repos: ["example/*"] }, giteaRemote)).toBe(true);
    expect(matchesRepo({ repos: ["other/shells"] }, giteaRemote)).toBe(false);
    expect(matchesRepo({ repos: [] }, giteaRemote)).toBe(false);
  });
});

describe("registry", () => {
  test("the fixture registry is valid", async () => {
    const config = await loadConfig(TEST_REGISTRY_PATH);
    expect(config.version).toBe(1);
    expect(config.identities.some((identity) => identity.id === "gitea-bot")).toBe(true);
    expect(config.identities.some((identity) => identity.id === "owner-gitea")).toBe(true);
  });

  test("rejects duplicates, unknown hosts and owner repos", () => {
    const base = {
      version: 1,
      hosts: { gitea: { aliases: ["gitea"] } },
      identities: [],
    };
    const agent = (overrides: Record<string, unknown>) => ({
      id: "a",
      host: "gitea",
      account: "bot",
      name: "Bot",
      email: "bot@example.test",
      provider: "gitea",
      repos: ["o/r"],
      uses: ["read"],
      agent: true,
      ...overrides,
    });

    for (const identities of [
      [agent({}), agent({})],
      [agent({ host: "other" })],
      [agent({ id: "owner", provider: "owner", agent: false, repos: ["o/r"] })],
      [agent({ uses: ["nope"] })],
    ]) {
      expect(() => validateConfig({ ...base, identities }, "test")).toThrow();
    }
  });

  const minimalPushGuardBase = {
    version: 1,
    hosts: { github: { aliases: ["github.com"] } },
    identities: [
      { id: "owner-github", host: "github", account: "owner", provider: "owner", uses: ["read"], agent: false },
    ],
  };


})

describe("providers", () => {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  test("signs a GitHub App JWT", () => {
    const now = 1_700_000_000;
    const jwt = signJwt(12345, pair.privateKey, now);
    const [header, payload, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims).toMatchObject({ iss: 12345, iat: now - 60, exp: now + 540 });
    const verify = createVerify("RSA-SHA256");
    verify.update(`${header}.${payload}`);
    expect(verify.verify(pair.publicKey, signature, "base64url")).toBe(true);
  });

  test("exchanges a JWT for an installation token", async () => {
    await withTemporaryDirectory(async (root) => {
      const key = join(root, "app.pem");
      writeFileSync(key, pair.privateKey, { mode: 0o600 });
      const identity: Identity = {
        ...githubTestIdentity,
        name: "Test Agent",
        email: "1+test[bot]@users.noreply.github.com",
        app: { id: 12345, installation: 67890, key },
      };
      const calls: { url: string; init: RequestInit | undefined }[] = [];
      const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ token: "ghs_test", expires_at: "2030-01-01T00:00:00Z" }), { status: 201 });
      }) as typeof fetch;

      const token = await mintToken(identity, fakeFetch);
      expect(token.token).toBe("ghs_test");
      expect(calls[0].url).toBe("https://api.github.com/app/installations/67890/access_tokens");
      expect((calls[0].init?.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);
    });
  });

  test("fails closed without an app", async () => {
    await expect(mintToken(githubTestIdentity)).rejects.toThrow();
  });

  test("builds git environment entries", async () => {
    const fixture: Config = { version: 1, hosts: { gitea: hosts.gitea }, identities: [] };
    const gitea: Identity = {
      id: "gitea-bot",
      host: "gitea",
      account: "example-agent",
      name: "OpenCode Agent",
      email: "example-agent@noreply.gitea.example.test",
      provider: "gitea",
      repos: ["example/*"],
      uses: ["read", "commit", "push"],
      agent: true,
    };
    await withTemporaryDirectory((root, environment) => {
      const gtDirectory = createToolDirectory(root, "real-gt", FAKE_TOOL_SCRIPT, GT_TOOL);
      environment.set(PATH_ENV, gtDirectory);
      environment.set(BIN_DIR_ENV, undefined);
      environment.set(BIN_DIR_LIST_ENV, undefined);

      const giteaEnv = giteaGitEnv(fixture, gitea);
      expect(giteaEnv.env.GIT_AUTHOR_NAME).toBe("OpenCode Agent");
      expect(giteaEnv.config.some(([key]) => key.startsWith("url.ssh://git@gitea-bot/"))).toBe(true);
      expect(
        giteaEnv.config.some(
          ([key, value]) =>
            key.startsWith("credential.https://") &&
            key.endsWith(".helper") &&
            value.includes(join(gtDirectory, GT_TOOL)),
        ),
      ).toBe(true);
    });

    const github: Identity = {
      id: "github-test",
      host: "github",
      account: "test[bot]",
      name: "Test Bot",
      email: "123+test[bot]@users.noreply.github.com",
      provider: "github-app",
      app: { id: 1, installation: 2, key: "/nope.pem" },
      repos: ["OpenBackbone/*"],
      uses: ["read", "commit"],
      agent: true,
    };
    const githubEnv = githubGitEnv(github, parseRemote(OTTI_REMOTE_URL, hosts)!);
    expect(githubEnv.env.GIT_AUTHOR_EMAIL).toContain("test[bot]");
    expect(githubEnv.config.some(([key, value]) => key === "credential.https://github.com.helper" && value.includes("agent-identity credential"))).toBe(true);
  });
});

describe("tool resolution", () => {
  test("skips multiple listed wrapper directories", async () => {
    await withTemporaryDirectory((root, environment) => {
      const firstWrapper = createToolDirectory(root, "first-wrapper");
      const secondWrapper = createToolDirectory(root, "second-wrapper");
      const realDirectory = createToolDirectory(root, "real");

      environment.set(PATH_ENV, [firstWrapper, secondWrapper, realDirectory].join(delimiter));
      environment.set(BIN_DIR_ENV, undefined);
      environment.set(BIN_DIR_LIST_ENV, [firstWrapper, secondWrapper].join(delimiter));

      expect(findTool(GIT_TOOL)).toBe(join(realDirectory, GIT_TOOL));
    });
  });

  test("skips the primary bin directory and listed wrapper directories", async () => {
    await withTemporaryDirectory((root, environment) => {
      const primaryWrapper = createToolDirectory(root, "primary-wrapper");
      const listedWrapper = createToolDirectory(root, "listed-wrapper");
      const realDirectory = createToolDirectory(root, "real");

      environment.set(PATH_ENV, [primaryWrapper, listedWrapper, realDirectory].join(delimiter));
      environment.set(BIN_DIR_ENV, primaryWrapper);
      environment.set(BIN_DIR_LIST_ENV, listedWrapper);

      expect(findTool(GIT_TOOL)).toBe(join(realDirectory, GIT_TOOL));
    });
  });

  test("skips the bin directory passed to findTool", async () => {
    await withTemporaryDirectory((root, environment) => {
      const wrapper = createToolDirectory(root, "wrapper");
      const realDirectory = createToolDirectory(root, "real");

      environment.set(PATH_ENV, [wrapper, realDirectory].join(delimiter));
      environment.set(BIN_DIR_ENV, undefined);
      environment.set(BIN_DIR_LIST_ENV, undefined);

      expect(findTool(GIT_TOOL, wrapper)).toBe(join(realDirectory, GIT_TOOL));
    });
  });
});

describe("workspace layout", () => {
  test("resolves hosts and checkout paths from the workspace layout and ingress route source", async () => {
    const environment = new ToolEnvironment();
    for (const name of AMBIENT_IDENTITY_ENV_VARS) environment.set(name, undefined);
    try {
      const config = await loadConfig(MODEL_REGISTRY_PATH, MODEL_WORKSPACE_DIRECTORY);
      expect(config.hosts.gitea).toMatchObject({
        canonical: "ssh://git@192.0.2.10:222/",
        web: "https://gitea.example.test",
      });
      expect(config.hosts.gitea?.aliases).toContain("gitea.example.test");
      expect(await workspaceCheckouts(MODEL_WORKSPACE_DIRECTORY, config)).toEqual([
        { path: MODEL_WORKSPACE_DIRECTORY, expected: "" },
        { path: join(MODEL_WORKSPACE_DIRECTORY, "example"), expected: "" },
      ]);
    } finally {
      environment.restore();
    }
  });
});

describe("workspace path overrides", () => {
  test("honors configured workspace layout and ingress route paths", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(WORKSPACE_LAYOUT_PATH_ENV, "meta/layout.yaml");
      environment.set(INGRESS_ROUTES_PATH_ENV, "meta/ingress.yaml");
      mkdirSync(join(root, "meta"), { recursive: true });
      writeFileSync(join(root, "meta", "layout.yaml"), "git_base: ssh://git@192.0.2.20:222/\n");
      writeFileSync(
        join(root, "meta", "ingress.yaml"),
        "routes:\n  - name: gitea\n    hostname: custom-gitea.example.test\n",
      );

      const config = await loadConfig(MODEL_REGISTRY_PATH, root);
      expect(config.hosts.gitea).toMatchObject({
        canonical: "ssh://git@192.0.2.20:222/",
        web: "https://custom-gitea.example.test",
      });
      expect(getWorkspaceLayoutPath(root)).toBe(join(root, "meta", "layout.yaml"));
      expect(getIngressRoutesPath(root)).toBe(join(root, "meta", "ingress.yaml"));
    });
  });

});
/** Writes an empty registry file at the default path under a workspace root. */
function writeRegistryFile(root: string): string {
  const registry = join(root, DEFAULT_IDENTITY_REGISTRY_PATH);
  mkdirSync(dirname(registry), { recursive: true });
  writeFileSync(registry, "");
  return registry;
}

/** Initializes a git checkout with the gitea test remote and points the config env at the fixture registry. */
function initGiteaCheckout(root: string, environment: ToolEnvironment): void {
  runGit(root, GIT_INIT_ARGUMENTS);
  runGit(root, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, giteaRemote.raw]);
  environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
}

/** Points the environment at the fixture registry and the given gitea CLI fixture. */
function checkEnvironment(environment: ToolEnvironment, fixture: string): void {
  environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
  environment.set(GITEA_CLI_CONFIG_DIR_ENV, join(TEST_DATA_DIRECTORY, fixture));
}

/** Creates a checkout defining one skill under the given skills-directory candidate. */
function createSkillCheckout(root: string, candidateIndex: number): string {
  createWorkspaceLayoutFile(root, [SKILL_TEST_CHECKOUT_PATH]);
  const checkout = createCheckout(root, SKILL_TEST_CHECKOUT_PATH, SKILL_TEST_REMOTE_URL);
  const skillDirectory = join(checkout, SKILL_DIRECTORY_CANDIDATES[candidateIndex]);
  mkdirSync(join(skillDirectory, SKILL_TEST_ID), { recursive: true });
  writeFileSync(join(skillDirectory, SKILL_TEST_ID, SKILL_ENTRY_FILENAME), TEST_SKILL_CONTENT);
  return skillDirectory;
}

describe("identity workspace root", () => {
  test("finds the registry root above a linked-worktree session directory", async () => {
    await withTemporaryDirectory(async (root) => {
      writeRegistryFile(root);
      const worktree = join(root, ".worktrees", "task", "repo", "nested");
      mkdirSync(worktree, { recursive: true });
      const registryPath = DEFAULT_IDENTITY_REGISTRY_PATH;
      expect(getIdentityWorkspaceRoot(worktree, registryPath)).toBe(root);
      expect(getIdentityWorkspaceRoot(root, registryPath)).toBe(root);
    });
  });

  test("returns the session directory when no ancestor holds the registry", async () => {
    await withTemporaryDirectory(async (root) => {
      const nested = join(root, "a", "b");
      mkdirSync(nested, { recursive: true });
      expect(getIdentityWorkspaceRoot(nested, DEFAULT_IDENTITY_REGISTRY_PATH)).toBe(nested);
    });
  });

  test("returns the session directory for absolute registry paths", async () => {
    await withTemporaryDirectory(async (root) => {
      const registry = writeRegistryFile(root);
      expect(getIdentityWorkspaceRoot(root, registry)).toBe(root);
    });
  });

  test("skips a linked worktree holding a tracked registry copy", async () => {
    await withTemporaryDirectory(async (root) => {
      const registry = writeRegistryFile(root);
      const gitDirectory = join(root, GIT_DIRECTORY_NAME, "worktrees", "task");
      mkdirSync(gitDirectory, { recursive: true });
      writeFileSync(join(gitDirectory, COMMON_DIR_FILE_NAME), "../..\n");
      const linked = join(root, ".worktrees", "task");
      mkdirSync(join(linked, "repo", "nested"), { recursive: true });
      writeFileSync(join(linked, GIT_DIRECTORY_NAME), `gitdir: ${gitDirectory}\n`);
      const linkedRegistry = join(linked, DEFAULT_IDENTITY_REGISTRY_PATH);
      mkdirSync(dirname(linkedRegistry), { recursive: true });
      writeFileSync(linkedRegistry, "");

      expect(getIdentityWorkspaceRoot(linked, DEFAULT_IDENTITY_REGISTRY_PATH)).toBe(root);
      expect(getIdentityWorkspaceRoot(join(linked, "repo", "nested"), DEFAULT_IDENTITY_REGISTRY_PATH)).toBe(root);
      expect(getIdentityWorkspaceRoot(linked, registry)).toBe(root);
    });
  });

  test("publishes workspace layout paths as absolute env values", async () => {
    await withTemporaryDirectory(async (root) => {
      const options = parseIdentityPluginOptions({});
      const values = getIdentityEnvironmentValues(
        options.identity,

        join(root, REGISTRY_FILE_NAME),
        join(root, "bin"),
        root,
        root,
      );
      expect(values[WORKSPACE_LAYOUT_PATH_ENV]).toBe(join(root, WORKSPACE_LAYOUT_PATH));
      expect(values[INGRESS_ROUTES_PATH_ENV]).toBe(join(root, INGRESS_ROUTES_PATH));
    });
  });
});

describe("configured workspace environment", () => {
  test("resolves relative paths from the workspace environment", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      const customRegistry = join(root, "nested", "registry", REGISTRY_FILE_NAME);
      environment.set(CONFIG_PATH_ENV, customRegistry);
      environment.set(WORKSPACE_ENV, root);

      expect(expandHome("keys/app.pem")).toBe(join(root, "keys", "app.pem"));
      expect(getIdentityWorkspaceRoot(root, ".opencode/identities.yaml")).toBe(root);
    });
  });
});


/** Commits via agent-exec from outside the checkout and returns the commit author. */
function commitViaAgentExec(root: string, environment: ToolEnvironment, checkout: string, globalArgs: string[]): string {
  mkdirSync(checkout, { recursive: true });
  runGit(checkout, GIT_INIT_ARGUMENTS);
  runGit(checkout, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, giteaRemote.raw]);
  environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
  writeFileSync(join(checkout, "tracked.txt"), "content\n");
  runGit(checkout, ["add", "tracked.txt"]);
  const agentExec = join(import.meta.dir, "..", "src", "identity", "agent-exec.ts");
  execFileSync("bun", [agentExec, "git", ...globalArgs, "commit", "-q", "-m", "init"], { cwd: root });
  return execFileSync(findTool(GIT_TOOL), ["-C", checkout, "log", "-1", "--format=%an <%ae>"]).toString().trim();
}

describe("selection", () => {
  test("uses and reads a selection in a temporary checkout", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      initGiteaCheckout(root, environment);

      const before = resolve(await loadConfig(), root);
      expect(before.agent.map((identity) => identity.id)).toContain(GITEA_AGENT_IDENTITY_ID);
      // Exactly one agent matches this checkout, so it is auto-selected.
      expect(before.selected?.id).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(before.problem).toBeUndefined();

      const used = await useIdentity(GITEA_AGENT_IDENTITY_ID, root);
      expect(used.identity.id).toBe(GITEA_AGENT_IDENTITY_ID);
      const selection = readSelection(used.resolved.repo!.gitDir);
      expect(selection?.identity).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(selectionPath(used.resolved.repo!.gitDir)).toContain(SELECTION_FILE_NAME);

      const after = resolve(await loadConfig(), root);
      expect(after.selected?.id).toBe(GITEA_AGENT_IDENTITY_ID);

      await expect(useIdentity("owner-gitea", root)).rejects.toThrow("owner identity");
      await expect(useIdentity("github-otti", root)).rejects.toThrow();
    });
  });

  test("injects the -C checkout identity when run from outside it", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["-C", checkout])).toBe(
        "OpenCode Agent <example-agent@noreply.gitea.example.test>",
      );
    });
  });

  test("injects identity when global options with separate values precede -C", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["--work-tree", checkout, "-C", checkout])).toBe(
        "OpenCode Agent <example-agent@noreply.gitea.example.test>",
      );
    });
  });

  test("injects identity from --git-dir even when a later -C points elsewhere", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["--git-dir", join(checkout, GIT_DIRECTORY_NAME), "--work-tree", checkout, "-C", root])).toBe(
        "OpenCode Agent <example-agent@noreply.gitea.example.test>",
      );
    });
  });

  test("resolves a relative --git-dir against the directory after -C", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["--git-dir", GIT_DIRECTORY_NAME, "-C", checkout])).toBe(
        "OpenCode Agent <example-agent@noreply.gitea.example.test>",
      );
    });
  });

  test("does not auto-select over an unreadable selection file", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      initGiteaCheckout(root, environment);
      writeFileSync(selectionPath(repoInfo(root)!.gitDir), INVALID_SELECTION_CONTENT);

      const resolved = resolve(await loadConfig(), root);
      expect(resolved.selected).toBeNull();
      expect(resolved.problem).toContain(UNREADABLE_SELECTION_DETAIL);
    });
  });
});

describe("check", () => {
  test("reports a missing gitea ssh_host mapping", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      checkEnvironment(environment, GITEA_CLI_MISSING_FIXTURE);
      const issues = await runCheck(root);
      expect(issues).toContainEqual({
        level: "error",
        target: "gt",
        message:
          "ssh_host is unset; gt in checkouts needs gitea-bot:22. Run gt config set ssh_host gitea-bot:22 --host https://gitea.example.test",
      });
    });
  });

  test("accepts the gitea-bot ssh_host mapping", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      checkEnvironment(environment, GITEA_CLI_VALID_FIXTURE);
      expect(await runCheck(root)).toEqual([]);
    });
  });

  test("reports checkout skill directories missing from opencode.json and pudu.toml", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      checkEnvironment(environment, GITEA_CLI_VALID_FIXTURE);
      const skillDirectory = createSkillCheckout(root, 1);
      writeFileSync(join(root, OPENCODE_CONFIG_FILENAME), JSON.stringify({ skills: [TEST_HTTP_SKILL_CATALOG_URL] }));
      writeFileSync(join(root, PUDU_CONFIG_FILENAME), formatPuduSkillsToml([]));

      const issues = await runCheck(root);
      const expectedRelative = `${SKILL_TEST_CHECKOUT_PATH}/${SKILL_DIRECTORY_CANDIDATES[1]}`;
      expect(issues).toContainEqual({
        level: "error",
        target: SKILL_TEST_CHECKOUT_PATH,
        message: `skill directory ${expectedRelative} is not listed in ${OPENCODE_CONFIG_FILENAME}`,
      });
      expect(issues).toContainEqual({
        level: "error",
        target: SKILL_TEST_CHECKOUT_PATH,
        message: `skill glob ${expectedRelative}${PUDU_SKILL_GLOB_SUFFIX} is not listed in ${PUDU_CONFIG_FILENAME}`,
      });
    });
  });

  test("reports missing opencode.json and pudu.toml when a checkout defines skills", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      checkEnvironment(environment, GITEA_CLI_VALID_FIXTURE);
      const skillDirectory = createSkillCheckout(root, 2);

      const issues = await runCheck(root);
      expect(issues).toContainEqual({
        level: "error",
        target: OPENCODE_CONFIG_FILENAME,
        message: MISSING_SKILLS_CONFIG_DETAIL,
      });
      expect(issues).toContainEqual({
        level: "error",
        target: PUDU_CONFIG_FILENAME,
        message: MISSING_SKILLS_CONFIG_DETAIL,
      });
    });
  });

  test("accepts home-relative skill paths, ignores empty skill folders and non-directory files named skills", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      checkEnvironment(environment, GITEA_CLI_VALID_FIXTURE);
      environment.set(HOME_ENV, dirname(root));
      createWorkspaceLayoutFile(root, [SKILL_TEST_CHECKOUT_PATH]);
      const checkout = createCheckout(root, SKILL_TEST_CHECKOUT_PATH, SKILL_TEST_REMOTE_URL);
      const agentsSkills = join(checkout, SKILL_DIRECTORY_CANDIDATES[2]);
      mkdirSync(join(agentsSkills, SKILL_TEST_ID), { recursive: true });
      writeFileSync(join(agentsSkills, SKILL_TEST_ID, SKILL_ENTRY_FILENAME), TEST_SKILL_CONTENT);
      // A regular file named `skills` must not crash directory traversal.
      writeFileSync(join(checkout, SKILL_DIRECTORY_CANDIDATES[0]), "");
      const emptyOpencodeSkills = join(checkout, SKILL_DIRECTORY_CANDIDATES[1]);
      mkdirSync(emptyOpencodeSkills, { recursive: true });
      writeFileSync(join(emptyOpencodeSkills, GITKEEP_FILENAME), "");

      const relativeAgentsSkills = `${SKILL_TEST_CHECKOUT_PATH}/${SKILL_DIRECTORY_CANDIDATES[2]}`;
      const homeRelativeEntry = `${HOME_DIRECTORY_PREFIX}${basename(root)}/${relativeAgentsSkills}`;
      writeFileSync(
        join(root, OPENCODE_CONFIG_FILENAME),
        JSON.stringify({ skills: [homeRelativeEntry, TEST_HTTP_SKILL_CATALOG_URL] }),
      );
      writeFileSync(
        join(root, PUDU_CONFIG_FILENAME),
        formatPuduSkillsToml([`${relativeAgentsSkills}${PUDU_SKILL_GLOB_SUFFIX}`]),
      );

      expect(await runCheck(root)).toEqual([]);
    });
  });
});

/** Formats a minimal `pudu.toml` defining `skills_glob` for check tests. */
function formatPuduSkillsToml(globs: string[]): string {
  return `${PUDU_SKILLS_GLOB_KEY} = ${JSON.stringify(globs)}${LINE_SEPARATOR}`;
}

/** Writes a minimal workspace.yaml listing the given checkout paths for check tests. */
function createWorkspaceLayoutFile(root: string, paths: string[]): void {
  const layoutPath = join(root, WORKSPACE_LAYOUT_PATH);
  mkdirSync(dirname(layoutPath), { recursive: true });
  const lines = [WORKSPACE_REPOS_YAML_HEADER];
  for (const path of paths) {
    lines.push(`${WORKSPACE_REPO_PATH_PREFIX}${path}`);
  }
  writeFileSync(layoutPath, `${lines.join(LINE_SEPARATOR)}${LINE_SEPARATOR}`);
}

