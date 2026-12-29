import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { CommandResult, CommandRunner } from "../src/command"
import * as git from "../src/task/git"
import {
  TEST_BRANCH,
  TEST_GITHUB_URL,
  TEST_SHA_A,
  TEST_SOURCE_REPO,
  TEST_TEMP_PREFIX,
  TEST_WORKTREE_PATH,
} from "./constants"
import { binaries, fail, ok } from "./helpers"

describe("git helpers", () => {
  test("resolves repository roots and remote URLs", async () => {
    const calls: Array<{ args: readonly string[]; cwd?: string }> = []
    const runner: CommandRunner = async (_command, args, options) => {
      calls.push({ args, cwd: options?.cwd })
      if (args[1] === "--show-toplevel") return ok(`${TEST_SOURCE_REPO}\n`)
      if (args[1] === "get-url") return ok(`${TEST_GITHUB_URL}\n`)
      return ok("")
    }
    expect(await git.getRepositoryRoot(runner, binaries, TEST_SOURCE_REPO)).toBe(TEST_SOURCE_REPO)
    expect(await git.getRemoteUrl(runner, binaries, TEST_SOURCE_REPO)).toBe(TEST_GITHUB_URL)
    expect(
      await git.getRemoteUrl(async () => fail("no remote"), binaries, TEST_SOURCE_REPO),
    ).toBeUndefined()
    expect(calls[0]).toEqual({
      args: ["rev-parse", "--show-toplevel"],
      cwd: TEST_SOURCE_REPO,
    })
    expect(calls[1]).toEqual({
      args: ["remote", "get-url", "origin"],
      cwd: TEST_SOURCE_REPO,
    })
  })

  test("fails when the directory is not a git repository", async () => {
    await expect(
      git.getRepositoryRoot(async () => ok(""), binaries, TEST_SOURCE_REPO),
    ).rejects.toThrow(/no git repository/)
    await expect(
      git.getRepositoryRoot(async () => fail("not a git repository"), binaries, TEST_SOURCE_REPO),
    ).rejects.toThrow(/git rev-parse --show-toplevel failed/)
  })

  test("computes base refs and validates HEAD commit", async () => {
    expect(git.getBaseRef(true, "main")).toBe("origin/main")
    expect(git.getBaseRef(false, "main")).toBe("main")
    expect(await git.getHeadSha(async () => ok(`${TEST_SHA_A}\n`), binaries, "/repo")).toBe(
      TEST_SHA_A,
    )
    await expect(
      git.getHeadSha(async () => ok("short-sha"), binaries, "/repo"),
    ).rejects.toThrow(/unexpected HEAD commit/)
  })

  test("detects clean worktrees", async () => {
    expect(await git.isWorktreeClean(async () => ok(""), binaries, "/repo")).toBe(true)
    expect(await git.isWorktreeClean(async () => ok(" M file.ts\n"), binaries, "/repo")).toBe(false)
  })

  test("creates and removes worktrees", async () => {
    const calls: readonly (readonly string[])[] = []
    const runner: CommandRunner = async (_command, args) => {
      ;(calls as Array<readonly string[]>).push(args)
      return ok("")
    }
    await git.createWorktree(
      runner,
      binaries,
      TEST_SOURCE_REPO,
      TEST_WORKTREE_PATH,
      TEST_BRANCH,
      "origin/main",
    )
    expect(calls[0]).toEqual([
      "worktree",
      "add",
      TEST_WORKTREE_PATH,
      "-b",
      TEST_BRANCH,
      "origin/main",
    ])
    const root = fs.mkdtempSync(path.join(os.tmpdir(), TEST_TEMP_PREFIX))
    try {
      const existingWorktree = path.join(root, "existing")
      fs.mkdirSync(existingWorktree)
      await expect(
        git.createWorktree(
          runner,
          binaries,
          TEST_SOURCE_REPO,
          existingWorktree,
          TEST_BRANCH,
          "origin/main",
        ),
      ).rejects.toThrow(/worktree path already exists/)
      await git.removeWorktree(runner, binaries, TEST_SOURCE_REPO, path.join(root, "missing"))
      expect(calls).toHaveLength(1)
      await git.removeWorktree(runner, binaries, TEST_SOURCE_REPO, existingWorktree)
      expect(calls[1]).toEqual(["worktree", "remove", existingWorktree])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test("pushes branches and handles local branch existence and deletion", async () => {
    const calls: Array<readonly string[]> = []
    const runner: CommandRunner = async (_command, args) => {
      calls.push(args)
      if (args[1] === "--verify") return ok("")
      return ok("")
    }
    await git.fetchOrigin(runner, binaries, "/repo")
    await git.pushBranch(runner, binaries, "/repo")
    expect(await git.doesLocalBranchExist(runner, binaries, "/repo", TEST_BRANCH)).toBe(true)
    await git.deleteLocalBranch(runner, binaries, "/repo", TEST_BRANCH)
    expect(calls).toEqual([
      ["fetch", "origin"],
      ["push", "-u", "origin", "HEAD"],
      ["rev-parse", "--verify", "--quiet", `refs/heads/${TEST_BRANCH}`],
      ["branch", "-D", TEST_BRANCH],
    ])
    const missing = async (): Promise<CommandResult> => fail("missing")
    expect(await git.doesLocalBranchExist(missing, binaries, "/repo", TEST_BRANCH)).toBe(false)
    expect(await git.getLocalBranchSha(missing, binaries, "/repo", TEST_BRANCH)).toBeUndefined()
  })

  test("reads branch state, verifies ancestry, and fast-forwards", async () => {
    const calls: Array<readonly string[]> = []
    const runner: CommandRunner = async (_command, args) => {
      calls.push(args)
      if (args[0] === "rev-parse") return ok(`${TEST_SHA_A}\n`)
      if (args[0] === "branch") return ok("main\n")
      if (args[0] === "merge-base") return args.includes("--is-ancestor") ? ok("") : fail("bad")
      return ok("")
    }
    expect(await git.getLocalBranchSha(runner, binaries, "/repo", TEST_BRANCH)).toBe(TEST_SHA_A)
    expect(await git.getCurrentBranch(runner, binaries, "/repo")).toBe("main")
    await git.mergeFastForward(runner, binaries, "/repo", TEST_BRANCH)
    expect(await git.isAncestor(runner, binaries, "/repo", TEST_SHA_A, "main")).toBe(true)
    expect(
      await git.isAncestor(
        async () => ({ exitCode: 1, stdout: "", stderr: "" }),
        binaries,
        "/repo",
        TEST_SHA_A,
        "main",
      ),
    ).toBe(false)
    await expect(
      git.isAncestor(
        async () => ({ exitCode: 2, stdout: "", stderr: "not a repository" }),
        binaries,
        "/repo",
        TEST_SHA_A,
        "main",
      ),
    ).rejects.toThrow(/merge-base --is-ancestor failed/)
    expect(calls).toEqual([
      ["rev-parse", "--verify", "--quiet", `refs/heads/${TEST_BRANCH}`],
      ["branch", "--show-current"],
      ["merge", "--ff-only", TEST_BRANCH],
      ["merge-base", "--is-ancestor", TEST_SHA_A, "main"],
    ])
  })

  test("reads diff outputs in three formats", async () => {
    const calls: Array<readonly string[]> = []
    const runner: CommandRunner = async (_command, args) => {
      calls.push(args)
      if (args.includes("--name-status")) return ok("M\tsrc/app.ts\n")
      if (args.includes("--numstat")) return ok("2\t1\tsrc/app.ts\n")
      return ok("diff --git a/src/app.ts b/src/app.ts\n")
    }
    const diff = await git.getDiffOutput(runner, binaries, "/repo", "origin/main")
    expect(diff).toEqual({
      nameStatus: "M\tsrc/app.ts",
      numstat: "2\t1\tsrc/app.ts",
      unified: "diff --git a/src/app.ts b/src/app.ts",
    })
    expect(calls).toEqual([
      ["diff", "--name-status", "--find-renames", "origin/main...HEAD"],
      ["diff", "--numstat", "--find-renames", "origin/main...HEAD"],
      ["diff", "--unified=0", "origin/main...HEAD"],
    ])
  })
})
