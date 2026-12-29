import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CommandResult, CommandRunner } from "../src/command"
import {
  FORGE_GITHUB,
  FORGE_LOCAL,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../src/constants"
import { parseOptions } from "../src/options"
import { TaskService } from "../src/task/service"
import { TaskStore, type KeyValueStorage } from "../src/task/store"
import {
  TEST_BRANCH,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_GITHUB_URL,
  TEST_IMPLEMENTER_AGENT,
  TEST_ISSUE_URL,
  TEST_RELEASE_BRANCH,
  TEST_REPO_LABEL,
  TEST_REVIEWER_AGENT,
  TEST_SESSION_ID,
  TEST_SHA_A,
  TEST_SHA_B,
  TEST_TEMP_PREFIX,
} from "./constants"
import { fail, ok, type RecordedCommand } from "./helpers"

interface DiffFixture {
  nameStatus: string
  numstat: string
  unified: string
}

interface FakeForgeState {
  issueState: string
  issueTitle: string
  issueLabels: string[]
  prNumber: number
  prState: "OPEN" | "CLOSED" | "MERGED"
  prLabels: string[]
  prBody: string
  prHeadSHA?: string
  prBaseBranch: string
  headSHA: string
  sourceBranch: string
  branchMerged: boolean
  checks: Array<{ name: string; state: string }>
  dirty: boolean
  diff: DiffFixture
  localBranchExists: boolean
  issueComments: string[]
  prComments: string[]
  commands: RecordedCommand[]
}

class MemoryStorage implements KeyValueStorage {
  private value: unknown

  async get(): Promise<unknown> {
    return this.value
  }

  async set(_key: string, value: unknown): Promise<void> {
    this.value = value
  }
}

function buildFakeForge(
  sourceRepo: string,
  remoteUrl: string | undefined,
  state: FakeForgeState,
): CommandRunner {
  return async (command, args, options) => {
    state.commands.push({ command, args, cwd: options?.cwd })
    if (command === "git") return handleGit(sourceRepo, remoteUrl, state, args)
    if (command === "gh") return handleGithub(args, state)
    return fail(`unexpected command ${command}`)
  }
}

function handleGit(
  sourceRepo: string,
  remoteUrl: string | undefined,
  state: FakeForgeState,
  args: readonly string[],
): CommandResult {
  if (args[0] === "rev-parse" && args[1] === "--show-toplevel") return ok(`${sourceRepo}\n`)
  if (args[0] === "remote" && args[1] === "get-url") {
    return remoteUrl === undefined ? fail("no origin") : ok(`${remoteUrl}\n`)
  }
  if (args[0] === "fetch") return ok("")
  if (args[0] === "worktree" && args[1] === "add") {
    mkdirSync(args[2]!, { recursive: true })
    return ok("")
  }
  if (args[0] === "worktree" && args[1] === "remove") {
    rmSync(args[2]!, { recursive: true, force: true })
    return ok("")
  }
  if (args[0] === "status" && args[1] === "--porcelain") return ok(state.dirty ? " M src/app.ts\n" : "")
  if (args[0] === "rev-parse" && args[1] === "HEAD") return ok(`${state.headSHA}\n`)
  if (args[0] === "diff") {
    if (args.includes("--name-status")) return ok(state.diff.nameStatus)
    if (args.includes("--numstat")) return ok(state.diff.numstat)
    return ok(state.diff.unified)
  }
  if (args[0] === "push") return ok("")
  if (args[0] === "rev-parse" && args[1] === "--verify") {
    return state.localBranchExists ? ok(`${state.headSHA}\n`) : fail("missing branch")
  }
  if (args[0] === "branch" && args[1] === "--show-current") return ok(`${state.sourceBranch}\n`)
  if (args[0] === "branch" && args[1] === "-D") {
    state.localBranchExists = false
    return ok("")
  }
  if (args[0] === "merge" && args[1] === "--ff-only") {
    state.branchMerged = true
    return ok("")
  }
  if (args[0] === "merge-base" && args[1] === "--is-ancestor") {
    return state.branchMerged ? ok("") : { exitCode: 1, stdout: "", stderr: "" }
  }
  return fail(`unexpected git command: ${args.join(" ")}`)
}

function handleGithub(args: readonly string[], state: FakeForgeState): CommandResult {
  if (args[0] === "issue" && args[1] === "view") {
    return ok(
      JSON.stringify({
        state: state.issueState,
        title: state.issueTitle,
        labels: state.issueLabels,
      }),
    )
  }
  if (args[0] === "issue" && args[1] === "comment") {
    state.issueComments.push(args[4] ?? "")
    return ok("")
  }
  if (args[0] === "pr" && args[1] === "create") {
    const bodyIndex = args.indexOf("--body")
    state.prBody = bodyIndex >= 0 ? (args[bodyIndex + 1] ?? "") : ""
    state.prState = "OPEN"
    state.prHeadSHA = state.headSHA
    return ok(`https://github.com/${TEST_REPO_LABEL}/pull/${state.prNumber}\n`)
  }
  if (args[0] === "pr" && args[1] === "view") {
    return ok(
      JSON.stringify({
        number: state.prNumber,
        url: `https://github.com/${TEST_REPO_LABEL}/pull/${state.prNumber}`,
        headRefOid: state.prHeadSHA ?? state.headSHA,
        baseRefName: state.prBaseBranch,
        state: state.prState,
        labels: state.prLabels,
        body: state.prBody,
      }),
    )
  }
  if (args[0] === "pr" && args[1] === "comment") {
    const bodyIndex = args.indexOf("--body")
    state.prComments.push(bodyIndex >= 0 ? (args[bodyIndex + 1] ?? "") : "")
    return ok("")
  }
  if (args[0] === "pr" && args[1] === "checks") {
    return ok(JSON.stringify(state.checks))
  }
  if (args[0] === "pr" && args[1] === "merge") {
    state.prState = "MERGED"
    return ok("")
  }
  return fail(`unexpected gh command: ${args.join(" ")}`)
}

interface HarnessInput {
  task?: Record<string, unknown>
  reviewers?: Record<string, unknown>
  remoteUrl?: string
  getSessionFamily?: (sessionID: string) => string | undefined
}

function createHarness(input: HarnessInput = {}) {
  const root = mkdtempSync(join(tmpdir(), TEST_TEMP_PREFIX))
  const sourceRepo = join(root, "widget")
  mkdirSync(sourceRepo, { recursive: true })
  const forge = input.task?.forge === FORGE_LOCAL ? FORGE_LOCAL : FORGE_GITHUB
  const remoteUrl = input.remoteUrl ?? (forge === FORGE_LOCAL ? undefined : TEST_GITHUB_URL)
  const state: FakeForgeState = {
    issueState: "OPEN",
    issueTitle: "Add widget",
    issueLabels: [],
    prNumber: 7,
    prState: "OPEN",
    prLabels: [],
    prBody: "",
    prBaseBranch: "main",
    headSHA: TEST_SHA_A,
    sourceBranch: "main",
    branchMerged: false,
    checks: [{ name: "ci", state: "SUCCESS" }],
    dirty: false,
    diff: {
      nameStatus: "M\tsrc/app.ts\n",
      numstat: "3\t1\tsrc/app.ts\n",
      unified: "diff --git a/src/app.ts b/src/app.ts\n",
    },
    localBranchExists: false,
    issueComments: [],
    prComments: [],
    commands: [],
  }
  const options = parseOptions({
    task: { forge, baseBranch: "main", ...input.task },
    reviewers: {
      agents: {
        [TEST_IMPLEMENTER_AGENT]: TEST_FAMILY_A,
        [TEST_REVIEWER_AGENT]: TEST_FAMILY_B,
      },
      ...input.reviewers,
    },
  })
  const store = new TaskStore(new MemoryStorage())
  const compactionCalls: string[] = []
  const service = new TaskService({
    options,
    runner: buildFakeForge(sourceRepo, remoteUrl, state),
    store,
    workspaceRoot: root,
    getSessionFamily: input.getSessionFamily,
    compactSession: async (sessionID) => {
      compactionCalls.push(sessionID)
    },
    now: () => "2026-01-02T03:04:05.000Z",
  })
  return {
    root,
    sourceRepo,
    state,
    service,
    compactionCalls,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

async function startTask(
  harness: ReturnType<typeof createHarness>,
  issue = TEST_ISSUE_URL,
): Promise<string> {
  return harness.service.start(
    { issue, repos: [harness.sourceRepo] },
    { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
  )
}

async function startLocalTask(harness: ReturnType<typeof createHarness>): Promise<string> {
  return harness.service.start(
    { issue: "local", branch: TEST_BRANCH, repos: [harness.sourceRepo] },
    { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
  )
}

async function createPlannedHarness(): Promise<ReturnType<typeof createHarness>> {
  const harness = createHarness()
  await startTask(harness)
  await harness.service.plan({ plan: "Plan" })
  return harness
}

async function createReviewingHarness(input: HarnessInput = {}) {
  const harness = createHarness(input)
  await startTask(harness)
  await harness.service.plan({ plan: "Do the work" })
  await harness.service.openPullRequest({ title: "Add widget", body: "Implements widget" })
  return harness
}

async function createApprovedHarness(input: HarnessInput = {}) {
  const harness = await createReviewingHarness(input)
  await harness.service.review(
    { verdict: VERDICT_APPROVE, findings: "Looks good" },
    { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
  )
  return harness
}
async function expectFamilyRejection(service: TaskService): Promise<void> {
  await expect(
    service.review(
      { verdict: VERDICT_APPROVE },
      { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
    ),
  ).rejects.toThrow(/matches implementer family/)
}

describe("task service happy path", () => {
  test("runs start, plan, open, review, merge, and finish for a GitHub task", async () => {
    const harness = createHarness()
    try {
      const h = harness
      expect(await h.service.status()).toContain("No active task")
      await startTask(h)
      const started = await h.service.loadState()
      expect(started?.stage).toBe(STAGE_STARTED)
      await expect(startTask(h)).rejects.toThrow(/still active/)
      await h.service.plan({ plan: "Do the work" })
      const planned = await h.service.loadState()
      expect(planned?.stage).toBe(STAGE_PLANNED)
      expect(planned?.plan).toBe("Do the work")
      expect(h.state.issueComments[0]).toBe("Auto-Plan\n\nDo the work")
      expect(planned?.worktrees[0]?.path).toBe(
        join(h.root, ".worktrees", TEST_BRANCH, "widget"),
      )
      expect(existsSync(planned!.worktrees[0]!.path)).toBe(true)
      await h.service.openPullRequest({ title: "Add widget", body: "Implements widget" })
      const reviewing = await h.service.loadState()
      expect(reviewing?.stage).toBe(STAGE_REVIEWING)
      expect(reviewing?.pullRequests[0]).toMatchObject({
        number: 7,
        url: `https://github.com/${TEST_REPO_LABEL}/pull/7`,
        headSHA: TEST_SHA_A,
        state: "open",
      })
      expect(h.state.prBody).toContain("Auto-Task: acme/widget#42")
      await h.service.review(
        { verdict: VERDICT_APPROVE, findings: "Looks good" },
        { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
      )
      expect(h.state.prComments[0]).toStartWith(`Auto-Review: ${TEST_SHA_A}`)
      expect(h.state.prComments[0]).toEndWith("VERDICT: APPROVE")
      expect((await h.service.loadState())?.stage).toBe(STAGE_APPROVED)
      expect(h.state.commands.some((c) => c.command === "git" && c.args[0] === "push")).toBe(true)
      expect(
        h.state.commands.some(
          (c) => c.command === "gh" && c.args[0] === "pr" && c.args[1] === "merge",
        ),
      ).toBe(false)

      h.state.localBranchExists = true
      const merged = await h.service.merge({ sessionID: TEST_SESSION_ID })
      expect(merged).toContain("Stage: planned")
      expect(h.compactionCalls).toEqual([])
      expect((await h.service.loadState())?.pullRequests[0]?.state).toBe("merged")
      expect(h.state.prState).toBe("MERGED")
      const finish = await h.service.finish()
      expect(finish).toContain("Stage: finished")
      expect((await h.service.loadState())?.stage).toBe(STAGE_FINISHED)
      expect(h.state.localBranchExists).toBe(false)
      expect(existsSync(join(h.root, ".worktrees", TEST_BRANCH, "widget"))).toBe(false)
      expect(await h.service.status()).toContain(fullToolName(TOOL_NAMES.taskStart))
      expect((await h.service.loadState())?.stage).toBe(STAGE_FINISHED)
    } finally {
      harness.cleanup()
    }
  })

  test("requests compaction after merge when autoCompact is enabled", async () => {
    const harness = await createApprovedHarness({ task: { autoCompact: true } })
    try {
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      expect(harness.compactionCalls).toEqual([TEST_SESSION_ID])
    } finally {
      harness.cleanup()
    }
  })

  test("runs the local forge flow without GitHub commands", async () => {
    const harness = createHarness({ task: { forge: FORGE_LOCAL } })
    try {
      await startLocalTask(harness)
      expect((await harness.service.loadState())?.stage).toBe(STAGE_STARTED)
      await harness.service.plan({ plan: "Local plan" })
      await harness.service.openPullRequest({ title: "Local change", body: "Body" })
      const reviewing = await harness.service.loadState()
      expect(reviewing?.stage).toBe(STAGE_REVIEWING)
      expect(reviewing?.pullRequests[0]).toMatchObject({ number: 1, forge: FORGE_LOCAL })
      await harness.service.review(
        { verdict: VERDICT_APPROVE },
        { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
      )
      harness.state.sourceBranch = "feature"
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /on feature; checkout main first/,
      )
      expect(harness.state.branchMerged).toBe(false)
      harness.state.sourceBranch = "main"
      harness.state.dirty = true
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /source repository .* has uncommitted changes/,
      )
      harness.state.dirty = false
      harness.state.localBranchExists = true
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      expect(
        harness.state.commands.some(
          (command) =>
            command.command === "git" &&
            command.args.join(" ") === `merge --ff-only ${TEST_SHA_A}`,
        ),
      ).toBe(true)
      expect((await harness.service.loadState())?.stage).toBe(STAGE_PLANNED)
      await harness.service.finish()
      expect((await harness.service.loadState())?.stage).toBe(STAGE_FINISHED)
      expect(harness.state.localBranchExists).toBe(false)
      expect(harness.state.commands.some((command) => command.command === "gh")).toBe(false)
    } finally {
      harness.cleanup()
    }
  })

  test("uses the local base branch for local forge tasks with an origin remote", async () => {
    const harness = createHarness({
      task: { forge: FORGE_LOCAL },
      remoteUrl: TEST_GITHUB_URL,
    })
    try {
      await startLocalTask(harness)
      const worktreeAdd = harness.state.commands.find(
        (command) =>
          command.command === "git" &&
          command.args[0] === "worktree" &&
          command.args[1] === "add",
      )
      expect(worktreeAdd?.args[worktreeAdd.args.length - 1]).toBe("main")
      expect(harness.state.commands.some((command) => command.args[0] === "fetch")).toBe(false)
      await harness.service.plan({ plan: "Local plan" })
      await harness.service.openPullRequest({ title: "Local change", body: "Body" })
      await harness.service.review(
        { verdict: VERDICT_APPROVE },
        { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
      )
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      const diffs = harness.state.commands.filter(
        (command) => command.command === "git" && command.args.includes("--name-status"),
      )
      expect(diffs[diffs.length - 1]?.args).toContain("main...HEAD")
      expect(harness.state.commands.some((command) => command.args[0] === "fetch")).toBe(false)
    } finally {
      harness.cleanup()
    }
  })
})

describe("task service validation", () => {
  test("rejects a closed issue and an invalid local task without a branch", async () => {
    const closed = createHarness()
    try {
      closed.state.issueState = "CLOSED"
      await expect(startTask(closed)).rejects.toThrow(/expected an open issue/)
    } finally {
      closed.cleanup()
    }
    const local = createHarness({ task: { forge: FORGE_LOCAL } })
    try {
      await expect(
        local.service.start(
          { issue: "local", repos: [local.sourceRepo] },
          { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
        ),
      ).rejects.toThrow(/branch is required/)
    } finally {
      local.cleanup()
    }
  })

  test("rejects dirty or empty worktrees before opening a pull request", async () => {
    const harness = await createPlannedHarness()
    try {
      harness.state.dirty = true
      await expect(
        harness.service.openPullRequest({ title: "Title", body: "Body" }),
      ).rejects.toThrow(/uncommitted changes/)
      harness.state.dirty = false
      harness.state.diff = { nameStatus: "", numstat: "", unified: "" }
      await expect(
        harness.service.openPullRequest({ title: "Title", body: "Body" }),
      ).rejects.toThrow(/no changes between base and HEAD/)
    } finally {
      harness.cleanup()
    }
  })

  test("rejects same-family and incomplete reviews", async () => {
    const sameFamily = await createReviewingHarness({
      reviewers: {
        agents: {
          [TEST_IMPLEMENTER_AGENT]: TEST_FAMILY_A,
          [TEST_REVIEWER_AGENT]: TEST_FAMILY_A,
        },
      },
    })
    try {
      await expectFamilyRejection(sameFamily.service)
      await expect(
        sameFamily.service.review(
          { verdict: VERDICT_CHANGES },
          { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
        ),
      ).rejects.toThrow(/needs findings/)
    } finally {
      sameFamily.cleanup()
    }
    const sessionFamily = await createReviewingHarness({
      reviewers: {
        agents: { [TEST_IMPLEMENTER_AGENT]: TEST_FAMILY_A },
      },
      getSessionFamily: () => TEST_FAMILY_A,
    })
    try {
      await expectFamilyRejection(sessionFamily.service)
    } finally {
      sessionFamily.cleanup()
    }
  })
})

describe("task service merge preflight", () => {
  test("refuses merge before approval", async () => {
    const harness = await createReviewingHarness()
    try {
      await expect(harness.service.merge()).rejects.toThrow(/approved review is required/)
      expect(harness.state.prState).toBe("OPEN")
    } finally {
      harness.cleanup()
    }
  })

  test("refuses CI failures, labels, body mistakes, protected paths, and head mismatch", async () => {
    const harness = await createApprovedHarness()
    try {
      harness.state.checks = [{ name: "ci", state: "FAILURE" }]
      await expect(harness.service.merge()).rejects.toThrow(/CI not green/)
      harness.state.checks = [{ name: "ci", state: "SUCCESS" }]

      harness.state.prLabels = ["needs-human"]
      await expect(harness.service.merge()).rejects.toThrow(/pull request has label needs-human/)
      harness.state.prLabels = []

      const body = harness.state.prBody
      harness.state.prBody = "Body without marker"
      await expect(harness.service.merge()).rejects.toThrow(/needs exactly one line/)
      harness.state.prBody = body

      harness.state.diff = {
        nameStatus: "M\tAGENTS.md\n",
        numstat: "1\t0\tAGENTS.md\n",
        unified: "",
      }
      await expect(harness.service.merge()).rejects.toThrow(/protected path: AGENTS.md/)
      harness.state.diff = {
        nameStatus: "M\tsrc/app.ts\n",
        numstat: "3\t1\tsrc/app.ts\n",
        unified: "",
      }

      harness.state.headSHA = TEST_SHA_B
      await expect(harness.service.merge()).rejects.toThrow(/local HEAD .* differs/)
      harness.state.headSHA = TEST_SHA_A
      expect(harness.state.prState).toBe("OPEN")
    } finally {
      harness.cleanup()
    }
  })

  test("invalidates approval when the remote head changes before merge", async () => {
    const harness = await createApprovedHarness()
    try {
      harness.state.prHeadSHA = TEST_SHA_B
      await expect(harness.service.merge()).rejects.toThrow(/approved review is required/)
      const state = await harness.service.loadState()
      expect(state?.stage).toBe(STAGE_REVIEWING)
      expect(state?.pullRequests[0]?.review).toBeUndefined()
      expect(state?.pullRequests[0]?.headSHA).toBe(TEST_SHA_B)
    } finally {
      harness.cleanup()
    }
  })

  test("diffs against the pull request's actual base branch", async () => {
    const harness = await createApprovedHarness()
    try {
      harness.state.prBaseBranch = TEST_RELEASE_BRANCH
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      const diffs = harness.state.commands.filter(
        (command) => command.command === "git" && command.args.includes("--name-status"),
      )
      expect(diffs[diffs.length - 1]?.args).toContain(`origin/${TEST_RELEASE_BRANCH}...HEAD`)
    } finally {
      harness.cleanup()
    }
  })

  test("refuses a pull request without a valid base branch", async () => {
    const harness = await createApprovedHarness()
    try {
      harness.state.prBaseBranch = ""
      await expect(harness.service.merge()).rejects.toThrow(/invalid base branch: missing/)
      expect(harness.state.prState).toBe("OPEN")
    } finally {
      harness.cleanup()
    }
  })

  test("refuses a closed issue or a needs-human issue label", async () => {
    const closed = await createApprovedHarness()
    try {
      closed.state.issueState = "CLOSED"
      await expect(closed.service.merge()).rejects.toThrow(/task issue .* is closed/)
    } finally {
      closed.cleanup()
    }
    const labeled = await createApprovedHarness()
    try {
      labeled.state.issueLabels = ["needs-human"]
      await expect(labeled.service.merge()).rejects.toThrow(/task issue has label needs-human/)
    } finally {
      labeled.cleanup()
    }
  })
})

describe("task service finish", () => {
  test("preserves a branch when finish runs without a pull request", async () => {
    const harness = await createPlannedHarness()
    try {
      harness.state.localBranchExists = true
      const summary = await harness.service.finish()
      expect(summary).toContain("Preserved local branches with unmerged commits")
      expect(harness.state.localBranchExists).toBe(true)
      expect((await harness.service.loadState())?.stage).toBe(STAGE_FINISHED)
    } finally {
      harness.cleanup()
    }
  })

  test("preserves a branch when commits arrive after a merged pull request", async () => {
    const harness = await createApprovedHarness()
    try {
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      harness.state.localBranchExists = true
      harness.state.headSHA = TEST_SHA_B
      const summary = await harness.service.finish()
      expect(summary).toContain("Preserved local branches with unmerged commits")
      expect(harness.state.localBranchExists).toBe(true)
      expect(
        harness.state.commands.some(
          (command) => command.command === "git" && command.args[0] === "branch" && command.args[1] === "-D",
        ),
      ).toBe(false)
    } finally {
      harness.cleanup()
    }
  })

  test("refuses dirty worktrees unless cleanup is relaxed", async () => {
    const strict = await createApprovedHarness()
    try {
      await strict.service.merge()
      strict.state.dirty = true
      await expect(strict.service.finish()).rejects.toThrow(/uncommitted changes/)
      strict.state.dirty = false
      expect((await strict.service.status()).length).toBeGreaterThan(0)
    } finally {
      strict.cleanup()
    }
    const relaxed = await createApprovedHarness({ task: { requireCleanFinish: false } })
    try {
      await relaxed.service.merge()
      relaxed.state.dirty = true
      const summary = await relaxed.service.finish()
      expect(summary).toContain("Left behind dirty worktrees")
      expect((await relaxed.service.loadState())?.stage).toBe(STAGE_FINISHED)
    } finally {
      relaxed.cleanup()
    }
  })
})
