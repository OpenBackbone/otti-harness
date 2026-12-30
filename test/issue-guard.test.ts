import { describe, expect, test } from "bun:test";

import {
  getIssueEditTargets,
  hasIssueSpecEditFlags,
  isIssueEditCommand,
  matchesIdentityAccount,
  runIssueEditGuard,
} from "../src/identity/issue-guard";
import { planGt } from "../src/identity/policy";
import type { Identity, ParsedRemote, RepoInfo } from "../src/identity/types";

const GITEA_REMOTE: ParsedRemote = {
  host: "git.example.test",
  owner: "acme",
  repo: "widget",
  raw: "ssh://git@git.example.test/acme/widget.git",
  canonical: "ssh://git@git.example.test/acme/widget.git",
};

const REPO: RepoInfo = {
  root: "/workspace/widget",
  gitDir: "/workspace/widget/.git",
  branch: "42-fix-widget",
};

const GITEA_AGENT: Identity = {
  id: "demo-gitea-bot",
  host: "gitea",
  account: "agent-bot",
  provider: "gitea",
  uses: ["read", "issue", "comment"],
  agent: true,
};

const GITHUB_APP_AGENT: Identity = {
  id: "demo-github-bot",
  host: "github",
  account: "acme-agent",
  provider: "github-app",
  uses: ["read", "issue", "comment"],
  agent: true,
};

describe("gitea pr checks allowlist", () => {
  test("allows gt pr checks as a read command", () => {
    expect(planGt(["pr", "checks", "7"], GITEA_REMOTE)).toEqual({
      access: "read",
      use: "read",
      selection: true,
    });
  });
});

describe("issue edit guard argument parsing", () => {
  test("detects issue edit commands and title/body edit flags", () => {
    expect(isIssueEditCommand(["issue", "edit", "42"])).toBe(true);
    expect(isIssueEditCommand(["issue", "comment", "42"])).toBe(false);

    for (const args of [
      ["issue", "edit", "42", "-t", "New"],
      ["issue", "edit", "42", "--title", "New"],
      ["issue", "edit", "42", "--title=New"],
      ["issue", "edit", "42", "-tNew"],
      ["issue", "edit", "42", "-b", "New"],
      ["issue", "edit", "42", "--body", "New"],
      ["issue", "edit", "42", "--body=New"],
      ["issue", "edit", "42", "-bNew"],
      ["issue", "edit", "42", "-F", "spec.md"],
      ["issue", "edit", "42", "--body-file", "spec.md"],
      ["issue", "edit", "42", "--body-file=spec.md"],
      ["issue", "edit", "42", "-Fspec.md"],
      ["issue", "edit", "42", "-e"],
      ["issue", "edit", "42", "--editor"],
      ["issue", "edit", "42", "-eb"],
    ]) {
      expect(hasIssueSpecEditFlags(args)).toBe(true);
    }

    for (const args of [
      ["issue", "edit", "42", "--add-label", "pending"],
      ["issue", "edit", "42", "--add-label", "-t"],
      ["issue", "edit", "42", "-m", "-b"],
      ["issue", "edit", "42", "-m-t"],
      ["issue", "edit", "42", "--add-label", "pending", "--", "-t"],
    ]) {
      expect(hasIssueSpecEditFlags(args)).toBe(false);
    }

    for (const args of [
      ["issue", "edit", "42"],
      ["issue", "edit", "42", "--repo", "acme/widget"],
      ["issue", "edit", "42", "--dry-run"],
      ["issue", "edit", "42", "--add-label", "pending", "--unknown-flag"],
      ["issue", "edit", "42", "--", "-t"],
    ]) {
      expect(hasIssueSpecEditFlags(args)).toBe(true);
    }
  });

  test("extracts target issue references without confusing option values", () => {
    expect(
      getIssueEditTargets([
        "issue",
        "edit",
        "--add-label",
        "pending",
        "-F",
        "body.md",
        "42",
        "acme/widget#43",
      ]),
    ).toEqual(["42", "acme/widget#43"]);
  });

  test("matches agent accounts for Gitea and GitHub App formats", () => {
    expect(matchesIdentityAccount("agent-bot", GITEA_AGENT)).toBe(true);
    expect(matchesIdentityAccount("AGENT-BOT", GITEA_AGENT)).toBe(true);
    expect(matchesIdentityAccount("owner", GITEA_AGENT)).toBe(false);
    expect(matchesIdentityAccount("app/agent-bot", GITEA_AGENT)).toBe(false);

    expect(matchesIdentityAccount("acme-agent", GITHUB_APP_AGENT)).toBe(false);
    expect(matchesIdentityAccount("app/acme-agent", GITHUB_APP_AGENT)).toBe(true);
    expect(matchesIdentityAccount("APP/ACME-AGENT", GITHUB_APP_AGENT)).toBe(true);
    expect(matchesIdentityAccount("acme-agent[bot]", GITHUB_APP_AGENT)).toBe(true);
    expect(matchesIdentityAccount("ACME-AGENT[BOT]", GITHUB_APP_AGENT)).toBe(true);
    expect(matchesIdentityAccount("owner", GITHUB_APP_AGENT)).toBe(false);
  });
});

function createGuardRequest(
  tool: string,
  args: string[],
  identity = GITEA_AGENT,
) {
  return {
    tool,
    realTool: `/usr/bin/${tool}`,
    args,
    identity,
    repo: REPO,
    env: {},
  };
}

function makeCallRecorder(output: string) {
  const calls: string[][] = [];
  const run: Parameters<typeof runIssueEditGuard>[1] = async (_tool, _cwd, args) => {
    calls.push(args);
    return { ok: true, output };
  };
  return { calls, run };
}

describe("runIssueEditGuard", () => {
  test("allows label-only edits without calling issue view", async () => {
    const { calls, run } = makeCallRecorder("");
    await runIssueEditGuard(
      createGuardRequest("gt", ["issue", "edit", "42", "--add-label", "pending"]),
      run,
    );
    expect(calls).toEqual([]);
  });

  test("allows agent-authored issues and forwards context options", async () => {
    const { calls, run } = makeCallRecorder(JSON.stringify({ author: "agent-bot" }));
    await runIssueEditGuard(
      createGuardRequest("gt", [
        "issue",
        "edit",
        "42",
        "-R",
        "acme/widget",
        "--host",
        "https://git.example.test",
        "--body",
        "updated",
      ]),
      run,
    );
    expect(calls).toEqual([
      ["issue", "view", "--repo", "acme/widget", "--host", "https://git.example.test", "--json", "author", "--", "42"],
    ]);

    await runIssueEditGuard(
      createGuardRequest("gh", ["issue", "edit", "42", "--body-file", "spec.md"], GITHUB_APP_AGENT),
      async () => ({ ok: true, output: JSON.stringify({ author: { login: "app/acme-agent" } }) }),
    );
  });

  test("forwards --cwd and --remote and verifies interactive edits against the selected repo", async () => {
    const authorsByDir: Record<string, string> = {
      "/workspace/agent-repo": "agent-bot",
      "/workspace/human-repo": "owner",
    };
    const seen: Array<{ cwd: string; args: string[] }> = [];
    const lookup: Parameters<typeof runIssueEditGuard>[1] = async (_tool, _cwd, args) => {
      const cwdIndex = args.indexOf("--cwd");
      const targetDir = cwdIndex >= 0 ? args[cwdIndex + 1] : _cwd;
      seen.push({ cwd: _cwd, args });
      return { ok: true, output: JSON.stringify({ author: authorsByDir[targetDir] ?? "" }) };
    };
    await runIssueEditGuard(
      createGuardRequest("gt", ["issue", "edit", "1", "--cwd", "/workspace/agent-repo", "--remote", "upstream"]),
      lookup,
    );
    expect(seen[0]?.args).toEqual([
      "issue",
      "view",
      "--cwd",
      "/workspace/agent-repo",
      "--remote",
      "upstream",
      "--json",
      "author",
      "--",
      "1",
    ]);
    await expect(
      runIssueEditGuard(
        createGuardRequest("gt", ["issue", "edit", "1", "--cwd", "/workspace/human-repo"]),
        lookup,
      ),
    ).rejects.toThrow(/authored by owner/);

    seen.length = 0;
    await expect(
      runIssueEditGuard(
        createGuardRequest("gt", ["issue", "edit", "1", "--body", "--cwd=/workspace/agent-repo"], GITEA_AGENT),
        async (_tool, _cwd, args) => {
          seen.push({ cwd: _cwd, args });
          const cwdIndex = args.indexOf("--cwd");
          const dir = cwdIndex >= 0 ? args[cwdIndex + 1] : "/workspace/human-repo";
          return { ok: true, output: JSON.stringify({ author: authorsByDir[dir] ?? "" }) };
        },
      ),
    ).rejects.toThrow(/authored by owner/);
    expect(seen.map((entry) => entry.args)).toEqual([
      ["issue", "view", "--json", "author", "--", "1"],
    ]);

    seen.length = 0;
    await runIssueEditGuard(
      createGuardRequest("gt", ["issue", "edit", "1", "--body", "ok", "--", "--cwd=/workspace/human-repo"]),
      async (_tool, _cwd, args) => {
        seen.push({ cwd: _cwd, args });
        return { ok: true, output: JSON.stringify({ author: "agent-bot" }) };
      },
    );
    expect(seen.map((entry) => entry.args)).toEqual([
      ["issue", "view", "--json", "author", "--", "1"],
      ["issue", "view", "--json", "author", "--", "--cwd=/workspace/human-repo"],
    ]);
  });

  test("refuses owner-authored issues and fails closed on errors", async () => {
    const cases: Array<{
      args: string[];
      run: Parameters<typeof runIssueEditGuard>[1];
      pattern: RegExp;
    }> = [
      {
        args: ["issue", "edit", "42", "--repo", "acme/widget", "--body", "narrowed"],
        run: async () => ({ ok: true, output: JSON.stringify({ author: "owner" }) }),
        pattern: /authored by owner, not agent-bot.*post a comment instead/,
      },
      {
        args: ["issue", "edit", "--title", "new"],
        run: async () => ({ ok: true, output: "" }),
        pattern: /needs an issue reference/,
      },
      {
        args: ["issue", "edit", "42", "--title", "new"],
        run: async () => ({ ok: false, output: "network error" }),
        pattern: /could not verify author of 42/,
      },
      {
        args: ["issue", "edit", "42", "--title", "new"],
        run: async () => ({ ok: true, output: "not-json" }),
        pattern: /invalid author JSON/,
      },
      {
        args: ["issue", "edit", "42", "--title", "new"],
        run: async () => ({ ok: true, output: JSON.stringify({ author: "" }) }),
        pattern: /authored by unknown/,
      },
    ];
    for (const item of cases) {
      await expect(runIssueEditGuard(createGuardRequest("gt", item.args), item.run)).rejects.toThrow(
        item.pattern,
      );
    }
  });
});
