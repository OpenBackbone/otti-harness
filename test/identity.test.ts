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
  getMergePolicy,
  getPrPolicyCheckerPath,
  getWorkspaceLayoutPath,
  loadConfig,
  parseMergePolicy,
  validateConfig,
  type MergePolicy,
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
import { planGh, planGit, planGt } from "../src/identity/policy";
import { giteaGitEnv } from "../src/identity/providers/gitea";
import { githubGitEnv, mintToken, signJwt } from "../src/identity/providers/github-app";
import { getMergeExecArgs, isPrMergeCommand, runMergeGuard, type MergeGuardRequest } from "../src/identity/merge-guard";
import { isPrCreateCommand, runPrGuard, warnIfIdentityCannotMerge, type PrGuardRequest } from "../src/identity/pr-guard";
import { runPushGuard } from "../src/identity/push-guard";
import { formatRemoteLabel, matchesRepo, parseRemote } from "../src/identity/remote";
import { resolve, useIdentity } from "../src/identity/resolve";
import { buildMergePolicy, getIdentityEnvironmentValues, getIdentityWorkspaceRoot } from "../src/identity/runtime";
import { readSelection, selectionPath, writeSelection } from "../src/identity/selection";
import { hasSyncFailures, runSync } from "../src/identity/sync";
import type { Config, Identity, ParsedRemote } from "../src/identity/types";
import { refuseUnregisteredCheckout, workspaceCheckouts } from "../src/identity/workspace";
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
function pushGuardConfig(pushGuard?: string[], pushGuardArgs?: Record<string, string[]>): Config {
  return {
    version: 1,
    hosts: { github: hosts.github },
    checkouts: { [OTTI_CHECKOUT_PATH]: OTTI_REMOTE_LABEL },
    ...(pushGuard === undefined ? {} : { push_guard: pushGuard }),
    ...(pushGuardArgs === undefined ? {} : { push_guard_args: pushGuardArgs }),
    identities: [],
  };
}

/** Returns a fake guard runner that records its calls and reports `outcome`. */
function createRecordingRunner(outcome: GitOutcome, calls: RunCall[]): typeof runCommand {
  return async (program, cwd, args, env) => {
    calls.push({ program, cwd, args, env });
    return outcome;
  };
}

/** Returns a fake runner that succeeds for git and reports `outcome` for other programs. */
function createFetchOkRunner(outcome: GitOutcome, calls: RunCall[]): typeof runCommand {
  return async (program, cwd, args, env) => {
    calls.push({ program, cwd, args, env });
    if (program === GIT_TOOL) return { ok: true, output: "" };
    return outcome;
  };
}

/** Returns a fake runner answering with each outcome in turn. */
function createSequenceRunner(outcomes: GitOutcome[], calls: RunCall[]): typeof runCommand {
  return async (program, cwd, args, env) => {
    calls.push({ program, cwd, args, env });
    return outcomes.shift() ?? { ok: false, output: "unexpected extra call" };
  };
}

/** Arguments of a pr create invocation. */
const PR_CREATE_ARGS = [PR_COMMAND, PR_CREATE_SUBCOMMAND];
/** File name of the placeholder policy checker in pr guard tests. */
const CHECKER_FILE_NAME = "pr_policy.py";
/** File name of the absent checker in the missing-checker test. */
const MISSING_CHECKER_FILE_NAME = "missing.py";
/** Non-default base branch used by pr guard tests. */
const DEVELOP_BRANCH = "develop";
/** Feature branch taken as another pr create head in pr guard tests. */
const FEATURE_BRANCH = "feature-x";

/** Creates a checkout and placeholder checker for one pr guard run. */
function createPrGuardSetup(root: string, args: string[] = PR_CREATE_ARGS): PrGuardRequest {
  const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
  const checkerPath = join(root, CHECKER_FILE_NAME);
  writeFileSync(checkerPath, "");
  return {
    checkerPath,
    repo: repoInfo(checkout)!,
    remote: parseRemote(OTTI_REMOTE_URL, hosts)!,
    args,
  };
}

/** Arguments of a pr merge invocation. */
const PR_MERGE_ARGS = [PR_COMMAND, MERGE_CAPABILITY, TEST_PR_NUMBER];

const MERGE_BOT = "demo-gitea-bot";
const MERGE_CI = "ci / checks (pull_request)";
const MERGE_ROOT = `repos/${MERGE_TEST_REPOSITORY}`;
const MERGE_TASK_PATH = "repos/example/tasks/issues/1";
const MERGE_TASK_REF = "example/tasks#1";

function createMergePolicy(overrides: Partial<MergePolicy> = {}): MergePolicy {
  return {
    baseBranch: "main",
    requirePlan: true,
    requireReview: true,
    requireCi: true,
    requiredChecks: [MERGE_CI],
    requireBranchProtection: true,
    priorArtHeading: DEFAULT_PRIOR_ART_HEADING,
    protectedPaths: [...DEFAULT_PROTECTED_PATHS],
    repositoryProtectedPaths: { otti: ["config/custom/**"] },
    generatedPaths: [...DEFAULT_GENERATED_PATHS],
    maxChangedLines: DEFAULT_MAX_CHANGED_LINES,
    protectTests: true,
    needsHumanLabels: [...DEFAULT_NEEDS_HUMAN_LABELS],
    ...overrides,
  };
}

/** Creates an in-memory Gitea API fixture and runner for TypeScript merge guard tests. */
function createMergeFixture() {
  const api: Record<string, unknown> = {
    user: { login: MERGE_BOT },
    [MERGE_TASK_PATH]: { state: "open", labels: [], comments: 1 },
    [`${MERGE_TASK_PATH}/comments?limit=50&page=1`]: [
      { id: 1, user: { login: MERGE_BOT }, created_at: 1, updated_at: 1, body: "Auto-Plan\nShip.\n\n## Prior art\n- Reuse." },
    ],
    [`${MERGE_ROOT}/branches/main`]: {
      protected: true, enable_status_check: true, status_check_contexts: [MERGE_CI], user_can_push: false, user_can_merge: true,
    },
    [`${MERGE_ROOT}/commits/${TEST_HEAD_SHA}/status`]: {
      state: "success", statuses: [{ context: MERGE_CI, status: "success" }],
    },
    [`${MERGE_ROOT}/pulls/${TEST_PR_NUMBER}`]: {
      state: "open", draft: false, mergeable: true, user: { login: MERGE_BOT }, base: { ref: "main" },
      head: { repo: { full_name: MERGE_TEST_REPOSITORY }, sha: TEST_HEAD_SHA },
      comments: 1, body: `${AUTO_TASK_MARKER_PREFIX} ${MERGE_TASK_REF}`, labels: [], changed_files: 1,
    },
    [`${MERGE_ROOT}/pulls/${TEST_PR_NUMBER}/files?limit=50&page=1`]: [
      { filename: "src/app.py", status: "added", additions: 1, deletions: 0 },
    ],
    [`${MERGE_ROOT}/issues/${TEST_PR_NUMBER}/comments?limit=50&page=1`]: [
      { id: 1, user: { login: MERGE_BOT }, created_at: 1, updated_at: 1, body: `Auto-Review: ${TEST_HEAD_SHA}\nChecked.\nVERDICT: APPROVE` },
    ],
  };
  const state: { api: Record<string, unknown>; diff: string; calls: RunCall[]; runner: typeof runCommand } = {
    api,
    diff: "diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+ok\n",
    calls: [],
    runner: async (program, cwd, args, env) => {
      state.calls.push({ program, cwd, args, env });
      const path = args[1];
      if (args[0] === GT_API_SUBCOMMAND && path === `${MERGE_ROOT}/pulls/${TEST_PR_NUMBER}.diff`) return { ok: true, output: state.diff };
      if (args[0] === GT_API_SUBCOMMAND && path in state.api) return { ok: true, output: JSON.stringify(state.api[path]) };
      return { ok: false, output: `unexpected call: ${program} ${args.join(" ")}` };
    },
  };
  return state;
}

function createMergeGuardSetup(root: string, args: string[] = PR_MERGE_ARGS, overrides: Partial<MergeGuardRequest> = {}): MergeGuardRequest {
  const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
  return {
    repoRoot: repoInfo(checkout)!.root,
    remote: parseRemote(OTTI_REMOTE_URL, hosts)!,
    args,
    env: {},
    expectedAuthor: MERGE_BOT,
    policy: createMergePolicy(),
    ...overrides,
  };
}

interface AgentExecFixture {
  checkout: string;
  env: Record<string, string>;
  guardCalls: string;
  pushCalls: string;
}

/** Sets up a guarded checkout, config, failing guard and a git shim that blocks real pushes. */
async function createAgentExecFixture(root: string): Promise<AgentExecFixture> {
  const guardCalls = join(root, "guard-calls.log");
  const pushCalls = join(root, "push-calls.log");
  const guard = join(root, "guard.sh");
  writeFileSync(
    guard,
    ["#!/bin/sh", 'printf "%s\\n" "$*" >> "$TEST_GUARD_CALLS"', "exit 1", ""].join("\n"),
    { mode: 0o755 },
  );
  const env = createAgentExecEnvironment(root, [
    "#!/bin/sh",
    'if [ "$1" = "push" ]; then',
    '  printf "%s\\n" "$*" >> "$TEST_PUSH_CALLS"',
    '  if [ "$2" = "--help" ]; then',
    '    echo "usage: git push"',
    "    exit 0",
    "  fi",
    '  echo "direct push reached git" >&2',
    "  exit 99",
    "fi",
    'exec "$TEST_REAL_GIT" "$@"',
    "",
  ].join("\n"));

  const fixtureConfig = await loadConfig(TEST_REGISTRY_PATH);
  const giteaAgent = fixtureConfig.identities.find((identity) => identity.agent)!;
  const identity: Identity = { ...giteaAgent, uses: [...giteaAgent.uses, "push"] };
  const guardedLabel = formatRemoteLabel(giteaRemote);
  const configPath = env[CONFIG_PATH_ENV];
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(
    configPath,
    Bun.YAML.stringify({
      version: 1,
      hosts: {
        [identity.host]: { canonical: hosts.gitea.canonical, ssh_alias: hosts.gitea.ssh_alias },
      },
      checkouts: { [OTTI_CHECKOUT_PATH]: guardedLabel },
      push_guard: [guard],
      identities: [identity],
    }),
  );

  const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, giteaRemote.raw);
  writeSelection(repoInfo(checkout)!.gitDir, {
    identity: identity.id,
    repo: guardedLabel,
    remote: giteaRemote.raw,
  });

  return {
    checkout,
    env: {
      ...env,
      TEST_GUARD_CALLS: guardCalls,
      TEST_PUSH_CALLS: pushCalls,
      TEST_REAL_GIT: findTool(GIT_TOOL),
    },
    guardCalls,
    pushCalls,
  };
}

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

  test("rejects an invalid push_guard", () => {
    expect(() => validateConfig({ ...minimalPushGuardBase, push_guard: [] }, "test")).toThrow();
    expect(() => validateConfig({ ...minimalPushGuardBase, push_guard: TEST_PUSH_GUARD }, "test")).toThrow();
    expect(() => validateConfig({ ...minimalPushGuardBase, push_guard: [TEST_PUSH_GUARD, 1] }, "test")).toThrow();
    expect(() => validateConfig({ ...minimalPushGuardBase, push_guard: [""] }, "test")).toThrow();
    expect(() => validateConfig({ ...minimalPushGuardBase, push_guard: [TEST_PUSH_GUARD] }, "test")).not.toThrow();
  });

  test("rejects an invalid push_guard_args", () => {
    expect(() => validateConfig({ ...minimalPushGuardBase, push_guard_args: [] }, "test")).toThrow();
    expect(() =>
      validateConfig({ ...minimalPushGuardBase, push_guard_args: { "bad-key": ["--allow", "owner"] } }, "test"),
    ).toThrow();
    expect(() =>
      validateConfig({ ...minimalPushGuardBase, push_guard_args: { [OTTI_REMOTE_LABEL]: [] } }, "test"),
    ).toThrow();
    expect(() =>
      validateConfig({ ...minimalPushGuardBase, push_guard_args: { [OTTI_REMOTE_LABEL]: [""] } }, "test"),
    ).toThrow();
    expect(() =>
      validateConfig({ ...minimalPushGuardBase, push_guard_args: { [OTTI_REMOTE_LABEL]: [1] } }, "test"),
    ).toThrow();
    expect(() =>
      validateConfig({ ...minimalPushGuardBase, push_guard_args: { [OTTI_REMOTE_LABEL]: ["--allow", "owner"] } }, "test"),
    ).not.toThrow();
  });
});

describe("policy", () => {
  test("classifies git commands", () => {
    const cwd = "/tmp";
    expect(planGit(["status"], cwd)).toMatchObject({ access: "read", selection: false });
    expect(planGit(["commit", "-m", "x"], cwd)).toMatchObject({ access: "commit", use: "commit", selection: true });
    expect(planGit(["commit", "--help"], cwd)).toMatchObject({ access: "read", selection: false, help: true });
    expect(planGit(["-c", "user.name=Test", "commit", "--help"], cwd)).toMatchObject({
      access: "read",
      selection: false,
      help: true,
    });
    expect(planGit(["--no-pager", "commit", "--help"], cwd)).toMatchObject({
      access: "read",
      selection: false,
      help: true,
    });
    expect(planGit(["-p", "--git-dir", ".git", "commit", "--help"], cwd)).toMatchObject({
      access: "read",
      selection: false,
      help: true,
    });
    const optionValueHelp = planGit(["commit", "--dry-run", "-m", "--help"], cwd);
    expect(optionValueHelp).toMatchObject({ access: "commit", use: "commit", selection: true });
    expect(optionValueHelp.help).toBeUndefined();
    expect(planGit(["-c", "key=value", "commit", "--dry-run", "-m", "--help"], cwd)).toMatchObject({
      access: "commit",
      use: "commit",
      selection: true,
    });
    expect(() => planGit(["-c", "user.name=Test", "commit", "--dry-run", "-m", "--help"], cwd)).toThrow();
    expect(planGit(["push"], cwd)).toMatchObject({ access: "push", use: "push", selection: true, pushArgs: [] });
    expect(planGit(["push", "-u", DEFAULT_REMOTE, DEFAULT_BRANCH], cwd)).toMatchObject({
      access: "push",
      pushArgs: ["-u", DEFAULT_REMOTE, DEFAULT_BRANCH],
    });
    expect(planGit(["fetch"], cwd)).toMatchObject({ access: "read", use: "read", selection: true });
    expect(planGit(["config", "user.name", "X"], cwd)).toMatchObject({ access: "deny" });
    expect(planGit(["remote", "set-url", DEFAULT_REMOTE, "x"], cwd)).toMatchObject({ access: "deny" });
    expect(planGit(["branch", "feature"], cwd)).toMatchObject({ access: "write", selection: true });
    expect(planGit(["tag", "-l"], cwd)).toMatchObject({ access: "read" });
  });

  test("refuses identity overrides", () => {
    expect(() => planGit(["-c", "user.name=X", "commit", "-m", "x"], "/tmp")).toThrow();
    expect(() => planGit(["commit", "--author=A <a@b>", "-m", "x"], "/tmp")).toThrow();
  });

  test("resolves repeated -C against the preceding directory", () => {
    const root = "/tmp/workspace";
    expect(planGit(["-C", "repos", "-C", "otti", "push"], root).cwd).toBe("/tmp/workspace/repos/otti");
    expect(planGit(["-Crepos", "-Cotti", "push"], root).cwd).toBe("/tmp/workspace/repos/otti");
    expect(planGit(["-C", "", "push"], root).cwd).toBe(root);
  });

  test("resolves repeated -C physically when a push guard is configured", async () => {
    await withTemporaryDirectory(async (root) => {
      const physical = join(root, "physical");
      const inner = join(physical, "inner");
      const child = join(inner, "something");
      const file = join(inner, "file");
      mkdirSync(child, { recursive: true });
      writeFileSync(file, "not a directory");
      symlinkSync(inner, join(root, "link"));

      const options = { resolvePhysicalDirectories: true };
      const plan = planGit(["-C", "link", "-C", "..", "push"], root, options);
      expect(plan.cwd).toBe(realpathSync(physical));
      expect(planGit(["-C", "link/..", "push"], root, options).cwd).toBe(realpathSync(physical));
      expect(planGit(["-C", "link/something", "push"], root, options).cwd).toBe(realpathSync(child));
      expect(() => planGit(["-C", "link/missing", "push"], root, options)).toThrow();
      expect(() => planGit(["-C", "link/file", "push"], root, options)).toThrow();
      expect(() => planGit(["-C", "missing", "push"], root, options)).toThrow();
    });
  });

  test("classifies real push help and help-shaped option values", () => {
    expect(planGit(["push", "--help"], "/tmp")).toMatchObject({ access: "read", selection: false, help: true });
    expect(planGit(["push", "-h"], "/tmp")).toMatchObject({ access: "read", selection: false, help: true });
    expect(planGit(["push", DEFAULT_REMOTE, "--help"], "/tmp")).toMatchObject({
      access: "read",
      selection: false,
      help: true,
    });
    expect(planGit(["push", "-o", "--help", DEFAULT_REMOTE], "/tmp")).toMatchObject({
      access: "push",
      pushArgs: ["-o", "--help", DEFAULT_REMOTE],
    });
    expect(planGit(["push", "-qo", "--help", DEFAULT_REMOTE], "/tmp")).toMatchObject({
      access: "push",
      pushArgs: ["-qo", "--help", DEFAULT_REMOTE],
    });
    expect(planGit(["push", "-qo--help", DEFAULT_REMOTE], "/tmp")).toMatchObject({
      access: "push",
      pushArgs: ["-qo--help", DEFAULT_REMOTE],
    });
    expect(planGit(["push", "--push-opt", "--help", DEFAULT_REMOTE], "/tmp")).toMatchObject({
      access: "push",
      pushArgs: ["--push-opt", "--help", DEFAULT_REMOTE],
    });
    expect(planGit(["push", "--push-opt=--help", DEFAULT_REMOTE], "/tmp")).toMatchObject({
      access: "push",
      pushArgs: ["--push-opt=--help", DEFAULT_REMOTE],
    });
    expect(planGit(["push", "-oq", "--help", DEFAULT_REMOTE], "/tmp")).toMatchObject({
      access: "read",
      selection: false,
      help: true,
    });
    expect(planGit(["push", "--version"], "/tmp")).toMatchObject({ access: "push", selection: true });
    expect(planGit(["push", "--help", "--version"], "/tmp")).toMatchObject({ access: "push", selection: true });
    expect(planGit(["-C", "--help", "push"], "/tmp")).toMatchObject({ cwd: "/tmp/--help", access: "push" });
    for (const option of ["--shallow-file", "--super-prefix", "--attr-source", "--exec-path"]) {
      expect(planGit([option, "status", "push"], "/tmp")).toMatchObject({
        access: "push",
        selection: true,
        pushArgs: [],
      });
      expect(planGit([option, "--help", "push"], "/tmp").help).toBeUndefined();
    }
  });

  test("carries global options that change config or the repository", () => {
    expect(planGit(["-c", "push.default=matching", "push"], "/tmp")).toMatchObject({
      configOverrides: ["push.default=matching"],
      repositoryOptions: [],
    });
    expect(planGit(["--config-env=push.default=PUSH_DEFAULT", "push"], "/tmp")).toMatchObject({
      configOverrides: ["push.default=PUSH_DEFAULT"],
    });
    expect(planGit(["--git-dir", "/tmp/git", "--work-tree=/tmp/tree", "--namespace=ns", "--bare", "push"], "/tmp")).toMatchObject({
      repositoryOptions: ["--git-dir", "--work-tree", "--namespace", "--bare"],
    });
  });

  test("classifies gh and gt commands", () => {
    expect(planGh(["pr", "create"], giteaRemote)).toMatchObject({ use: "pr", selection: true });
    expect(planGh(["pr", "merge"], giteaRemote)).toMatchObject({ use: "merge" });
    expect(planGh(["api", "repos/o/r"], giteaRemote)).toMatchObject({ access: "read" });
    expect(planGh(["api", "-X", "POST", "repos/o/r"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["api", "repos/o/r"], giteaRemote)).toMatchObject({ access: "read" });
    expect(planGt(["pr", "merge", "--repo", "example/Agents"], giteaRemote)).toMatchObject({ use: "merge" });
    expect(() => planGt(["pr", "merge", "--repo", "other/repo"], giteaRemote)).toThrow();
    expect(() => planGh(["pr", "merge", "--repo", "other/repo"], giteaRemote)).toThrow();
    expect(() => planGh(["pr", "merge", "-Rother/repo"], giteaRemote)).toThrow();
    expect(() => planGt(["pr", "merge", "-R=other/repo"], giteaRemote)).toThrow();
    expect(planGt(["pr", "merge", "-Rexample/Agents"], giteaRemote)).toMatchObject({ use: "merge" });
    expect(planGt(["branch", "delete", "old-branch"], giteaRemote)).toMatchObject({ access: "write", use: "write" });
    expect(planGt(["branch", "rm", "-R", "example/Agents", "old-branch"], giteaRemote)).toMatchObject({ access: "write", use: "write" });
    expect(planGt(["branch", "protect", "main"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGh(["repo", "create", "OpenBackbone/new"], giteaRemote)).toMatchObject({
      access: "write",
      use: "admin",
      selection: true,
    });
    expect(planGh(["repo", "delete", "OpenBackbone/otti"], giteaRemote)).toMatchObject({ access: "deny" });
  });

  test("refuses auth and write api", () => {
    const githubRemote: ParsedRemote = {
      host: "github",
      owner: "o",
      repo: "r",
      raw: "https://github.com/o/r.git",
      canonical: "https://github.com/o/r.git",
    };
    const githubComRemote: ParsedRemote = { ...githubRemote, host: "github.com" };
    const giteaSameRepoRemote: ParsedRemote = {
      host: "gitea",
      owner: "o",
      repo: "r",
      raw: "ssh://git@gitea-bot/o/r.git",
      canonical: "ssh://git@192.0.2.10:222/o/r.git",
    };
    expect(planGh(["auth", "status"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["api", "-X", "PATCH", "repos/o/r"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(
      planGt(["api", "-X", "PATCH", "repos/o/r/issues/comments/42", "-f", "body=hi"], giteaSameRepoRemote),
    ).toMatchObject({ access: "deny" });
    expect(
      planGh(["api", "-X", "PATCH", "repos/o/r/issues/comments/42", "-f", "body=hi"], githubRemote),
    ).toMatchObject({ access: "write", use: "comment", selection: true });
    expect(
      planGh(["api", "-X", "PATCH", "repos/o/r/issues/comments/42", "-f", "body=hi"], githubComRemote),
    ).toMatchObject({ access: "write", use: "comment", selection: true });
    expect(
      planGh(["api", "-X", "PATCH", "repos/o/r/issues/comments/42", "-f", "body=hi"], giteaSameRepoRemote),
    ).toMatchObject({ access: "deny" });
    expect(
      planGh(["api", "-X", "PATCH", "repos/other/repo/issues/comments/42", "-f", "body=hi"], githubRemote),
    ).toMatchObject({ access: "deny" });
    expect(
      planGh(["api", "-X", "PATCH", "repos/o/r/issues/comments/42", "-f", "body=hi"], null),
    ).toMatchObject({ access: "deny" });
    expect(
      planGh(["api", "-X", "PATCH", "repos/o/r/issues/42", "-f", "body=rewritten"], githubRemote),
    ).toMatchObject({ access: "deny" });
    expect(
      planGh(["api", "-X", "PATCH", "repos/o/r/issues/comments/42", "-F", "body=@file"], githubRemote),
    ).toMatchObject({ access: "deny" });
    expect(
      planGh(["api", "-X", "PATCH", "repos/../o/issues/comments/42", "-f", "body=hi"], githubRemote),
    ).toMatchObject({ access: "deny" });
  });

  test("allows release reads and failed-only run reruns", () => {
    expect(planGh(["release", "view", "v0.4.0", "--json", "assets"], giteaRemote)).toMatchObject({
      access: "read",
      use: "read",
      selection: true,
    });
    expect(planGh(["release", "list"], giteaRemote)).toMatchObject({ access: "read", use: "read", selection: true });
    expect(planGh(["run", "rerun", "51290535458", "--failed"], giteaRemote)).toMatchObject({
      access: "write",
      use: "write",
      selection: true,
    });
    expect(planGh(["run", "rerun", "51290535458"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGh(["run", "cancel", "51290535458"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGh(["release", "delete", "v0.4.0"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["run", "view", "1906"], giteaRemote)).toMatchObject({ access: "read", use: "read", selection: true });
    expect(planGt(["workflow", "list"], giteaRemote)).toMatchObject({ access: "read", use: "read", selection: true });
    expect(planGt(["run", "rerun", "1906", "--failed"], giteaRemote)).toMatchObject({
      access: "write",
      use: "write",
      selection: true,
    });
    expect(planGh(["run", "rerun", "51290535458", "--failed", "--failed=false"], giteaRemote)).toMatchObject({
      access: "deny",
    });
    expect(planGh(["run", "rerun", "51290535458", "--", "--failed"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["run", "rerun", "1906", "--failed=true"], giteaRemote)).toMatchObject({
      access: "write",
      use: "write",
      selection: true,
    });
    expect(planGt(["run", "rerun", "1906", "--failed", "--failed=false"], giteaRemote)).toMatchObject({
      access: "deny",
    });
    expect(planGt(["run", "rerun", "1906", "--", "--failed"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["run", "rerun", "1906", "--job", "--failed"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["run", "rerun", "1906"], giteaRemote)).toMatchObject({ access: "deny" });
    expect(planGt(["run", "cancel", "1906"], giteaRemote)).toMatchObject({ access: "deny" });
  });
});

describe("pr guard", () => {
  test("recognizes only pr create commands", () => {
    expect(isPrCreateCommand(PR_CREATE_ARGS)).toBe(true);
    expect(isPrCreateCommand([...PR_CREATE_ARGS, BASE_BRANCH_OPTION, DEVELOP_BRANCH])).toBe(true);
    expect(isPrCreateCommand(["pr", "view", "1"])).toBe(false);
    expect(isPrCreateCommand(["issue", "create"])).toBe(false);
  });

  test("runs the checker with the checkout, repository, and default base", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createPrGuardSetup(root);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);

      await runPrGuard(setup, runner);

      expect(calls.map((call) => call.program)).toEqual([GIT_TOOL, PYTHON_PROGRAM]);
      expect(calls[0].args).toEqual([FETCH_SUBCOMMAND, DEFAULT_REMOTE, DEFAULT_BRANCH]);
      expect(calls[1].args).toEqual([
        setup.checkerPath,
        PR_POLICY_WORKING_TREE_OPTION,
        setup.repo.root,
        PR_POLICY_REPOSITORY_NAME_OPTION,
        "OpenBackbone/otti",
        BASE_BRANCH_OPTION,
        `refs/remotes/${DEFAULT_REMOTE}/${DEFAULT_BRANCH}`,
      ]);
    });
  });

  test("uses an explicit base branch for fetch and checker", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createPrGuardSetup(root, [...PR_CREATE_ARGS, BASE_BRANCH_OPTION, DEVELOP_BRANCH]);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);

      await runPrGuard(setup, runner);

      expect(calls[0].args).toEqual([FETCH_SUBCOMMAND, DEFAULT_REMOTE, DEVELOP_BRANCH]);
      expect(calls[1].args.at(-1)).toBe(`refs/remotes/${DEFAULT_REMOTE}/${DEVELOP_BRANCH}`);
    });
  });

  test("refuses pr create when fetching the base branch fails", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createPrGuardSetup(root);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: false, output: "fetch failed" }, calls);

      await expect(runPrGuard(setup, runner)).rejects.toThrow("could not fetch");
      expect(calls.map((call) => call.program)).toEqual([GIT_TOOL]);
    });
  });

  test("refuses pr create when the checker fails", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createPrGuardSetup(root);
      const calls: RunCall[] = [];
      const runner = createFetchOkRunner(
        { ok: false, output: "coding-style violations:\n  src/lib.rs:2: nested item" },
        calls,
      );

      await expect(runPrGuard(setup, runner)).rejects.toThrow("nested item");
      expect(calls.map((call) => call.program)).toEqual([GIT_TOOL, PYTHON_PROGRAM]);
    });
  });

  test("refuses pr create for a head that is not checked out", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createPrGuardSetup(root, [...PR_CREATE_ARGS, HEAD_BRANCH_OPTION, FEATURE_BRANCH]);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);

      await expect(runPrGuard(setup, runner)).rejects.toThrow("checked-out branch");
      expect(calls).toHaveLength(0);
    });
  });

  test("refuses pr create when the checker is missing", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createPrGuardSetup(root);

      await expect(
        runPrGuard(
          { ...setup, checkerPath: join(root, MISSING_CHECKER_FILE_NAME) },
          createRecordingRunner({ ok: true, output: "" }, []),
        ),
      ).rejects.toThrow("policy checker missing");
    });
  });

  test("warns only when the identity cannot merge", () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      warnIfIdentityCannotMerge({ id: "github-otti", uses: ["read", "pr"] } as Identity);
      warnIfIdentityCannotMerge({ id: "gitea-bot", uses: ["read", MERGE_CAPABILITY] } as Identity);
      expect(error.mock.calls).toHaveLength(1);
      expect(error.mock.calls[0][0]).toContain("github-otti cannot merge");
    } finally {
      error.mockRestore();
    }
  });
});

describe("merge guard", () => {
  test("recognizes only pr merge commands", () => {
    expect(isPrMergeCommand(PR_MERGE_ARGS)).toBe(true);
    expect(isPrMergeCommand([...PR_MERGE_ARGS, REPO_OPTION, MERGE_TEST_REPOSITORY])).toBe(true);
    expect(isPrMergeCommand([PR_COMMAND, PR_CREATE_SUBCOMMAND])).toBe(false);
    expect(isPrMergeCommand([PR_COMMAND, "view", TEST_PR_NUMBER])).toBe(false);
  });

  test("passes preflight using only gt api calls and returns pinned SHA", async () => {
    await withTemporaryDirectory(async (root) => {
      const fx = createMergeFixture();
      const args = [...PR_MERGE_ARGS, REPO_OPTION, MERGE_TEST_REPOSITORY, MATCH_HEAD_COMMIT_OPTION, TEST_HEAD_SHA];
      const checkedSha = await runMergeGuard(createMergeGuardSetup(root, args), fx.runner);
      expect(checkedSha).toBe(TEST_HEAD_SHA);
      expect(fx.calls.every((call) => call.program === GT_TOOL && call.args[0] === GT_API_SUBCOMMAND)).toBe(true);
    });
  });

  test("does nothing for non-merge commands", async () => {
    await withTemporaryDirectory(async (root) => {
      const fx = createMergeFixture();
      expect(await runMergeGuard(createMergeGuardSetup(root, [PR_COMMAND, PR_CREATE_SUBCOMMAND]), fx.runner)).toBeNull();
      expect(fx.calls).toEqual([]);
    });
  });

  test("refuses invalid request config, bad head, and blocked API states", async () => {
    await withTemporaryDirectory(async (root) => {
      const fx = createMergeFixture();
      const baseSetup = createMergeGuardSetup(root);
      await expect(runMergeGuard({ ...baseSetup, expectedAuthor: "" }, fx.runner)).rejects.toThrow("expected forge account is required");
      await expect(runMergeGuard({ ...baseSetup, policy: createMergePolicy({ requiredChecks: [] }) }, fx.runner)).rejects.toThrow("task.requiredChecks must be configured");
      await expect(runMergeGuard({ ...baseSetup, args: [...PR_MERGE_ARGS, MATCH_HEAD_COMMIT_OPTION, TEST_OTHER_HEAD_SHA] }, fx.runner)).rejects.toThrow("does not match");
      const pullPath = `${MERGE_ROOT}/pulls/${TEST_PR_NUMBER}`;
      const cases: Array<[string, Record<string, unknown>, string]> = [
        ["user", { login: "other" }, "wrong forge identity"],
        [MERGE_TASK_PATH, { state: "closed" }, "expected an open task issue"],
        [MERGE_TASK_PATH, { pull_request: {} }, "expected an open task issue"],
        [MERGE_TASK_PATH, { comments: 2 }, "incomplete or changed task comment list"],
        [MERGE_TASK_PATH, { labels: [{ name: "needs-human" }] }, "needs-human"],
        [MERGE_TASK_PATH, { labels: undefined }, "labels must be a list"],
        [MERGE_TASK_PATH, { labels: [{}] }, "invalid label entry"],
        [pullPath, { labels: [{ name: "needs-human" }] }, "needs-human"],
        [pullPath, { labels: "bad" }, "labels must be a list"],
        [pullPath, { labels: [{ name: 123 }] }, "invalid label entry"],
        [pullPath, { body: "no marker" }, "exactly one Auto-Task marker, found 0"],
        [pullPath, { body: `    ${AUTO_TASK_MARKER_PREFIX} ${MERGE_TASK_REF}` }, "exactly one Auto-Task marker, found 0"],
        [pullPath, { body: `${AUTO_TASK_MARKER_PREFIX} example/..#1` }, "invalid task reference"],
        [pullPath, { body: `${AUTO_TASK_MARKER_PREFIX} ${MERGE_TASK_REF}\n${AUTO_TASK_MARKER_PREFIX} ${MERGE_TASK_REF}` }, "exactly one Auto-Task marker, found 2"],
        [pullPath, { head: { sha: "not-a-sha" } }, "head SHA"],
        [pullPath, { comments: 2 }, "incomplete or changed comment list"],
        [pullPath, { changed_files: 2 }, "empty or incomplete diff"],
        [`${MERGE_ROOT}/branches/main`, { protected: false }, "unexpected branch protection"],
        [`${MERGE_ROOT}/commits/${TEST_HEAD_SHA}/status`, { statuses: [] }, "CI missing or not green"],
      ];
      for (const [path, patch, expectedError] of cases) {
        const caseFx = createMergeFixture();
        caseFx.api[path] = { ...(caseFx.api[path] as Record<string, unknown>), ...patch };
        await expect(runMergeGuard(baseSetup, caseFx.runner)).rejects.toThrow(expectedError);
      }
      await expect(runMergeGuard(baseSetup, async () => ({ ok: false, output: "not found" }))).rejects.toThrow(MERGE_GUARD_FAILED_PREFIX);
    });
  });

  test("refuses mid-flight changes, skip markers, and per-repo protected paths", async () => {
    await withTemporaryDirectory(async (root) => {
      const baseSetup = createMergeGuardSetup(root);
      const pullPath = `${MERGE_ROOT}/pulls/${TEST_PR_NUMBER}`;
      for (const [callIndex, patch, expectedError] of [
        [2, { head: { sha: TEST_OTHER_HEAD_SHA } }, "head changed before preflight"],
        [3, { body: `${AUTO_TASK_MARKER_PREFIX} example/tasks#10` }, "exactly one line"],
      ] as const) {
        const fx = createMergeFixture();
        let pullCalls = 0;
        await expect(
          runMergeGuard(baseSetup, async (program, cwd, args, env) => {
            if (args[1] === pullPath && ++pullCalls === callIndex) {
              return { ok: true, output: JSON.stringify({ ...(fx.api[pullPath] as Record<string, unknown>), ...patch }) };
            }
            return fx.runner(program, cwd, args, env);
          }),
        ).rejects.toThrow(expectedError);
      }
      const skipFx = createMergeFixture();
      skipFx.diff = `diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+x = 1 #${" noqa"}\n`;
      await expect(runMergeGuard(baseSetup, skipFx.runner)).rejects.toThrow("skip/ignore marker");
      const protectedFx = createMergeFixture();
      protectedFx.api[`${pullPath}/files?limit=50&page=1`] = [{ filename: "config/custom/secret.txt", status: "added", additions: 1, deletions: 0 }];
      await expect(runMergeGuard(baseSetup, protectedFx.runner)).rejects.toThrow("protected path");
    });
  });

  test("paginates comments/files safely and validates diff coverage, bytes, and disabled gates", async () => {
    await withTemporaryDirectory(async (root) => {
      const setup = createMergeGuardSetup(root);
      const mkComment = (id: number, body: string) => ({ id, user: { login: MERGE_BOT }, created_at: 1, updated_at: 1, body });
      const mkDiff = (path: string, line = "+ok") => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n${line}\n`;
      const pullPath = `${MERGE_ROOT}/pulls/${TEST_PR_NUMBER}`;
      const prCommentsPath = `${MERGE_ROOT}/issues/${TEST_PR_NUMBER}/comments`;
      const fx = createMergeFixture();
      (fx.api[MERGE_TASK_PATH] as Record<string, unknown>).comments = 51;
      fx.api[`${MERGE_TASK_PATH}/comments?limit=50&page=1`] = Array.from({ length: 50 }, (_, i) => mkComment(i + 1, "note"));
      fx.api[`${MERGE_TASK_PATH}/comments?limit=50&page=2`] = [mkComment(51, "Auto-Plan\nShip.\n\n## Prior art\n- Reuse.")];
      (fx.api[pullPath] as Record<string, unknown>).comments = 51;
      fx.api[`${prCommentsPath}?limit=50&page=1`] = Array.from({ length: 50 }, (_, i) => mkComment(i + 1, "note"));
      fx.api[`${prCommentsPath}?limit=50&page=2`] = [mkComment(51, `Auto-Review: ${TEST_HEAD_SHA}\nChecked.\nVERDICT: APPROVE`)];
      (fx.api[pullPath] as Record<string, unknown>).changed_files = 51;
      fx.api[`${pullPath}/files?limit=50&page=1`] = Array.from({ length: 50 }, (_, i) => ({ filename: `src/f${i}.py`, status: "added", additions: 1, deletions: 0 }));
      fx.api[`${pullPath}/files?limit=50&page=2`] = [{ filename: "src/f50.py", status: "added", additions: 1, deletions: 0 }];
      fx.diff = Array.from({ length: 51 }, (_, i) => mkDiff(`src/f${i}.py`)).join("");
      expect(await runMergeGuard(setup, fx.runner)).toBe(TEST_HEAD_SHA);

      // Overlapping/duplicate pages and repeating full pages fail closed and terminate.
      for (const [countPath, countKey, basePath, p1, p2] of [
        [pullPath, "changed_files", `${pullPath}/files`, Array.from({ length: 50 }, (_, i) => ({ filename: `src/f${i}.py`, status: "added", additions: 0, deletions: 0 })), [{ filename: "src/f49.py", status: "added", additions: 0, deletions: 0 }]],
        [MERGE_TASK_PATH, "comments", `${MERGE_TASK_PATH}/comments`, Array.from({ length: 50 }, (_, i) => mkComment(i + 1, "Auto-Plan\nShip.\n\n## Prior art\n- Reuse.")), [mkComment(50, "dup")]],
        [pullPath, "comments", prCommentsPath, Array.from({ length: 50 }, (_, i) => mkComment(i + 1, `Auto-Review: ${TEST_HEAD_SHA}\nVERDICT: APPROVE`)), [mkComment(50, "dup")]],
      ] as const) {
        const dupFx = createMergeFixture();
        (dupFx.api[countPath] as Record<string, unknown>)[countKey] = 51;
        dupFx.api[`${basePath}?limit=50&page=1`] = p1;
        dupFx.api[`${basePath}?limit=50&page=2`] = p2;
        await expect(runMergeGuard(setup, dupFx.runner)).rejects.toThrow("duplicate entry");
      }
      const repeatFx = createMergeFixture();
      (repeatFx.api[pullPath] as Record<string, unknown>).changed_files = 51;
      const fiftyFiles = Array.from({ length: 50 }, (_, i) => ({ filename: `src/f${i}.py`, status: "added", additions: 0, deletions: 0 }));
      repeatFx.api[`${pullPath}/files?limit=50&page=1`] = fiftyFiles;
      repeatFx.api[`${pullPath}/files?limit=50&page=2`] = fiftyFiles;
      await expect(runMergeGuard(setup, repeatFx.runner)).rejects.toThrow("duplicate entry");
      const overFx = createMergeFixture();
      overFx.api[`${pullPath}/files?limit=50&page=1`] = Array.from({ length: 51 }, (_, i) => ({ filename: `src/f${i}.py`, status: "added", additions: 0, deletions: 0 }));
      await expect(runMergeGuard(setup, overFx.runner)).rejects.toThrow("oversized page");

      // Empty, truncated, wrong-file, and failed diffs refuse; rename-only and binary pass.
      for (const badDiff of ["", "not a diff", mkDiff("src/other.py")]) {
        const badFx = createMergeFixture();
        badFx.diff = badDiff;
        await expect(runMergeGuard(setup, badFx.runner)).rejects.toThrow("incomplete PR diff");
      }
      const truncFx = createMergeFixture();
      truncFx.api[`${pullPath}/files?limit=50&page=1`] = [{ filename: "src/app.py", status: "added", additions: 2, deletions: 0 }];
      await expect(runMergeGuard(setup, truncFx.runner)).rejects.toThrow("incomplete PR diff");
      const failDiffFx = createMergeFixture();
      await expect(runMergeGuard(setup, async (p, c, a, e) => (a[1] === `${pullPath}.diff` ? { ok: false, output: "diff failed" } : failDiffFx.runner(p, c, a, e)))).rejects.toThrow("diff failed");
      const renameBinFx = createMergeFixture();
      (renameBinFx.api[pullPath] as Record<string, unknown>).changed_files = 2;
      renameBinFx.api[`${pullPath}/files?limit=50&page=1`] = [
        { filename: "src/new.py", previous_filename: "src/old.py", status: "renamed", additions: 0, deletions: 0 },
        { filename: "src/blob.py", status: "changed", additions: 1, deletions: 0 },
      ];
      renameBinFx.diff = "diff --git a/src/old.py b/src/new.py\nrename from src/old.py\nrename to src/new.py\ndiff --git a/src/blob.py b/src/blob.py\nBinary files a/src/blob.py and b/src/blob.py differ\n";
      expect(await runMergeGuard(setup, renameBinFx.runner)).toBe(TEST_HEAD_SHA);

      // Raw UTF-8 replacement decoding, untrimmed output, and CRLF headers via runCommand.
      const binScript = join(root, "emit-diff.sh");
      writeFileSync(binScript, `#!/bin/sh\nprintf 'diff --git a/src/app.py b/src/app.py\\r\\n--- a/src/app.py\\r\\n+++ b/src/app.py\\r\\n@@ -0,0 +1 @@\\r\\n+\\377\\376 x = 1 #${" noqa"}   \\r\\n'\n`, { mode: 0o755 });
      const rawDiff = await runCommand(binScript, root, [], undefined, { trim: false });
      expect(rawDiff.output.endsWith("   \r\n")).toBe(true);
      expect(rawDiff.output).toContain("\uFFFD");
      const crlfFx = createMergeFixture();
      crlfFx.diff = rawDiff.output;
      await expect(runMergeGuard(setup, crlfFx.runner)).rejects.toThrow("skip/ignore marker");

      // Disabled policy gates and slash-encoded baseBranch.
      const branchFx = createMergeFixture();
      branchFx.api[`${MERGE_ROOT}/branches/release%2Fv1`] = branchFx.api[`${MERGE_ROOT}/branches/main`];
      (branchFx.api[pullPath] as Record<string, unknown>).base = { ref: "release/v1" };
      expect(await runMergeGuard({ ...setup, policy: createMergePolicy({ baseBranch: "release/v1" }) }, branchFx.runner)).toBe(TEST_HEAD_SHA);
      const minimalFx = createMergeFixture();
      minimalFx.api[`${MERGE_TASK_PATH}/comments?limit=50&page=1`] = [];
      (minimalFx.api[MERGE_TASK_PATH] as Record<string, unknown>).comments = 0;
      (minimalFx.api[pullPath] as Record<string, unknown>).comments = 0;
      delete minimalFx.api[`${MERGE_ROOT}/branches/main`];
      delete minimalFx.api[`${MERGE_ROOT}/commits/${TEST_HEAD_SHA}/status`];
      expect(await runMergeGuard({ ...setup, policy: createMergePolicy({ requirePlan: false, requireReview: false, requireCi: false, requireBranchProtection: false, requiredChecks: [] }) }, minimalFx.runner)).toBe(TEST_HEAD_SHA);
    });
  });

  test("pins the checked SHA into the executed merge arguments", () => {
    expect(getMergeExecArgs(PR_MERGE_ARGS, TEST_HEAD_SHA)).toEqual([
      ...PR_MERGE_ARGS,
      MATCH_HEAD_COMMIT_OPTION,
      TEST_HEAD_SHA,
    ]);
    const supplied = [...PR_MERGE_ARGS, MATCH_HEAD_COMMIT_OPTION, TEST_HEAD_SHA];
    expect(getMergeExecArgs(supplied, TEST_HEAD_SHA)).toBe(supplied);
    expect(getMergeExecArgs(PR_MERGE_ARGS, null)).toBe(PR_MERGE_ARGS);
  });

  test("inserts the checked SHA before the option terminator", () => {
    const terminated = [...PR_MERGE_ARGS, END_OF_OPTIONS_TOKEN, TEST_PR_NUMBER];

    expect(getMergeExecArgs(terminated, TEST_HEAD_SHA)).toEqual([
      ...PR_MERGE_ARGS,
      MATCH_HEAD_COMMIT_OPTION,
      TEST_HEAD_SHA,
      END_OF_OPTIONS_TOKEN,
      TEST_PR_NUMBER,
    ]);
  });

  test("ignores a match-head option after the terminator", () => {
    const afterTerminator = [...PR_MERGE_ARGS, END_OF_OPTIONS_TOKEN, MATCH_HEAD_COMMIT_OPTION, TEST_OTHER_HEAD_SHA];

    expect(getMergeExecArgs(afterTerminator, TEST_HEAD_SHA)).toEqual([
      ...PR_MERGE_ARGS,
      MATCH_HEAD_COMMIT_OPTION,
      TEST_HEAD_SHA,
      END_OF_OPTIONS_TOKEN,
      MATCH_HEAD_COMMIT_OPTION,
      TEST_OTHER_HEAD_SHA,
    ]);
  });
});

describe("push guard", () => {
  test("runs the guard over the archived HEAD and refuses on failure", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const calls: RunCall[] = [];
      const output = "check-reusable: 1 leaked instance value(s)";
      const runner = createRecordingRunner({ ok: false, output }, calls);

      await expect(
        runPushGuard(pushGuardConfig(["uv", "run", TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner),
      ).rejects.toThrow(output);
      expect(calls).toHaveLength(1);
      expect(calls[0].program).toBe("uv");
      expect(calls[0].cwd).toBe(root);
      expect(calls[0].args.slice(0, 2)).toEqual(["run", TEST_PUSH_GUARD]);
      expect(calls[0].args).toHaveLength(3);
      expect(calls[0].args[2]).not.toBe(checkout);
      expect(existsSync(calls[0].args[2])).toBe(false);
    });
  });

  test("refuses a direct push to a protected branch the remote already has", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["update-ref", `refs/remotes/${DEFAULT_REMOTE}/${DEFAULT_BRANCH}`, "HEAD"]);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);

      await expect(
        runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner),
      ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
      expect(calls).toHaveLength(0);
    });
  });

  test("refuses an unguarded push whose destination is a protected branch", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["checkout", "-b", FEATURE_BRANCH]);
      runGit(checkout, ["update-ref", `refs/remotes/${DEFAULT_REMOTE}/${DEFAULT_BRANCH}`, "HEAD"]);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);

      await expect(
        runPushGuard(
          pushGuardConfig(),
          repoInfo(checkout)!,
          [DEFAULT_REMOTE, `HEAD:${DEFAULT_BRANCH}`],
          runner,
        ),
      ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
      expect(calls).toHaveLength(0);
    });
  });

  test("refuses matching and partial-glob destinations for protected branches", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["update-ref", `refs/remotes/${DEFAULT_REMOTE}/${DEFAULT_BRANCH}`, "HEAD"]);
      const globDestination = `${BRANCH_REF_PREFIX}m*:${BRANCH_REF_PREFIX}m*`;
      const allRefsGlob = `refs/${ALL_BRANCHES_GLOB}`;
      const pushes = [
        [DEFAULT_REMOTE, ":"],
        [DEFAULT_REMOTE, globDestination],
        [DEFAULT_REMOTE, `${allRefsGlob}:${allRefsGlob}`],
      ];
      for (const pushArgs of pushes) {
        const calls: RunCall[] = [];
        await expect(
          runPushGuard(
            pushGuardConfig(),
            repoInfo(checkout)!,
            pushArgs,
            createRecordingRunner({ ok: true, output: "" }, calls),
          ),
        ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
        expect(calls).toHaveLength(0);
      }
    });
  });

  test("allows pushing a protected branch to a new feature branch", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["update-ref", `refs/remotes/${DEFAULT_REMOTE}/${DEFAULT_BRANCH}`, "HEAD"]);
      const calls: RunCall[] = [];

      await runPushGuard(
        pushGuardConfig(),
        repoInfo(checkout)!,
        [DEFAULT_REMOTE, `${DEFAULT_BRANCH}:${FEATURE_BRANCH}`],
        createRecordingRunner({ ok: true, output: "" }, calls),
      );

      expect(calls).toHaveLength(0);
    });
  });

  test("allows the first unguarded push of a protected branch", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const calls: RunCall[] = [];

      await runPushGuard(
        pushGuardConfig(),
        repoInfo(checkout)!,
        [],
        createRecordingRunner({ ok: true, output: "" }, calls),
      );

      expect(calls).toHaveLength(0);
    });
  });

  test("allows non-destructive updates to existing protected branches on a wiki remote", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, WIKI_CHECKOUT_PATH, WIKI_REMOTE_URL);
      for (const protectedBranch of PROTECTED_PUSH_BRANCHES) {
        if (protectedBranch !== DEFAULT_BRANCH) {
          runGit(checkout, ["branch", protectedBranch]);
        }
        runGit(checkout, ["update-ref", `${REMOTE_HEAD_PREFIX}${protectedBranch}`, "HEAD"]);
        const calls: RunCall[] = [];
        await runPushGuard(
          pushGuardConfig(),
          repoInfo(checkout)!,
          [DEFAULT_REMOTE, protectedBranch],
          createRecordingRunner({ ok: true, output: "" }, calls),
        );
        expect(calls).toHaveLength(0);
      }
    });
  });

  test("refuses forced, deleting, globbing, literal, and unverified wiki remote pushes", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, WIKI_CHECKOUT_PATH, WIKI_REMOTE_URL);
      runGit(checkout, ["update-ref", `${REMOTE_HEAD_PREFIX}${DEFAULT_BRANCH}`, "HEAD"]);
      const allBranchesRef = `${BRANCH_REF_PREFIX}${ALL_BRANCHES_GLOB}`;
      const destructivePushes = [
        ["--force", DEFAULT_REMOTE, DEFAULT_BRANCH],
        ["--delete", DEFAULT_REMOTE, DEFAULT_BRANCH],
        ...ALL_BRANCH_PUSH_OPTIONS.map((option) => [option, DEFAULT_REMOTE]),
        [DEFAULT_REMOTE, `${FORCE_REFSPEC_PREFIX}HEAD${REFSPEC_SEPARATOR}${DEFAULT_BRANCH}`],
        [DEFAULT_REMOTE, `${REFSPEC_SEPARATOR}${DEFAULT_BRANCH}`],
        [DEFAULT_REMOTE, REFSPEC_SEPARATOR],
        [DEFAULT_REMOTE, `${allBranchesRef}${REFSPEC_SEPARATOR}${allBranchesRef}`],
        [WIKI_REMOTE_URL, DEFAULT_BRANCH],
      ];
      for (const pushArgs of destructivePushes) {
        const calls: RunCall[] = [];
        await expect(
          runPushGuard(
            pushGuardConfig(),
            repoInfo(checkout)!,
            pushArgs,
            createRecordingRunner({ ok: true, output: "" }, calls),
          ),
        ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
        expect(calls).toHaveLength(0);
      }

      const rejectedOptions = [
        { configOverrides: [`url.${OTTI_REMOTE_URL}.pushInsteadOf=${WIKI_REMOTE_URL}`] },
        { repositoryOptions: ["--namespace=alt"] },
      ];
      for (const options of rejectedOptions) {
        const calls: RunCall[] = [];
        await expect(
          runPushGuard(
            pushGuardConfig(),
            repoInfo(checkout)!,
            [DEFAULT_REMOTE, DEFAULT_BRANCH],
            createRecordingRunner({ ok: true, output: "" }, calls),
            options,
          ),
        ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
        expect(calls).toHaveLength(0);
      }

      const unsafeUrls = [WIKI_EXTRA_SEGMENT_URL, WIKI_QUERY_URL, WIKI_FRAGMENT_URL, UNKNOWN_HOST_WIKI_URL];
      for (const unsafeUrl of unsafeUrls) {
        runGit(checkout, ["remote", "set-url", "--push", DEFAULT_REMOTE, unsafeUrl]);
        const calls: RunCall[] = [];
        await expect(
          runPushGuard(
            pushGuardConfig(),
            repoInfo(checkout)!,
            [DEFAULT_REMOTE, DEFAULT_BRANCH],
            createRecordingRunner({ ok: true, output: "" }, calls),
          ),
        ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
        expect(calls).toHaveLength(0);
      }

      runGit(checkout, ["remote", "set-url", "--push", DEFAULT_REMOTE, WIKI_REMOTE_URL]);
      runGit(checkout, ["remote", "set-url", "--push", "--add", DEFAULT_REMOTE, OTTI_REMOTE_URL]);
      const mixedCalls: RunCall[] = [];
      await expect(
        runPushGuard(
          pushGuardConfig(),
          repoInfo(checkout)!,
          [DEFAULT_REMOTE, DEFAULT_BRANCH],
          createRecordingRunner({ ok: true, output: "" }, mixedCalls),
        ),
      ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
      expect(mixedCalls).toHaveLength(0);

      runGit(checkout, ["config", "--unset-all", `remote.${DEFAULT_REMOTE}.pushurl`]);
      runGit(checkout, ["config", `url.${OTTI_REMOTE_URL}.pushInsteadOf`, WIKI_REMOTE_URL]);
      const rewriteCalls: RunCall[] = [];
      await expect(
        runPushGuard(
          pushGuardConfig(),
          repoInfo(checkout)!,
          [DEFAULT_REMOTE, DEFAULT_BRANCH],
          createRecordingRunner({ ok: true, output: "" }, rewriteCalls),
        ),
      ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
      expect(rewriteCalls).toHaveLength(0);
    });
  });

  test("refuses wiki remote pushes when remote config enables destructive pushes or URL resolution fails", async () => {
    const unsafeSettings = [
      [`remote.${DEFAULT_REMOTE}.mirror`, "true"],
      [`remote.${DEFAULT_REMOTE}.push`, `${FORCE_REFSPEC_PREFIX}HEAD${REFSPEC_SEPARATOR}${DEFAULT_BRANCH}`],
      ["push.default", "matching"],
    ];
    for (const [key, value] of unsafeSettings) {
      await withTemporaryDirectory(async (root, environment) => {
        environment.set(CONFIG_PATH_ENV, registryPath(root));
        const checkout = createCheckout(root, WIKI_CHECKOUT_PATH, WIKI_REMOTE_URL);
        runGit(checkout, ["update-ref", `${REMOTE_HEAD_PREFIX}${DEFAULT_BRANCH}`, "HEAD"]);
        runGit(checkout, ["config", key, value]);
        const calls: RunCall[] = [];
        await expect(
          runPushGuard(
            pushGuardConfig(),
            repoInfo(checkout)!,
            [DEFAULT_REMOTE, DEFAULT_BRANCH],
            createRecordingRunner({ ok: true, output: "" }, calls),
          ),
        ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
        expect(calls).toHaveLength(0);
      });
    }

    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, WIKI_CHECKOUT_PATH, WIKI_REMOTE_URL);
      runGit(checkout, ["update-ref", `${REMOTE_HEAD_PREFIX}${DEFAULT_BRANCH}`, "HEAD"]);
      runGit(checkout, ["config", "--unset-all", `remote.${DEFAULT_REMOTE}.url`]);
      const calls: RunCall[] = [];
      await expect(
        runPushGuard(
          pushGuardConfig(),
          repoInfo(checkout)!,
          [DEFAULT_REMOTE, DEFAULT_BRANCH],
          createRecordingRunner({ ok: true, output: "" }, calls),
        ),
      ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
      expect(calls).toHaveLength(0);
    });
  });

  test("appends matching per-checkout push_guard_args case-insensitively", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);
      const extraArgs = ["--allow", "public_domain", "--allow", "owner"];
      const config = pushGuardConfig([TEST_PUSH_GUARD, "--target"], {
        [OTTI_REMOTE_LABEL.toUpperCase()]: extraArgs,
      });

      await runPushGuard(config, repoInfo(checkout)!, [], runner);
      expect(calls).toHaveLength(1);
      expect(calls[0].args[0]).toBe("--target");
      expect(calls[0].args.slice(2)).toEqual(extraArgs);
    });
  });

  test("vets every guarded push URL independently without sharing push_guard_args", async () => {
    const extraArgs = ["--allow", "public_domain", "--allow", "owner"];
    for (const [firstUrl, secondUrl, expectedExtras] of [
      [BLOG_REMOTE_URL, OTTI_REMOTE_URL, [extraArgs, []]],
      [OTTI_REMOTE_URL, BLOG_REMOTE_URL, [[], extraArgs]],
    ] as const) {
      await withTemporaryDirectory(async (root, environment) => {
        environment.set(CONFIG_PATH_ENV, registryPath(root));
        const checkout = createCheckout(root, BLOG_CHECKOUT_PATH, firstUrl);
        runGit(checkout, ["remote", "set-url", "--push", "--add", DEFAULT_REMOTE, firstUrl]);
        runGit(checkout, ["remote", "set-url", "--push", "--add", DEFAULT_REMOTE, secondUrl]);
        const calls: RunCall[] = [];
        const runner: typeof runCommand = async (program, cwd, args) => {
          calls.push({ program, cwd, args });
          // Fail strict runs (no --allow) to verify the stricter destination still blocks the push.
          return args.includes("--allow") ? { ok: true, output: "" } : { ok: false, output: "strict leak" };
        };
        const config: Config = {
          ...pushGuardConfig([TEST_PUSH_GUARD, "--target"], { [BLOG_REMOTE_LABEL]: [...extraArgs] }),
          checkouts: {
            [OTTI_CHECKOUT_PATH]: OTTI_REMOTE_LABEL,
            [BLOG_CHECKOUT_PATH]: BLOG_REMOTE_LABEL,
          },
        };

        await expect(runPushGuard(config, repoInfo(checkout)!, [], runner)).rejects.toThrow("strict leak");
        expect(calls.map((call) => [...call.args.slice(2)])).toEqual(
          firstUrl === BLOG_REMOTE_URL ? expectedExtras.map((args) => [...args]) : [[...expectedExtras[0]]],
        );

        const passingCalls: RunCall[] = [];
        await runPushGuard(config, repoInfo(checkout)!, [], createRecordingRunner({ ok: true, output: "" }, passingCalls));
        expect(passingCalls.map((call) => [...call.args.slice(2)])).toEqual(
          expectedExtras.map((args) => [...args]),
        );
      });
    }
  });

  test("reports a guard timeout in the refusal", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: false, output: "", timedOut: true }, calls);

      await expect(runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner)).rejects.toThrow(
        "timed out",
      );
      expect(calls).toHaveLength(1);
    });
  });

  test("scans only the committed HEAD tree", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      writeFileSync(join(checkout, TEST_COMMITTED_LEAK_FILENAME), TEST_LEAK_CONTENT);
      runGit(checkout, ["add", TEST_COMMITTED_LEAK_FILENAME]);
      runGit(checkout, [...TEST_COMMIT_IDENTITY, "commit", "-q", "-m", "committed leak"]);
      rmSync(join(checkout, TEST_COMMITTED_LEAK_FILENAME));
      writeFileSync(join(checkout, ".gitignore"), `${TEST_LEAK_DIRECTORY_NAME}/\n`);
      writeFileSync(join(checkout, TEST_UNTRACKED_LEAK_FILENAME), TEST_LEAK_CONTENT);
      mkdirSync(join(checkout, TEST_LEAK_DIRECTORY_NAME));
      writeFileSync(join(checkout, TEST_LEAK_DIRECTORY_NAME, TEST_IGNORED_LEAK_FILENAME), TEST_LEAK_CONTENT);

      let scannedTree = "";
      let found = { committed: false, untracked: false, ignored: false };
      const runner: typeof runCommand = async (_program, _cwd, args) => {
        scannedTree = args[args.length - 1] ?? "";
        found = {
          committed: existsSync(join(scannedTree, TEST_COMMITTED_LEAK_FILENAME)),
          untracked: existsSync(join(scannedTree, TEST_UNTRACKED_LEAK_FILENAME)),
          ignored: existsSync(join(scannedTree, TEST_LEAK_DIRECTORY_NAME, TEST_IGNORED_LEAK_FILENAME)),
        };
        return { ok: !found.committed, output: found.committed ? "committed leak found" : "" };
      };

      await expect(runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner)).rejects.toThrow(
        "committed leak found",
      );
      expect(found).toEqual({ committed: true, untracked: false, ignored: false });
      expect(existsSync(scannedTree)).toBe(false);
    });
  });

  test("does not guard a Gitea push", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, "example/Agents", giteaRemote.raw);
      const calls: RunCall[] = [];
      const config: Config = { ...pushGuardConfig([TEST_PUSH_GUARD]), hosts };
      const runner = createRecordingRunner({ ok: false, output: "must not run" }, calls);

      await runPushGuard(config, repoInfo(checkout)!, [], runner);
      expect(calls).toEqual([]);
    });
  });

  test("runs a real push help without the guard", async () => {
    await withTemporaryDirectory(async (root) => {
      const fixture = await createAgentExecFixture(root);
      const result = runAgentExec(["git", "push", "--help"], fixture.checkout, fixture.env);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain("usage: git push");
      expect(readFileSync(fixture.pushCalls, "utf8")).toBe("push --help\n");
      expect(existsSync(fixture.guardCalls)).toBe(false);
    });
  });

  test("passes through help for non-push git subcommands", async () => {
    await withTemporaryDirectory(async (root) => {
      const env = createAgentExecEnvironment(root);
      for (const args of [
        ["git", "commit", "--help"],
        ["git", "-c", "user.name=Test", "commit", "--help"],
      ]) {
        expect(runAgentExec(args, root, env).status).toBe(0);
      }
    });
  });

  test("does not shortcut help-shaped option values for non-push commands", async () => {
    await withTemporaryDirectory(async (root) => {
      const result = runAgentExec(
        ["git", "commit", "--dry-run", "-m", "--help"],
        root,
        createAgentExecEnvironment(root),
      );

      expect(result.status).not.toBe(0);
    });
  });

  test("refuses guarded pushes whose option values are --help", async () => {
    await withTemporaryDirectory(async (root) => {
      const fixture = await createAgentExecFixture(root);
      const guarded = [
        { args: ["-o", "--help", DEFAULT_REMOTE], refused: "-o" },
        { args: ["-qo", "--help", DEFAULT_REMOTE], refused: "-o" },
        { args: ["--push-opt", "--help", DEFAULT_REMOTE], refused: "--push-option" },
        { args: ["--version"], refused: "--version" },
      ];
      for (const { args, refused } of guarded) {
        const result = runAgentExec(["git", "push", ...args], fixture.checkout, fixture.env);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`push guard refused option ${refused}`);
        expect(existsSync(fixture.pushCalls)).toBe(false);
        expect(existsSync(fixture.guardCalls)).toBe(false);
      }
    });
  });

  test("allows pushes of the current branch's HEAD", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const repo = repoInfo(checkout)!;
      const allowed = [
        [],
        ["-u", DEFAULT_REMOTE, DEFAULT_BRANCH],
        [DEFAULT_REMOTE, "HEAD"],
        [DEFAULT_REMOTE, `refs/heads/${DEFAULT_BRANCH}`],
      ];
      for (const pushArgs of allowed) {
        const calls: RunCall[] = [];
        const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);
        await runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repo, pushArgs, runner);
        expect(calls).toHaveLength(1);
      }
    });
  });

  test("allows pushes of a local tag", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["tag", TEST_TAG_NAME]);
      const repo = repoInfo(checkout)!;
      const allowed = [
        [DEFAULT_REMOTE, TEST_TAG_NAME],
        [DEFAULT_REMOTE, `refs/tags/${TEST_TAG_NAME}`],
        [DEFAULT_REMOTE, `HEAD:refs/tags/${TEST_TAG_NAME}`],
        [DEFAULT_REMOTE, `refs/tags/${TEST_TAG_NAME}:refs/tags/${TEST_TAG_NAME}`],
      ];
      for (const pushArgs of allowed) {
        const calls: RunCall[] = [];
        const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);
        await runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repo, pushArgs, runner);
        expect(calls).toHaveLength(1);
      }
    });
  });

  test("refuses unsupported push forms", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["tag", TEST_TAG_NAME]);
      runGit(checkout, ["tag", "refs/heads/other"]);
      runGit(checkout, ["branch", `refs/tags/${TEST_MISSING_TAG_BRANCH_NAME}`]);
      const repo = repoInfo(checkout)!;
      const unsupported = [
        ["--all"],
        ["--mirror"],
        ["--tags"],
        ["--delete", DEFAULT_REMOTE, DEFAULT_BRANCH],
        [DEFAULT_REMOTE, `${DEFAULT_BRANCH}:${DEFAULT_BRANCH}`],
        [DEFAULT_REMOTE, "other-branch"],
        [DEFAULT_REMOTE, "refs/tags/*"],
        [DEFAULT_REMOTE, `HEAD:refs/heads/${DEFAULT_BRANCH}`],
        [DEFAULT_REMOTE, `:refs/tags/${TEST_TAG_NAME}`],
        ["--force", DEFAULT_REMOTE, `refs/tags/${TEST_TAG_NAME}`],
        [DEFAULT_REMOTE, "missing-tag-name"],
        [DEFAULT_REMOTE, "refs/heads/other"],
        [`--force-with-lease=refs/tags/${TEST_TAG_NAME}:expected`, DEFAULT_REMOTE, `refs/tags/${TEST_TAG_NAME}`],
        ["-f", DEFAULT_REMOTE, `refs/tags/${TEST_TAG_NAME}`],
        [DEFAULT_REMOTE, `${TEST_TAG_NAME}~1`],
        [DEFAULT_REMOTE, `+${TEST_TAG_NAME}`],
        [DEFAULT_REMOTE, `HEAD:refs/tags/${TEST_TAG_NAME}:extra`],
        [DEFAULT_REMOTE, `refs/tags/${TEST_TAG_NAME}~1:refs/tags/${TEST_TAG_NAME}`],
        [DEFAULT_REMOTE, `refs/tags/${TEST_MISSING_TAG_BRANCH_NAME}`],
        [DEFAULT_REMOTE, `refs/tags/${TEST_MISSING_TAG_BRANCH_NAME}:refs/tags/${TEST_TAG_NAME}`],
        ["-uo", "X"],
      ];
      for (const pushArgs of unsupported) {
        const calls: RunCall[] = [];
        const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);
        await expect(runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repo, pushArgs, runner)).rejects.toThrow(
          PUSH_CURRENT_BRANCH_HINT,
        );
        expect(calls).toEqual([]);
      }
      const urlPushes = [
        ["--repo", OTTI_REMOTE_URL],
        [`--repo=${OTTI_REMOTE_URL}`],
        [OTTI_REMOTE_URL],
      ];
      for (const pushArgs of urlPushes) {
        const calls: RunCall[] = [];
        const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);
        await expect(
          runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repo, pushArgs, runner),
        ).rejects.toThrow(`refusing direct push to ${DEFAULT_BRANCH}`);
        expect(calls).toEqual([]);
      }
    });
  });

  test("refuses a detached HEAD", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["checkout", "-q", "--detach"]);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);

      await expect(runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner)).rejects.toThrow(
        PUSH_CURRENT_BRANCH_HINT,
      );
      expect(calls).toEqual([]);
    });
  });

  test("refuses global overrides when a guard is configured", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const repo = repoInfo(checkout)!;
      const plans = [
        planGit(["-c", "push.default=matching", "push"], checkout),
        planGit(["--config-env=push.default=PUSH_DEFAULT", "push"], checkout),
        planGit(["--git-dir", join(checkout, GIT_DIRECTORY_NAME), "push"], checkout),
        planGit(["--work-tree", checkout, "push"], checkout),
        planGit(["--namespace=ns", "push"], checkout),
        planGit(["--bare", "push"], checkout),
      ];
      for (const plan of plans) {
        const calls: RunCall[] = [];
        const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);
        await expect(
          runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repo, plan.pushArgs ?? [], runner, plan),
        ).rejects.toThrow(PUSH_CURRENT_BRANCH_HINT);
        expect(calls).toEqual([]);
      }
    });
  });

  test("keeps shared repo info independent of branch.<branch>.remote", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["remote", "add", "other", "https://github.com/OpenBackbone/pudu.git"]);
      runGit(checkout, ["config", `branch.${DEFAULT_BRANCH}.remote`, "other"]);

      expect(repoInfo(checkout)?.remote).toBe(DEFAULT_REMOTE);
    });
  });

  test("runs guard queries with the push's injected git config", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const injectedEnv = (key: string, value: string): NodeJS.ProcessEnv => ({
        ...process.env,
        [GIT_CONFIG_COUNT_ENV]: "1",
        GIT_CONFIG_KEY_0: key,
        GIT_CONFIG_VALUE_0: value,
      });

      const redirected = createCheckout(root, "redirected", "https://github.com/OpenBackbone/pudu.git");
      const guardedCalls: RunCall[] = [];
      await runPushGuard(
        pushGuardConfig([TEST_PUSH_GUARD]),
        repoInfo(redirected)!,
        [],
        createRecordingRunner({ ok: true, output: "ok" }, guardedCalls),
        { env: injectedEnv(`url.${OTTI_REMOTE_URL}.insteadOf`, "https://github.com/OpenBackbone/pudu.git") },
      );
      expect(guardedCalls).toHaveLength(1);

      const unguarded = createCheckout(root, "unguarded", OTTI_REMOTE_URL);
      const unguardedCalls: RunCall[] = [];
      await runPushGuard(
        pushGuardConfig([TEST_PUSH_GUARD]),
        repoInfo(unguarded)!,
        [],
        createRecordingRunner({ ok: true, output: "ok" }, unguardedCalls),
        { env: injectedEnv("url.https://github.com/OpenBackbone/pudu.git.insteadOf", OTTI_REMOTE_URL) },
      );
      expect(unguardedCalls).toEqual([]);
    });
  });

  test("refuses a push URL that is not a known remote", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const url = "https://gitlab.com/OpenBackbone/otti.git";
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, url);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);

      await expect(runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner)).rejects.toThrow(
        `push URL ${url} is not a known remote`,
      );
      expect(calls).toEqual([]);
    });
  });

  test("guards when only a later push URL is a checkout", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      runGit(checkout, ["config", "--add", `remote.${DEFAULT_REMOTE}.pushurl`, "https://github.com/OpenBackbone/pudu.git"]);
      runGit(checkout, ["config", "--add", `remote.${DEFAULT_REMOTE}.pushurl`, OTTI_REMOTE_URL]);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);

      await runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner);
      expect(calls).toHaveLength(1);
    });
  });

  test("matches checkout labels case-insensitively", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const config: Config = {
        ...pushGuardConfig([TEST_PUSH_GUARD]),
        checkouts: { [OTTI_CHECKOUT_PATH]: OTTI_REMOTE_LABEL.toUpperCase() },
      };
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);

      await runPushGuard(config, repoInfo(checkout)!, [], runner);
      expect(calls).toHaveLength(1);
    });
  });

  test("refuses configuration that pushes more than HEAD", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const restrictions = [
        ["remote.origin.mirror", "true", "mirror"],
        ["remote.origin.push", "refs/heads/*:refs/heads/*", "push refspec"],
        ["push.default", "matching", "push.default"],
        ["push.followTags", "true", "push.followTags"],
      ];
      for (const [index, [key, value, detail]] of restrictions.entries()) {
        const checkout = createCheckout(root, `restricted-${index}`, OTTI_REMOTE_URL);
        runGit(checkout, ["config", key, value]);
        const calls: RunCall[] = [];
        const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);

        await expect(runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner)).rejects.toThrow(
          detail,
        );
        expect(calls).toEqual([]);
      }
    });
  });

  test("resolves the push remote through branch.<branch>.pushRemote", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, giteaRemote.raw);
      runGit(checkout, ["remote", "add", "upstream", OTTI_REMOTE_URL]);
      runGit(checkout, ["config", `branch.${DEFAULT_BRANCH}.pushRemote`, "upstream"]);
      const config: Config = { ...pushGuardConfig([TEST_PUSH_GUARD]), hosts };
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "ok" }, calls);

      await runPushGuard(config, repoInfo(checkout)!, [], runner);
      expect(calls).toHaveLength(1);
    });
  });

  test("leaves pushes alone without a configured guard", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, registryPath(root));
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: false, output: "must not run" }, calls);

      await runPushGuard(pushGuardConfig(), repoInfo(checkout)!, [DEFAULT_REMOTE, "other-branch"], runner);
      expect(calls).toEqual([]);
    });
  });
});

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

  test("honors configured PR policy checker path", async () => {
    await withTemporaryDirectory((root, environment) => {
      environment.set(PR_POLICY_CHECKER_PATH_ENV, "checks/custom_pr_policy.py");

      expect(getPrPolicyCheckerPath(root)).toBe(join(root, "checks", "custom_pr_policy.py"));
    });
  });

  test("validates serialized merge policy from the environment", () => {
    const parsed = parseIdentityPluginOptions({
      task: {
        requiredChecks: ["ci / checks"],
        repositoryProtectedPaths: { demo: ["config/custom/**"] },
      },
    });
    const policy = buildMergePolicy(parsed.task);
    expect(getMergePolicy({ [MERGE_POLICY_ENV]: JSON.stringify(policy) })).toEqual(policy);
    expect(
      getMergePolicy({ [MERGE_POLICY_ENV]: JSON.stringify({ ...policy, requiredChecks: [] }) }).requiredChecks,
    ).toEqual([]);
    expect(
      getMergePolicy({
        [MERGE_POLICY_ENV]: JSON.stringify({ ...policy, repositoryProtectedPaths: { demo: [] } }),
      }).repositoryProtectedPaths,
    ).toEqual({ demo: [] });
    expect(() => getMergePolicy({})).toThrow("merge guard policy missing");
    expect(() => getMergePolicy({ [MERGE_POLICY_ENV]: "{" })).toThrow("cannot parse");
    expect(() => parseMergePolicy({ ...policy, maxChangedLines: -1 })).toThrow("invalid merge policy fields");
    expect(() => parseMergePolicy(Object.create(policy))).toThrow("must be a JSON object");
    expect(() => parseMergePolicy({ ...policy, repositoryProtectedPaths: new Date() })).toThrow("must be a mapping");
    for (const key of ["__proto__", "constructor", "prototype", ""]) {
      const repoPaths = JSON.parse(`{${JSON.stringify(key)}:["a"]}`);
      expect(() =>
        getMergePolicy({ [MERGE_POLICY_ENV]: JSON.stringify({ ...policy, repositoryProtectedPaths: repoPaths }) }),
      ).toThrow("invalid key");
    }
    for (const field of ["requiredChecks", "protectedPaths", "generatedPaths", "needsHumanLabels"] as const) {
      expect(() =>
        getMergePolicy({ [MERGE_POLICY_ENV]: JSON.stringify({ ...policy, [field]: [""] }) }),
      ).toThrow("invalid merge policy fields");
    }
    expect(() =>
      getMergePolicy({
        [MERGE_POLICY_ENV]: JSON.stringify({ ...policy, repositoryProtectedPaths: { demo: [""] } }),
      }),
    ).toThrow("non-empty string list");
  });
});

describe("identity workspace root", () => {
  test("finds the registry root above a linked-worktree session directory", async () => {
    await withTemporaryDirectory(async (root) => {
      const registry = join(root, DEFAULT_IDENTITY_REGISTRY_PATH);
      mkdirSync(dirname(registry), { recursive: true });
      writeFileSync(registry, "");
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
      const registry = join(root, DEFAULT_IDENTITY_REGISTRY_PATH);
      mkdirSync(dirname(registry), { recursive: true });
      writeFileSync(registry, "");
      expect(getIdentityWorkspaceRoot(root, registry)).toBe(root);
    });
  });

  test("skips a linked worktree holding a tracked registry copy", async () => {
    await withTemporaryDirectory(async (root) => {
      const registry = join(root, DEFAULT_IDENTITY_REGISTRY_PATH);
      mkdirSync(dirname(registry), { recursive: true });
      writeFileSync(registry, "");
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
        options.task,
        join(root, REGISTRY_FILE_NAME),
        join(root, "bin"),
        root,
        root,
      );
      expect(values[WORKSPACE_LAYOUT_PATH_ENV]).toBe(join(root, WORKSPACE_LAYOUT_PATH));
      expect(values[INGRESS_ROUTES_PATH_ENV]).toBe(join(root, INGRESS_ROUTES_PATH));
      expect(values[PR_POLICY_CHECKER_PATH_ENV]).toBe(join(root, PR_POLICY_CHECKER_PATH));
    });
  });
});

describe("configured workspace environment", () => {
  test("resolves relative paths and push guard cwd from the workspace environment", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      const customRegistry = join(root, "nested", "registry", REGISTRY_FILE_NAME);
      environment.set(CONFIG_PATH_ENV, customRegistry);
      environment.set(WORKSPACE_ENV, root);

      expect(expandHome("keys/app.pem")).toBe(join(root, "keys", "app.pem"));

      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const calls: RunCall[] = [];
      const runner = createRecordingRunner({ ok: true, output: "" }, calls);
      await runPushGuard(pushGuardConfig([TEST_PUSH_GUARD]), repoInfo(checkout)!, [], runner);
      expect(calls[0].cwd).toBe(root);
    });
  });
});

describe("registration", () => {
  test("refuses a checkout inside the workspace that is not registered", async () => {
    await withTemporaryDirectory(async (root) => {
      const checkout = createCheckout(root, UNREGISTERED_CHECKOUT_PATH, OTTI_REMOTE_URL);

      await expect(
        refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(checkout)!),
      ).rejects.toThrow(UNREGISTERED_CHECKOUT_DETAIL);
    });
  });

  test("allows a registered checkout and a linked worktree of it", async () => {
    await withTemporaryDirectory(async (root) => {
      const checkout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      await refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(checkout)!);

      const worktreePath = join(root, WORKTREES_DIRECTORY_NAME, FEATURE_BRANCH);
      runGit(checkout, [...GIT_WORKTREE_ADD_ARGUMENTS, TEST_NEW_BRANCH_OPTION, FEATURE_BRANCH, worktreePath]);
      await refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(worktreePath)!);
    });
  });

  test("allows a linked worktree of a registered checkout with a separate git dir", async () => {
    await withTemporaryDirectory(async (root) => {
      const checkout = join(root, OTTI_CHECKOUT_PATH);
      const gitDir = join(root, SEPARATE_GIT_DIR_PATH);
      mkdirSync(checkout, { recursive: true });
      mkdirSync(dirname(gitDir), { recursive: true });
      runGit(checkout, [...GIT_INIT_ARGUMENTS, TEST_NEW_BRANCH_OPTION, DEFAULT_BRANCH, GIT_SEPARATE_DIR_OPTION, gitDir]);
      runGit(checkout, [...GIT_SET_CORE_WORKTREE_ARGUMENTS, relative(gitDir, checkout)]);
      runGit(checkout, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, OTTI_REMOTE_URL]);
      commitChange(checkout, "initial");

      await refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(checkout)!);

      const worktreePath = join(root, WORKTREES_DIRECTORY_NAME, FEATURE_BRANCH);
      runGit(checkout, [...GIT_WORKTREE_ADD_ARGUMENTS, TEST_NEW_BRANCH_OPTION, FEATURE_BRANCH, worktreePath]);
      await refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(worktreePath)!);
    });
  });

  test("refuses an unregistered repo and linked worktree spoofing core.worktree", async () => {
    await withTemporaryDirectory(async (root) => {
      const registeredCheckout = createCheckout(root, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const unregisteredCheckout = createCheckout(root, UNREGISTERED_CHECKOUT_PATH, OTTI_REMOTE_URL);
      const worktreePath = join(root, WORKTREES_DIRECTORY_NAME, FEATURE_BRANCH);
      runGit(unregisteredCheckout, [...GIT_WORKTREE_ADD_ARGUMENTS, TEST_NEW_BRANCH_OPTION, FEATURE_BRANCH, worktreePath]);
      runGit(unregisteredCheckout, [...GIT_SET_CORE_WORKTREE_ARGUMENTS, registeredCheckout]);

      await expect(
        refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(unregisteredCheckout)!),
      ).rejects.toThrow(UNREGISTERED_CHECKOUT_DETAIL);
      await expect(
        refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(worktreePath)!),
      ).rejects.toThrow(UNREGISTERED_CHECKOUT_DETAIL);
    });
  });

  test("allows an unregistered checkout outside the workspace", async () => {
    await withTemporaryDirectory(async (root) => {
      await withTemporaryDirectory(async (otherRoot) => {
        const checkout = createCheckout(otherRoot, OTTI_CHECKOUT_PATH, OTTI_REMOTE_URL);

        await refuseUnregisteredCheckout(root, pushGuardConfig(), repoInfo(checkout)!);
      });
    });
  });
});

describe("selection", () => {
  test("uses and reads a selection in a temporary checkout", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      runGit(root, GIT_INIT_ARGUMENTS);
      runGit(root, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, giteaRemote.raw]);
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);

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

  test("does not auto-select over an unreadable selection file", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      runGit(root, GIT_INIT_ARGUMENTS);
      runGit(root, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, giteaRemote.raw]);
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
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
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
      environment.set(GITEA_CLI_CONFIG_DIR_ENV, join(TEST_DATA_DIRECTORY, GITEA_CLI_MISSING_FIXTURE));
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
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
      environment.set(GITEA_CLI_CONFIG_DIR_ENV, join(TEST_DATA_DIRECTORY, GITEA_CLI_VALID_FIXTURE));
      expect(await runCheck(root)).toEqual([]);
    });
  });

  test("reports checkout skill directories missing from opencode.json and pudu.toml", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
      environment.set(GITEA_CLI_CONFIG_DIR_ENV, join(TEST_DATA_DIRECTORY, GITEA_CLI_VALID_FIXTURE));
      createWorkspaceLayoutFile(root, [SKILL_TEST_CHECKOUT_PATH]);
      const checkout = createCheckout(root, SKILL_TEST_CHECKOUT_PATH, SKILL_TEST_REMOTE_URL);
      const skillDirectory = join(checkout, SKILL_DIRECTORY_CANDIDATES[1]);
      mkdirSync(join(skillDirectory, SKILL_TEST_ID), { recursive: true });
      writeFileSync(join(skillDirectory, SKILL_TEST_ID, SKILL_ENTRY_FILENAME), TEST_SKILL_CONTENT);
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
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
      environment.set(GITEA_CLI_CONFIG_DIR_ENV, join(TEST_DATA_DIRECTORY, GITEA_CLI_VALID_FIXTURE));
      createWorkspaceLayoutFile(root, [SKILL_TEST_CHECKOUT_PATH]);
      const checkout = createCheckout(root, SKILL_TEST_CHECKOUT_PATH, SKILL_TEST_REMOTE_URL);
      const skillDirectory = join(checkout, SKILL_DIRECTORY_CANDIDATES[2]);
      mkdirSync(join(skillDirectory, SKILL_TEST_ID), { recursive: true });
      writeFileSync(join(skillDirectory, SKILL_TEST_ID, SKILL_ENTRY_FILENAME), TEST_SKILL_CONTENT);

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
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
      environment.set(GITEA_CLI_CONFIG_DIR_ENV, join(TEST_DATA_DIRECTORY, GITEA_CLI_VALID_FIXTURE));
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

describe("sync", () => {
  test("fast-forwards clean default-branch checkouts and skips unsafe ones", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      environment.set(CONFIG_PATH_ENV, TEST_REGISTRY_PATH);
      const origin = join(root, "origin.git");
      const seed = join(root, "seed");
      runGit(root, ["init", "-q", "--bare", "-b", DEFAULT_BRANCH, origin]);
      runGit(root, ["clone", "-q", origin, seed]);
      commitChange(seed, "first");
      runGit(seed, ["push", "-q", DEFAULT_REMOTE, DEFAULT_BRANCH]);

      const names = ["behind", "current", "dirty", "feature", "linked", "locked"];
      for (const name of names.filter((candidate) => candidate !== "linked")) runGit(root, ["clone", "-q", origin, name]);
      runGit(join(root, "current"), ["worktree", "add", "-q", join(root, "linked"), "-b", "linked"]);
      writeFileSync(join(root, "dirty", TRACKED_FILE_NAME), "edited");
      runGit(join(root, "feature"), ["switch", "-q", "-c", "feature"]);

      commitChange(seed, "second");
      runGit(seed, ["push", "-q", DEFAULT_REMOTE, DEFAULT_BRANCH]);
      runGit(join(root, "current"), ["pull", "-q", "--ff-only"]);
      // An overlapping run holds the index lock.
      writeFileSync(join(root, "locked", GIT_DIRECTORY_NAME, INDEX_LOCK_FILE_NAME), "");

      const layoutPath = join(root, WORKSPACE_LAYOUT_PATH);
      mkdirSync(dirname(layoutPath), { recursive: true });
      const repos = [...names, "missing"].map((name) => ({ name, path: name, description: "test" }));
      writeFileSync(layoutPath, Bun.YAML.stringify({ git_base: "ssh://git@192.0.2.10:222/", repos }));

      const results = await runSync(root, runSyncGit);
      expect(results.map(({ target, outcome }) => [target, outcome])).toEqual([
        ["behind", "updated"],
        ["current", "current"],
        ["dirty", "skipped"],
        ["feature", "skipped"],
        ["linked", "skipped"],
        ["locked", "skipped"],
        ["missing", "skipped"],
      ]);
      expect(results.find((result) => result.target === "feature")?.detail).toBe(`on feature, not ${DEFAULT_BRANCH}`);
      expect(results.find((result) => result.target === "linked")?.detail).toBe(LINKED_WORKTREE_DETAIL);
      expect(results.find((result) => result.target === "locked")?.detail).toBe(SYNC_LOCKED_DETAIL);
      expect(hasSyncFailures(results)).toBe(false);
    });
  });
});
