import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  FAILURE_MESSAGE_MAX_LENGTH,
  GH_HOST_ENV,
  GH_TOKEN_ENV,
  GITEA_CLI_USER_ENV,
  GIT_CONFIG_COUNT_ENV,
  GIT_CONFIG_KEY_PREFIX,
  GIT_CONFIG_VALUE_PREFIX,
  GITHUB_EXTRA_HEADER_KEY,
  GITHUB_EXTRA_HEADER_PREFIX,
  GITHUB_TOKEN_USERNAME,
  NO_APPLICABLE_IDENTITY_DETAIL,
  NO_IDENTITY_SELECTED_DETAIL,
  REDACTED_REMOTE_PLACEHOLDER,
  SELECTION_FILE_NAME,
  UNREADABLE_SELECTION_DETAIL,
} from "../src/constants";
import { findTool, repoInfo } from "../src/identity/git";
import { giteaGitEnv, giteaToolEnv } from "../src/identity/providers/gitea";
import {
  createInstallationTokenSource,
  githubGitEnv,
  mintToken,
  signJwt,
  type InstallationToken,
} from "../src/identity/providers/github-app";
import { matchesRepo, parseRemote } from "../src/identity/remote";
import { resolve, useIdentity } from "../src/identity/resolve";
import { applyIdentityToShell } from "../src/identity/runtime";
import { readSelection, selectionPath } from "../src/identity/selection";
import { createIdentityListTool, createIdentitySwitchTool } from "../src/identity/tools";
import { LayerError } from "../src/identity/types";
import { parseIdentityConfig } from "../src/options";
import {
  createFakeToolDirectory,
  createTestCheckout,
  prependPath,
  runRealGit,
  runShellCommand,
  ToolEnvironment,
} from "./helpers";
import {
  GITEA_AGENT_IDENTITY_ID,
  GITEA_REMOTE_URL,
  INVALID_SELECTION_CONTENT,
  OTTI_REMOTE_URL,
  TEMPORARY_DIRECTORY_PREFIX,
  TEST_CHECKOUT_DIRECTORY,
  TEST_CREDENTIAL_KEY,
  TEST_FILE_CONTENT,
  TEST_MALFORMED_CHECKOUT_DIRECTORY,
  TEST_GIT_CONFIG_KEY,
  TEST_GIT_CONFIG_VALUE,
  TEST_GITEA_AUTHOR,
  TEST_GITEA_IDENTITY_DESCRIPTION,
  TEST_GITHUB_IDENTITY_ID,
  TEST_GITHUB_TOKEN,
  TEST_INJECTION_FAILURE_DETAIL,
  TEST_INJECTION_FAILURE_MESSAGE,
  TEST_MINIMAL_PATH,
  TEST_IDENTITY_CONFIG,
  TEST_SELECTION_FAILURE_PREFIX,
  TEST_SHELL_COMMAND,
  TEST_UNEXPECTED_FAILURE_MESSAGE,
  TRACKED_FILE_NAME,
} from "./constants";

/** Parses the synthetic test config through the plugin options validator. */
function createConfig() {
  return parseIdentityConfig(TEST_IDENTITY_CONFIG);
}

/** Runs a test body in a fresh temporary directory with restorable environment. */
async function withTemporaryDirectory(
  body: (root: string, environment: ToolEnvironment) => void | Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), TEMPORARY_DIRECTORY_PREFIX));
  const environment = new ToolEnvironment();
  try {
    await body(root, environment);
  } finally {
    environment.restore();
    rmSync(root, { recursive: true, force: true });
  }
}

/** Puts a fake gt binary on PATH for hook tests. */
function prependGiteaTools(root: string, environment: ToolEnvironment): void {
  prependPath(environment, createFakeToolDirectory(root, "fake-tools", "gt"));
}

/** Reads one entry from the injected GIT_CONFIG_COUNT environment block. */
function getGitConfigValue(env: Record<string, string | undefined>, key: string): string | undefined {
  const count = Number.parseInt(env[GIT_CONFIG_COUNT_ENV] ?? "0", 10) || 0;
  for (let index = 0; index < count; index++) {
    if (env[`${GIT_CONFIG_KEY_PREFIX}${index}`] === key) return env[`${GIT_CONFIG_VALUE_PREFIX}${index}`];
  }
  return undefined;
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
        return new Response(JSON.stringify({ token: TEST_GITHUB_TOKEN, expires_at: "2030-01-01T00:00:00Z" }), { status: 201 });
      }) as typeof fetch;

      const token = await mintToken(identity, root, fakeFetch);
      expect(token.token).toBe(TEST_GITHUB_TOKEN);
      expect(calls[0].url).toBe("https://api.github.com/app/installations/67890/access_tokens");
      expect((calls[0].init?.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);
    });
  });

  test("caches installation tokens until near expiry", async () => {
    await withTemporaryDirectory(async (root) => {
      writeFileSync(join(root, TEST_CREDENTIAL_KEY), pair.privateKey, { mode: 0o600 });
      const identity = createConfig().identities.find((entry) => entry.id === "github-test")!;
      let calls = 0;
      const fakeFetch = (async () => {
        calls++;
        return new Response(
          JSON.stringify({ token: `ghs_${calls}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() }),
          { status: 201 },
        );
      }) as unknown as typeof fetch;
      const source = createInstallationTokenSource(fakeFetch);
      expect((await source(identity, root)).token).toBe("ghs_1");
      expect((await source(identity, root)).token).toBe("ghs_1");
      expect(calls).toBe(1);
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
      prependGiteaTools(root, environment);
      const giteaEnv = giteaGitEnv(config, gitea);
      expect(giteaEnv.env.GIT_AUTHOR_NAME).toBe("OpenCode Agent");
      expect(giteaEnv.config.some(([key]) => key.startsWith("url.ssh://git@gitea-bot/"))).toBe(true);
      expect(
        giteaEnv.config.some(
          ([key, value]) =>
            key.startsWith("credential.https://") && key.endsWith(".helper") && value.includes("auth git-credential"),
        ),
      ).toBe(true);
      expect(giteaToolEnv(config, gitea).env[GITEA_CLI_USER_ENV]).toBe("example-agent");
    });

    const github = config.identities.find((identity) => identity.id === "github-test")!;
    const githubEnv = githubGitEnv(github, parseRemote(OTTI_REMOTE_URL, config.hosts)!, TEST_GITHUB_TOKEN);
    expect(githubEnv.env[GH_TOKEN_ENV]).toBe(TEST_GITHUB_TOKEN);
    expect(githubEnv.env[GH_HOST_ENV]).toBe("github.com");
    expect(githubEnv.env.GIT_AUTHOR_EMAIL).toContain("test[bot]");
    const expectedHeader = `${GITHUB_EXTRA_HEADER_PREFIX}${Buffer.from(`${GITHUB_TOKEN_USERNAME}:${TEST_GITHUB_TOKEN}`).toString("base64")}`;
    expect(githubEnv.config).toContainEqual([GITHUB_EXTRA_HEADER_KEY, expectedHeader]);
    expect(githubEnv.config.some(([key]) => key.includes("credential."))).toBe(false);
  });
});

describe("selection", () => {
  test("does not auto-select an identity and stores the explicit choice", async () => {
    await withTemporaryDirectory((root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, GITEA_REMOTE_URL);

      const before = resolve(config, checkout);
      expect(before.agent.map((identity) => identity.id)).toContain(GITEA_AGENT_IDENTITY_ID);
      expect(before.selected).toBeNull();
      expect(before.problem).toBe(NO_IDENTITY_SELECTED_DETAIL);

      const used = useIdentity(config, GITEA_AGENT_IDENTITY_ID, checkout);
      expect(used.identity.id).toBe(GITEA_AGENT_IDENTITY_ID);
      const selection = readSelection(used.resolved.repo!.gitDir);
      expect(selection?.identity).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(selectionPath(used.resolved.repo!.gitDir)).toContain(SELECTION_FILE_NAME);

      const after = resolve(config, checkout);
      expect(after.selected?.id).toBe(GITEA_AGENT_IDENTITY_ID);
      expect(after.problem).toBeUndefined();

      expect(() => useIdentity(config, "owner-gitea", checkout)).toThrow("owner identity");
      expect(() => useIdentity(config, "github-test", checkout)).toThrow();
    });
  });

  test("reports an unreadable selection file without auto-selecting", async () => {
    await withTemporaryDirectory((root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, GITEA_REMOTE_URL);
      writeFileSync(selectionPath(repoInfo(checkout)!.gitDir), INVALID_SELECTION_CONTENT);
      const resolved = resolve(config, checkout);
      expect(resolved.selected).toBeNull();
      expect(resolved.problem).toContain(UNREADABLE_SELECTION_DETAIL);
    });
  });

  test("reports a checkout with no applicable identity", async () => {
    await withTemporaryDirectory((root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, "ssh://git@gitea-bot/other/repo.git");
      const resolved = resolve(config, checkout);
      expect(resolved.agent).toEqual([]);
      expect(resolved.problem).toBe(NO_APPLICABLE_IDENTITY_DETAIL);
    });
  });

  test("redacts credentials from unknown remote messages", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(
        root,
        TEST_CHECKOUT_DIRECTORY,
        "https://example-user:example-secret@example.invalid/example/Agents.git?token=hidden",
      );
      const resolved = resolve(config, checkout);
      expect(resolved.problem).toBe("unknown remote: https://example.invalid/example/Agents.git");
      const listTool = createIdentityListTool(config, root);
      const result = (await listTool.execute({ directory: TEST_CHECKOUT_DIRECTORY })) as { content: string };
      expect(result.content).not.toContain("example-secret");
      expect(result.content).not.toContain("example-user");
      expect(result.content).not.toContain("hidden");
      expect(result.content).toContain("https://example.invalid/example/Agents.git");

      const malformed = createTestCheckout(
        root,
        TEST_MALFORMED_CHECKOUT_DIRECTORY,
        "https://user@example.com:dummy@host:bad/org/repo.git",
      );
      const malformedResult = resolve(config, malformed);
      expect(malformedResult.problem).toBe(`unknown remote: ${REDACTED_REMOTE_PLACEHOLDER}`);
      expect(malformedResult.problem).not.toContain("user");
      expect(malformedResult.problem).not.toContain("dummy");
    });
  });
});

describe("shell identity hook", () => {
  test("injects gitea env only after explicit selection and commits with it", async () => {
    await withTemporaryDirectory(async (root, environment) => {
      prependGiteaTools(root, environment);
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, GITEA_REMOTE_URL);
      const tokenSource = async (): Promise<InstallationToken> => ({ token: "unused", expiresAt: "" });

      const beforeEvent = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: process.env.PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(beforeEvent, config, tokenSource);
      expect(beforeEvent.env.GIT_AUTHOR_NAME).toBeUndefined();

      useIdentity(config, GITEA_AGENT_IDENTITY_ID, checkout);
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: {
          PATH: process.env.PATH,
          [GIT_CONFIG_COUNT_ENV]: "1",
          [`${GIT_CONFIG_KEY_PREFIX}0`]: TEST_GIT_CONFIG_KEY,
          [`${GIT_CONFIG_VALUE_PREFIX}0`]: TEST_GIT_CONFIG_VALUE,
        } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, tokenSource);
      expect(event.env.GIT_AUTHOR_NAME).toBe("OpenCode Agent");
      expect(event.env.GIT_COMMITTER_EMAIL).toBe("example-agent@noreply.gitea.example.test");
      expect(event.env[GITEA_CLI_USER_ENV]).toBe("example-agent");
      expect(getGitConfigValue(event.env, TEST_GIT_CONFIG_KEY)).toBe(TEST_GIT_CONFIG_VALUE);
      expect(Number(event.env[GIT_CONFIG_COUNT_ENV])).toBeGreaterThan(1);

      writeFileSync(join(checkout, TRACKED_FILE_NAME), TEST_FILE_CONTENT);
      runRealGit(checkout, ["add", TRACKED_FILE_NAME]);
      execFileSync(findTool("git"), ["commit", "-q", "-m", "hook commit"], { cwd: checkout, env: event.env });
      const author = execFileSync(findTool("git"), ["log", "-1", "--format=%an <%ae>"], { cwd: checkout })
        .toString()
        .trim();
      expect(author).toBe(TEST_GITEA_AUTHOR);
    });
  });

  test("injects github app token and extra header for a selected identity", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, OTTI_REMOTE_URL);
      useIdentity(config, TEST_GITHUB_IDENTITY_ID, checkout);
      const tokenSource = async (): Promise<InstallationToken> => ({ token: TEST_GITHUB_TOKEN, expiresAt: "" });
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: process.env.PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, tokenSource);
      expect(event.env[GH_TOKEN_ENV]).toBe(TEST_GITHUB_TOKEN);
      expect(event.env[GH_HOST_ENV]).toBe("github.com");
      expect(event.env.GIT_AUTHOR_NAME).toBe("Test Bot");
      const expectedHeader = `${GITHUB_EXTRA_HEADER_PREFIX}${Buffer.from(`${GITHUB_TOKEN_USERNAME}:${TEST_GITHUB_TOKEN}`).toString("base64")}`;
      expect(getGitConfigValue(event.env, GITHUB_EXTRA_HEADER_KEY)).toBe(expectedHeader);
    });
  });

  test("reports injection failure through the shell command instead of interrupting", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, OTTI_REMOTE_URL);
      useIdentity(config, TEST_GITHUB_IDENTITY_ID, checkout);
      const tokenSource = async (): Promise<InstallationToken> => {
        throw new LayerError(TEST_INJECTION_FAILURE_DETAIL);
      };
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: TEST_MINIMAL_PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, tokenSource);
      expect(event.env).toEqual({ PATH: TEST_MINIMAL_PATH });
      expect(event.command).toContain(TEST_INJECTION_FAILURE_MESSAGE);
      const result = runShellCommand(event.command);
      expect(result.exitCode).toBe(1);
      expect(result.stdout.toString()).toBe("");
      expect(result.stderr.toString()).toContain(TEST_INJECTION_FAILURE_MESSAGE);
    });
  });

  test("hides unexpected provider error details from the shell result", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, OTTI_REMOTE_URL);
      useIdentity(config, TEST_GITHUB_IDENTITY_ID, checkout);
      const tokenSource = async (): Promise<InstallationToken> => {
        throw new Error("token=secret-value");
      };
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: TEST_MINIMAL_PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, tokenSource);
      expect(event.command).toContain(TEST_UNEXPECTED_FAILURE_MESSAGE);
      expect(event.command).not.toContain("secret-value");
    });
  });

  test("sanitizes control characters in provider failure messages", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, OTTI_REMOTE_URL);
      useIdentity(config, TEST_GITHUB_IDENTITY_ID, checkout);
      const tokenSource = async (): Promise<InstallationToken> => {
        throw new LayerError(`bad\u0000detail\n${"y".repeat(600)}`);
      };
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: TEST_MINIMAL_PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, tokenSource);
      expect(event.command).not.toContain("\u0000");
      expect(event.command).not.toContain("\n");
      const result = runShellCommand(event.command);
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString().trimEnd().length).toBeLessThanOrEqual(FAILURE_MESSAGE_MAX_LENGTH);
    });
  });

  test("reports a broken selection through the shell command instead of interrupting", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, GITEA_REMOTE_URL);
      writeFileSync(selectionPath(repoInfo(checkout)!.gitDir), INVALID_SELECTION_CONTENT);
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: TEST_MINIMAL_PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, async () => ({ token: "unused", expiresAt: "" }));
      expect(event.env).toEqual({ PATH: TEST_MINIMAL_PATH });
      expect(event.command).toContain(TEST_SELECTION_FAILURE_PREFIX);
      expect(event.command).toContain(UNREADABLE_SELECTION_DETAIL);
      const result = runShellCommand(event.command);
      expect(result.exitCode).toBe(1);
      expect(result.stdout.toString()).toBe("");
      expect(result.stderr.toString()).toContain(TEST_SELECTION_FAILURE_PREFIX);
    });
  });

  test("sanitizes control characters and bounds broken-selection error output", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, GITEA_REMOTE_URL);
      const selection = JSON.stringify({ identity: `bad\u0000id\n${"x".repeat(600)}` });
      writeFileSync(selectionPath(repoInfo(checkout)!.gitDir), selection);
      const event = {
        command: TEST_SHELL_COMMAND,
        cwd: checkout,
        env: { PATH: TEST_MINIMAL_PATH } as Record<string, string | undefined>,
      };
      await applyIdentityToShell(event, config, async () => ({ token: "unused", expiresAt: "" }));
      expect(event.command).not.toContain("\u0000");
      expect(event.command).not.toContain("\n");
      const result = runShellCommand(event.command);
      expect(result.exitCode).toBe(1);
      const stderr = result.stderr.toString().trimEnd();
      expect(stderr).toContain(TEST_SELECTION_FAILURE_PREFIX);
      expect(stderr.length).toBeLessThanOrEqual(FAILURE_MESSAGE_MAX_LENGTH);
      expect(stderr).not.toContain("\u0000");
    });
  });
});

describe("identity tools", () => {
  test("lists available identities with descriptions and switches explicitly", async () => {
    await withTemporaryDirectory(async (root) => {
      const config = createConfig();
      const checkout = createTestCheckout(root, TEST_CHECKOUT_DIRECTORY, GITEA_REMOTE_URL);
      const listTool = createIdentityListTool(config, root);
      const switchTool = createIdentitySwitchTool(config, root);

      const initial = (await listTool.execute({ directory: TEST_CHECKOUT_DIRECTORY })) as { content: string };
      expect(initial.content).toContain(`target: gitea/example/Agents`);
      expect(initial.content).toContain("selected: (none)");
      expect(initial.content).toContain(GITEA_AGENT_IDENTITY_ID);
      expect(initial.content).toContain(TEST_GITEA_IDENTITY_DESCRIPTION);
      expect(initial.content).not.toContain("owner-gitea");
      expect(initial.content).not.toContain("github-test");
      expect(initial.content).toContain(NO_IDENTITY_SELECTED_DETAIL);

      const switched = (await switchTool.execute({ identity: GITEA_AGENT_IDENTITY_ID, directory: TEST_CHECKOUT_DIRECTORY })) as {
        content: string;
      };
      expect(switched.content).toContain(`selected ${GITEA_AGENT_IDENTITY_ID} (example-agent) for gitea/example/Agents`);

      const after = (await listTool.execute({ directory: checkout })) as { content: string };
      expect(after.content).toContain(`selected: ${GITEA_AGENT_IDENTITY_ID}`);
      expect(after.content).toContain(`* ${GITEA_AGENT_IDENTITY_ID}`);

      await expect(switchTool.execute({ identity: "owner-gitea", directory: TEST_CHECKOUT_DIRECTORY })).rejects.toThrow(
        "owner identity",
      );
      await expect(switchTool.execute({ identity: "github-test", directory: TEST_CHECKOUT_DIRECTORY })).rejects.toThrow(
        "not available",
      );
    });
  });

  test("reports a directory that is not a git checkout", async () => {
    await withTemporaryDirectory(async (root) => {
      const listTool = createIdentityListTool(createConfig(), root);
      const result = (await listTool.execute({})) as { content: string };
      expect(result.content).toBe(`not a git checkout: ${root}`);
    });
  });
});
