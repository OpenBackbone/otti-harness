import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CommandResult, CommandRunner } from "../src/command"
import {
  createWorktree,
  deleteLocalBranch,
  doesLocalBranchExist,
  fetchOrigin,
  getBaseRef,
  getDiffOutput,
  getHeadSha,
  getRemoteUrl,
  getRepositoryRoot,
  isWorktreeClean,
  pushBranch,
  removeWorktree,
} from "../src/task/git"
import {
  TEST_BRANCH,
  TEST_GITHUB_URL,
  TEST_SHA_A,
  TEST_SOURCE_REPO,
  TEST_TEMP_PREFIX,
  TEST_WORKTREE_PATH,
} from "./constants"

function ok(stdout: string): CommandResult {
  return { exitCode: 0, stdout, stderr: "" }
}

function fail(stderr: string): CommandResult {
  return { exitCode: 1, stdout: "", stderr }
}

const binaries = { git: "git", gh: "gh", gt: "gt" }

describe("git helpers", () => {
  test("resolves repository roots and remote URLs", async () => {
    const calls: Array<{ args: readonly string[]; cwd?: string }> = []
    const runner: CommandRunner = async (_command, args, options) => {
      calls.push({ args, cwd: options?.cwd })
      if (args[1] === "--show-toplevel") return ok(`${TEST_SOURCE_REPO}\n`)
      if (args[1] === "get-url") return ok(`${TEST_GITHUB_URL}\n`)
      return ok("")
    }
    expect(await getRepositoryRoot(runner, binaries, TEST_SOURCE_REPO)).toBe(TEST_SOURCE_REPO)
    expect(await getRemoteUrl(runner, binaries, TEST_SOURCE_REPO)).toBe(TEST_GITHUB_URL)
    expect(await getRemoteUrl(async () => fail("no remote"), binaries, TEST_SOURCE_REPO)).toBeUndefined()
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
      getRepositoryRoot(async () => ok(""), binaries, TEST_SOURCE_REPO),
    ).rejects.toThrow(/no git repository/)
    await expect(
      getRepositoryRoot(async () => fail("not a git repository"), binaries, TEST_SOURCE_REPO),
    ).rejects.toThrow(/git rev-parse --show-toplevel failed/)
  })

  test("computes base refs and validates HEAD commit", async () => {
    expect(getBaseRef(true, "main")).toBe("origin/main")
    expect(getBaseRef(false, "main")).toBe("main")
    expect(await getHeadSha(async () => ok(`${TEST_SHA_A}\n`), binaries, "/repo")).toBe(TEST_SHA_A)
    await expect(
      getHeadSha(async () => ok("short-sha"), binaries, "/repo"),
    ).rejects.toThrow(/unexpected HEAD commit/)
  })

  test("detects clean worktrees", async () => {
    expect(await isWorktreeClean(async () => ok(""), binaries, "/repo")).toBe(true)
    expect(await isWorktreeClean(async () => ok(" M file.ts\n"), binaries, "/repo")).toBe(false)
  })

  test("creates and removes worktrees", async () => {
    const calls: readonly (readonly string[])[] = []
    const runner: CommandRunner = async (_command, args) => {
      ;(calls as Array<readonly string[]>).push(args)
      return ok("")
    }
    await createWorktree(runner, binaries, TEST_SOURCE_REPO, TEST_WORKTREE_PATH, TEST_BRANCH, "origin/main")
    expect(calls[0]).toEqual([
      "worktree",
      "add",
      TEST_WORKTREE_PATH,
      "-b",
      TEST_BRANCH,
      "origin/main",
    ])
    const root = mkdtempSync(join(tmpdir(), TEST_TEMP_PREFIX))
    try {
      const existingWorktree = join(root, "existing")
      mkdirSync(existingWorktree)
      await expect(
        createWorktree(
          runner,
          binaries,
          TEST_SOURCE_REPO,
          existingWorktree,
          TEST_BRANCH,
          "origin/main",
        ),
      ).rejects.toThrow(/worktree path already exists/)
      await removeWorktree(runner, binaries, TEST_SOURCE_REPO, join(root, "missing"))
      expect(calls).toHaveLength(1)
      await removeWorktree(runner, binaries, TEST_SOURCE_REPO, existingWorktree)
      expect(calls[1]).toEqual(["worktree", "remove", existingWorktree])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("pushes branches and handles local branch existence and deletion", async () => {
    const calls: Array<readonly string[]> = []
    const runner: CommandRunner = async (_command, args) => {
      calls.push(args)
      if (args[1] === "--verify") return ok("")
      return ok("")
    }
    await fetchOrigin(runner, binaries, "/repo")
    await pushBranch(runner, binaries, "/repo")
    expect(await doesLocalBranchExist(runner, binaries, "/repo", TEST_BRANCH)).toBe(true)
    await deleteLocalBranch(runner, binaries, "/repo", TEST_BRANCH)
    expect(calls).toEqual([
      ["fetch", "origin"],
      ["push", "-u", "origin", "HEAD"],
      ["rev-parse", "--verify", "--quiet", `refs/heads/${TEST_BRANCH}`],
      ["branch", "-D", TEST_BRANCH],
    ])
    const missing = async (): Promise<CommandResult> => fail("missing")
    expect(await doesLocalBranchExist(missing, binaries, "/repo", TEST_BRANCH)).toBe(false)
  })

  test("reads diff outputs in three formats", async () => {
    const calls: Array<readonly string[]> = []
    const runner: CommandRunner = async (_command, args) => {
      calls.push(args)
      if (args.includes("--name-status")) return ok("M\tsrc/app.ts\n")
      if (args.includes("--numstat")) return ok("2\t1\tsrc/app.ts\n")
      return ok("diff --git a/src/app.ts b/src/app.ts\n")
    }
    const diff = await getDiffOutput(runner, binaries, "/repo", "origin/main")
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
