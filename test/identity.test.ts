import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import {
  ACTIVE_TOOL_ENV,
  BIN_DIR_ENV,
  BIN_DIR_LIST_ENV,
  CONFIG_ENV,
  DEFAULT_REMOTE,
  GIT_DIRECTORY_NAME,
  GIT_TOOL,
  GT_TOOL,
  USE_COMMAND,
  UNREADABLE_SELECTION_DETAIL,
} from "../src/constants";
import { loadConfig } from "../src/identity/config";
import { findTool } from "../src/identity/git";
import { giteaGitEnv } from "../src/identity/providers/gitea";
import { githubGitEnv, mintToken, signJwt } from "../src/identity/providers/github-app";
import { matchesRepo, parseRemote } from "../src/identity/remote";
import { describe as describeResolved, resolve, useIdentity } from "../src/identity/resolve";
import { readSelection, selectionPath } from "../src/identity/selection";
import type { Config, Identity } from "../src/identity/types";
import { parseIdentityConfig } from "../src/options";
import {
  FAKE_TOOL_SCRIPT,
  GIT_INIT_ARGUMENTS,
  GIT_REMOTE_ADD_ARGUMENTS,
  GITEA_AGENT_IDENTITY_ID,
  GITEA_REMOTE_URL,
  INVALID_SELECTION_CONTENT,
  OTTI_REMOTE_URL,
  PATH_ENV,
  TEMPORARY_DIRECTORY_PREFIX,
  TEST_COMMIT_IDENTITY,
  TEST_CREDENTIAL_KEY,
  TEST_GITEA_AUTHOR,
  TEST_IDENTITY_CONFIG,
  TRACKED_FILE_NAME,
} from "./constants";

const AGENT_EXEC_PATH = join(import.meta.dir, "..", "src", "identity", "agent-exec.ts");
const CLI_PATH = join(import.meta.dir, "..", "src", "identity", "cli.ts");
const PLUGIN_ROOT = join(import.meta.dir, "..");
const PLUGIN_GIT_WRAPPER = join(PLUGIN_ROOT, "bin", "git");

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
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** Runs a test body in a fresh temporary directory, then restores the environment and removes it. */
async function withTemporaryDirectory(
  body: (root: string, environment: ToolEnvironment) => void | Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), TEMPORARY_DIRECTORY_PREFIX));
  const environment = new ToolEnvironment();
  environment.set(CONFIG_ENV, undefined);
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

function createConfig(): Config {
  return parseIdentityConfig(TEST_IDENTITY_CONFIG);
}

function configJson(): string {
  return JSON.stringify(TEST_IDENTITY_CONFIG);
}

/** Runs the real git binary in a directory, bypassing any identity wrappers on PATH. */
function runGit(cwd: string, args: string[]): void {
  execFileSync(findTool(GIT_TOOL), args, { cwd });
}

/** Runs the agent-exec entry point as a subprocess, returning its exit status and output. */
function runAgentExec(
  args: string[],
  cwd: string,
  env: Record<string, string | undefined>,
): { status: number | null; stdout: string; stderr: string } {
  const childEnv: Record<string, string | undefined> = { ...process.env, ...env, GIT_PAGER: "cat", PAGER: "cat" };
  delete childEnv[ACTIVE_TOOL_ENV];
  const result = Bun.spawnSync([process.execPath, AGENT_EXEC_PATH, ...args], {
    cwd,
    env: childEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

/** Commits one change to the tracked file in a checkout. */
function commitChange(cwd: string, content: string): void {
  writeFileSync(join(cwd, TRACKED_FILE_NAME), content);
  runGit(cwd, ["add", TRACKED_FILE_NAME]);
  runGit(cwd, [...TEST_COMMIT_IDENTITY, "commit", "-q", "-m", content]);
}

/** Creates a temporary git checkout whose push remote is `url`. */
function createCheckout(parent: string, name: string, url: string): string {
  const path = join(parent, name);
  mkdirSync(path, { recursive: true });
  runGit(path, GIT_INIT_ARGUMENTS);
  runGit(path, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, url]);
  commitChange(path, "initial");
  return path;
}

/** Puts the fake `gt` and test config in the shell environment. */
function configureGiteaEnvironment(root: string, environment: ToolEnvironment): void {
  const gtDirectory = createToolDirectory(root, "fake-tools", FAKE_TOOL_SCRIPT, GT_TOOL);
  environment.set(PATH_ENV, [gtDirectory, process.env.PATH ?? ""].join(delimiter));
  environment.set(BIN_DIR_ENV, undefined);
  environment.set(BIN_DIR_LIST_ENV, undefined);
  environment.set(CONFIG_ENV, configJson());
}

/** Initializes a gitea checkout and points the shell environment at the test config. */
function initGiteaCheckout(root: string, environment: ToolEnvironment): void {
  configureGiteaEnvironment(root, environment);
  runGit(root, GIT_INIT_ARGUMENTS);
  runGit(root, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, GITEA_REMOTE_URL]);
}

/** Commits via agent-exec from outside the checkout and returns the commit author. */
function commitViaAgentExec(root: string, environment: ToolEnvironment, checkout: string, globalArgs: string[]): string {
  configureGiteaEnvironment(root, environment);
  mkdirSync(checkout, { recursive: true });
  runGit(checkout, GIT_INIT_ARGUMENTS);
  runGit(checkout, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, GITEA_REMOTE_URL]);
  writeFileSync(join(checkout, "tracked.txt"), "content\n");
  runGit(checkout, ["add", "tracked.txt"]);
  const result = runAgentExec(["git", ...globalArgs, "commit", "-q", "-m", "init"], root, {
    [CONFIG_ENV]: configJson(),
  });
  expect(result.status).toBe(0);
  return execFileSync(findTool(GIT_TOOL), ["-C", checkout, "log", "-1", "--format=%an <%ae>"]).toString().trim();
}

describe("remote", () => {
  test("normalizes gitea and github forms", () => {
    const hosts = createConfig().hosts;
    for (const raw of [
      GITEA_REMOTE_URL,
      "ssh://git@192.0.2.10:222/example/Agents.git",
      "https://gitea.example.test/example/Agents.git",
      "git@gitea.example.test:example/Agents",
    ]) {
      const remote = parseRemote(raw, hosts);
      expect(remote).toMatchObject({
        host: "gitea",
        owner: "example",
        repo: "Agents",
        canonical: "ssh://git@192.0.2.10:222/example/Agents.git",
      });
    }
    for (const raw of [OTTI_REMOTE_URL, "git@github.com:OpenBackbone/otti.git", "ssh://git@github.com/OpenBackbone/otti.git"]) {
      const remote = parseRemote(raw, hosts);
      expect(remote).toMatchObject({
        host: "github",
        owner: "OpenBackbone",
        repo: "otti",
        canonical: "https://github.com/OpenBackbone/otti.git",
      });
    }
  });

  test("rejects unknown remotes", () => {
    const hosts = createConfig().hosts;
    expect(parseRemote("https://example.invalid/example/Agents.git", hosts)).toBeNull();
    expect(parseRemote("not a url", hosts)).toBeNull();
  });

  test("matches repo patterns case-insensitively", () => {
    const remote = parseRemote(GITEA_REMOTE_URL, createConfig().hosts)!;
    expect(matchesRepo({ repos: ["example/*"] }, remote)).toBe(true);
    expect(matchesRepo({ repos: ["EXAMPLE/agents"] }, remote)).toBe(true);
    expect(matchesRepo({ repos: ["other/*"] }, remote)).toBe(false);
    expect(matchesRepo({ repos: [] }, remote)).toBe(false);
  });
});

describe("config", () => {
  test("loads the validated config from the environment", async () => {
    await withTemporaryDirectory((_root, environment) => {
      environment.set(CONFIG_ENV, configJson());
      const config = loadConfig();
      expect(config.hosts.gitea?.canonical).toBe("ssh://git@192.0.2.10:222/");
      expect(config.identities.map((identity) => identity.id)).toContain(GITEA_AGENT_IDENTITY_ID);
    });
  });

  test("fails clearly when config is missing or malformed", async () => {
    await withTemporaryDirectory((_root, environment) => {
      expect(() => loadConfig()).toThrow("identity config is not set");
      environment.set(CONFIG_ENV, "{");
      expect(() => loadConfig()).toThrow("cannot parse identity config");
      environment.set(CONFIG_ENV, JSON.stringify({ hosts: {}, identities: [] }));
      expect(() => loadConfig()).toThrow("identity.identities");
    });
  });
});

describe("providers", () => {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  test("signs a GitHub App JWT", async () => {
    const now = 1_700_000_000;
    const jwt = await signJwt(12345, pair.privateKey, now);
    const [header, payload, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims).toMatchObject({ iss: 12345, iat: now - 60, exp: now + 540 });
    const verify = createVerify("RSA-SHA256");
    verify.update(`${header}.${payload}`);
    expect(verify.verify(pair.publicKey, signature, "base64url")).toBe(true);
  });

  test("signs a GitHub App JWT from a PKCS#1 private key", async () => {
    const pkcs1Pair = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
    });
    const jwt = await signJwt(12345, pkcs1Pair.privateKey, 1_700_000_000);
    const [header, payload, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const verify = createVerify("RSA-SHA256");
    verify.update(`${header}.${payload}`);
    expect(verify.verify(pkcs1Pair.publicKey, signature, "base64url")).toBe(true);
  });

  test("exchanges a JWT for an installation token using the configured credentials path", async () => {
    await withTemporaryDirectory(async (root) => {
      writeFileSync(join(root, TEST_CREDENTIAL_KEY), pair.privateKey, { mode: 0o600 });
      const identity = createConfig().identities.find((entry) => entry.id === "github-test")!;
      const calls: { url: string; init: RequestInit | undefined }[] = [];
      const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ token: "ghs_test", expires_at: "2030-01-01T00:00:00Z" }), { status: 201 });
      }) as typeof fetch;

      const token = await mintToken(identity, root, fakeFetch);
      expect(token.token).toBe("ghs_test");
      expect(calls[0].url).toBe("https://api.github.com/app/installations/67890/access_tokens");
      expect((calls[0].init?.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);
    });
  });

  test("fails closed without a configured app or credentials path", async () => {
    await withTemporaryDirectory(async (root) => {
      const identity = createConfig().identities.find((entry) => entry.id === "github-test")!;
      await expect(mintToken({ ...identity, app: { id: 0, installation: 0, key: "x.pem" } }, root)).rejects.toThrow(
        "not configured",
      );
      await expect(mintToken(identity, undefined)).rejects.toThrow("credentialsPath");
      await expect(mintToken(identity, root)).rejects.toThrow("private key not found");
    });
  });

  test("builds git environment entries", async () => {
    const config = createConfig();
    const gitea = config.identities.find((identity) => identity.id === GITEA_AGENT_IDENTITY_ID)!;
    await withTemporaryDirectory((root, environment) => {
      const gtDirectory = createToolDirectory(root, "real-gt", FAKE_TOOL_SCRIPT, GT_TOOL);
      environment.set(PATH_ENV, gtDirectory);
      environment.set(BIN_DIR_ENV, undefined);
      environment.set(BIN_DIR_LIST_ENV, undefined);

      const giteaEnv = giteaGitEnv(config, gitea);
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

    const github = config.identities.find((identity) => identity.id === "github-test")!;
    const githubEnv = githubGitEnv(github, parseRemote(OTTI_REMOTE_URL, config.hosts)!);
    expect(githubEnv.env.GIT_AUTHOR_EMAIL).toContain("test[bot]");
    expect(
      githubEnv.config.some(
        ([key, value]) => key === "credential.https://github.com.helper" && value.includes("agent-identity credential"),
      ),
    ).toBe(true);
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

describe("selection", () => {
  test("uses and reads a selection in a temporary checkout", async () => {
    await withTemporaryDirectory((root, environment) => {
      initGiteaCheckout(root, environment);

      const before = resolve(loadConfig(), root);
      expect(before.agent.map((identity) => identity.id)).toContain(GITEA_AGENT_IDENTITY_ID);
      expect(before.selected?.id).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(before.problem).toBeUndefined();

      const used = useIdentity(GITEA_AGENT_IDENTITY_ID, root);
      expect(used.identity.id).toBe(GITEA_AGENT_IDENTITY_ID);
      const selection = readSelection(used.resolved.repo!.gitDir);
      expect(selection?.identity).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(selectionPath(used.resolved.repo!.gitDir)).toContain("agent-identity.json");

      const after = resolve(loadConfig(), root);
      expect(after.selected?.id).toBe(GITEA_AGENT_IDENTITY_ID);

      expect(() => useIdentity("owner-gitea", root)).toThrow("owner identity");
      expect(() => useIdentity("github-test", root)).toThrow();
    });
  });

  test("status describes the checkout without privilege lists", async () => {
    await withTemporaryDirectory((root, environment) => {
      initGiteaCheckout(root, environment);
      const text = describeResolved(resolve(loadConfig(), root));
      expect(text).toContain("agent identities:");
      expect(text).toContain(GITEA_AGENT_IDENTITY_ID);
      expect(text).not.toContain("uses:");
    });
  });

  test("injects the -C checkout identity when run from outside it", async () => {
    await withTemporaryDirectory((root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["-C", checkout])).toBe(TEST_GITEA_AUTHOR);
    });
  });

  test("injects identity when global options with separate values precede -C", async () => {
    await withTemporaryDirectory((root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["--work-tree", checkout, "-C", checkout])).toBe(
        TEST_GITEA_AUTHOR,
      );
    });
  });

  test("injects identity from --git-dir even when a later -C points elsewhere", async () => {
    await withTemporaryDirectory((root, environment) => {
      const checkout = join(root, "checkout");
      expect(
        commitViaAgentExec(root, environment, checkout, [
          "--git-dir",
          join(checkout, GIT_DIRECTORY_NAME),
          "--work-tree",
          checkout,
          "-C",
          root,
        ]),
      ).toBe(TEST_GITEA_AUTHOR);
    });
  });

  test("resolves a relative --git-dir against the directory after -C", async () => {
    await withTemporaryDirectory((root, environment) => {
      const checkout = join(root, "checkout");
      expect(commitViaAgentExec(root, environment, checkout, ["--git-dir", GIT_DIRECTORY_NAME, "-C", checkout])).toBe(
        TEST_GITEA_AUTHOR,
      );
    });
  });

  test("does not auto-select over an unreadable selection file", async () => {
    await withTemporaryDirectory((root, environment) => {
      initGiteaCheckout(root, environment);
      writeFileSync(selectionPath(resolve(loadConfig(), root).repo!.gitDir), INVALID_SELECTION_CONTENT);
      const resolved = resolve(loadConfig(), root);
      expect(resolved.selected).toBeNull();
      expect(resolved.problem).toContain(UNREADABLE_SELECTION_DETAIL);
      expect(resolved.problem).toContain(USE_COMMAND);
    });
  });

  test("passes git through unchanged when no config is present", async () => {
    await withTemporaryDirectory((root) => {
      runGit(root, GIT_INIT_ARGUMENTS);
      const result = runAgentExec(["git", "rev-parse", "--is-inside-work-tree"], root, {
        [CONFIG_ENV]: undefined,
        [BIN_DIR_ENV]: undefined,
        [BIN_DIR_LIST_ENV]: undefined,
      });
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe("true");
    });
  });

  test("ships executable wrapper scripts in the package", () => {
    const result = Bun.spawnSync([PLUGIN_GIT_WRAPPER, "--version"], {
      env: { ...process.env, [CONFIG_ENV]: undefined, [BIN_DIR_ENV]: undefined, [BIN_DIR_LIST_ENV]: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("git version");
  });

  test("CLI status reports the resolved identity", async () => {
    await withTemporaryDirectory((root, environment) => {
      initGiteaCheckout(root, environment);
      const result = Bun.spawnSync([process.execPath, CLI_PATH, "status", "--json"], {
        cwd: root,
        env: { ...process.env, [CONFIG_ENV]: configJson() },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(result.exitCode).toBe(0);
      const resolved = JSON.parse(result.stdout.toString()) as { selected: Identity; agent: Identity[] };
      expect(resolved.selected.id).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(resolved.agent.map((identity) => identity.id)).toContain(GITEA_AGENT_IDENTITY_ID);
    });
  });
});
