import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CommandResult, CommandRunner } from "../src/command"
import {
  ARG_RAW_FIELD,
  FLAG_PAGINATE,
  FORGE_API,
  FORGE_API_USER_ENDPOINT,
  FORGE_GITHUB,
  FORGE_LOCAL,
  GITHUB_API_BODY_FIELD_PREFIX,
  HTTP_METHOD_PATCH,
  ISSUE_REF_PREFIX,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TASK_STATE_COMMENT_MARKER,
  TODO_ACTION_ADD,
  TODO_ACTION_UPDATE,
  TODO_KIND_STUB,
  TODO_STATUS_DONE,
  TOOL_NAMES,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../src/constants"
import { parseOptions } from "../src/options"
import { TaskService } from "../src/task/service"
import { parseStateComment } from "../src/task/state-comment"
import { TaskStore, type KeyValueStorage } from "../src/task/store"
import {
  TEST_BOT_AUTHOR,
  TEST_BRANCH,
  TEST_FAMILY_A,
  TEST_FAMILY_B,
  TEST_GITHUB_URL,
  TEST_IMPLEMENTER_AGENT,
  TEST_ISSUE_URL,
  TEST_OTHER_AUTHOR,
  TEST_OTHER_TASK_REF,
  TEST_RELEASE_BRANCH,
  TEST_REPO_LABEL,
  TEST_REVIEWER_AGENT,
  TEST_SESSION_ID,
  TEST_SHA_A,
  TEST_SHA_B,
  TEST_TEMP_PREFIX,
  TEST_TODO_ID_1,
} from "./constants"
import { fail, ok, type RecordedCommand } from "./helpers"

interface DiffFixture {
  nameStatus: string
  numstat: string
  unified: string
}

interface FakeIssueComment {
  id: number
  author: string
  body: string
}

interface FakeIssueRecord {
  state: string
  title: string
  labels: string[]
  body: string
  author: string
}

interface FakeForgeState {
  issueState: string
  issueTitle: string
  issueLabels: string[]
  issueBody: string
  issueAuthor: string
  extraIssues: Record<string, FakeIssueRecord>
  nextIssueNumber: number
  createdIssues: Array<{ ref: string; title: string; body: string; labels: string[] }>
  closedIssues: Array<{ target: string; comment?: string }>
  failIssueView?: boolean
  failIssueComment?: boolean
  failIssueClose?: boolean
  failIssueCloseTarget?: string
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
  nextCommentId: number
  issueCommentRecords: FakeIssueComment[]
  issueComments: string[]
  prComments: string[]
  commands: RecordedCommand[]
}

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, unknown>()
  failNextSet?: Error

  async get(key: string): Promise<unknown> {
    return this.values.get(key)
  }

  async set(key: string, value: unknown): Promise<void> {
    if (this.failNextSet) {
      const error = this.failNextSet
      this.failNextSet = undefined
      throw error
    }
    this.values.set(key, value)
  }
}

function buildFakeForge(
  sourceRepo: string,
  remoteUrl: string | undefined,
  state: FakeForgeState,
): CommandRunner {
  return async (command, args, options) => {
    state.commands.push({ command, args, cwd: options?.cwd })
    if (command === "git") return handleGit(sourceRepo, remoteUrl, state, args, options?.cwd)
    if (command === "gh" || command === "gt") return handleGithub(args, state, command)
    return fail(`unexpected command ${command}`)
  }
}

function handleGit(
  sourceRepo: string,
  remoteUrl: string | undefined,
  state: FakeForgeState,
  args: readonly string[],
  cwd?: string,
): CommandResult {
  if (args[0] === "rev-parse" && args[1] === "--show-toplevel") {
    const repo = cwd && !cwd.startsWith(sourceRepo) && existsSync(cwd) ? cwd : sourceRepo
    return ok(`${repo}\n`)
  }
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

function findExtraIssueKey(
  extraIssues: Record<string, FakeIssueRecord>,
  target: string,
  cli: string,
): string | undefined {
  const forgePrefix = cli === "gt" ? "gitea:" : "github:"
  const keys = Object.keys(extraIssues)
  const matchesTarget = (rawRef: string) => {
    const num = rawRef.split("#")[1]
    return target === rawRef || target.endsWith(`/issues/${num}`)
  }
  const forgeSpecific = keys.find(
    (key) => key.startsWith(forgePrefix) && matchesTarget(key.slice(forgePrefix.length)),
  )
  if (forgeSpecific) return forgeSpecific
  return keys.find((key) => !key.includes(":") && matchesTarget(key))
}

function handleGithub(args: readonly string[], state: FakeForgeState, cli = "gh"): CommandResult {
  if (args[0] === FORGE_API && args[1] === FORGE_API_USER_ENDPOINT) {
    return ok(JSON.stringify({ login: TEST_BOT_AUTHOR }))
  }
  if (args[0] === FORGE_API && args[1] === FLAG_PAGINATE) {
    const endpoint = args[3] ?? ""
    const records = endpoint.includes("/issues/42/") ? state.issueCommentRecords : []
    return ok(
      JSON.stringify([
        records.map((entry) => ({
          id: entry.id,
          user: { login: entry.author },
          body: entry.body,
        })),
      ]),
    )
  }
  if (args[0] === FORGE_API && args[2] === HTTP_METHOD_PATCH) {
    const id = Number((args[3] ?? "").split("/").pop())
    const fieldIndex = args.indexOf(ARG_RAW_FIELD)
    const rawField = fieldIndex >= 0 ? (args[fieldIndex + 1] ?? "") : ""
    const body = rawField.startsWith(GITHUB_API_BODY_FIELD_PREFIX)
      ? rawField.slice(GITHUB_API_BODY_FIELD_PREFIX.length)
      : rawField
    const target = state.issueCommentRecords.find((entry) => entry.id === id)
    if (!target) return fail(`comment ${id} not found`)
    target.body = body
    state.issueComments = state.issueCommentRecords.map((entry) => entry.body)
    return ok(JSON.stringify({ id: target.id }))
  }
  if (args[0] === "issue" && args[1] === "create") {
    const titleIndex = args.indexOf("--title")
    const bodyIndex = args.indexOf("--body")
    const title = titleIndex >= 0 ? (args[titleIndex + 1] ?? "") : ""
    const body = bodyIndex >= 0 ? (args[bodyIndex + 1] ?? "") : ""
    const labels: string[] = []
    for (let index = 0; index < args.length; index += 1) {
      if (args[index] === "--label" && args[index + 1]) labels.push(args[index + 1]!)
    }
    const number = state.nextIssueNumber++
    const ref = `${TEST_REPO_LABEL}#${number}`
    const url = `https://github.com/${TEST_REPO_LABEL}/issues/${number}`
    state.createdIssues.push({ ref, title, body, labels })
    state.extraIssues[ref] = {
      state: "OPEN",
      title,
      labels,
      body,
      author: TEST_BOT_AUTHOR,
    }
    return ok(`${url}\n`)
  }
  if (args[0] === "issue" && args[1] === "view") {
    if (state.failIssueView) return fail("network down")
    const target = args[2] ?? ""
    const matchedKey = findExtraIssueKey(state.extraIssues, target, cli)
    const record = matchedKey ? state.extraIssues[matchedKey] : undefined
    if (record) {
      return ok(
        JSON.stringify({
          state: record.state,
          title: record.title,
          labels: record.labels,
          body: record.body,
          author: { login: record.author },
        }),
      )
    }
    return ok(
      JSON.stringify({
        state: state.issueState,
        title: state.issueTitle,
        labels: state.issueLabels,
        body: state.issueBody,
        author: { login: state.issueAuthor },
      }),
    )
  }
  if (args[0] === "issue" && args[1] === "comment") {
    if (state.failIssueComment) return fail("comment failed")
    const bodyIndex = args.indexOf("--body")
    const body = bodyIndex >= 0 ? (args[bodyIndex + 1] ?? "") : ""
    if ((args[2] ?? "").includes("42")) {
      state.issueCommentRecords.push({ id: state.nextCommentId++, author: TEST_BOT_AUTHOR, body })
      state.issueComments = state.issueCommentRecords.map((entry) => entry.body)
    }
    return ok("")
  }
  if (args[0] === "issue" && args[1] === "close") {
    const target = args[2] ?? ""
    if (state.failIssueClose || (state.failIssueCloseTarget && target.includes(state.failIssueCloseTarget))) {
      return fail("close failed")
    }
    const commentIndex = args.indexOf("--comment")
    state.closedIssues.push({
      target,
      comment: commentIndex >= 0 ? args[commentIndex + 1] : undefined,
    })
    const matchedKey = findExtraIssueKey(state.extraIssues, target, cli)
    if (matchedKey) {
      state.extraIssues[matchedKey]!.state = "CLOSED"
    } else {
      state.issueState = "CLOSED"
    }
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
  getParentSessionID?: (sessionID: string) => Promise<string | undefined>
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
    issueBody: "Ship widget\n\n- [ ] Build widget",
    issueAuthor: "owner",
    extraIssues: {},
    nextIssueNumber: 90,
    createdIssues: [],
    closedIssues: [],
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
    nextCommentId: 100,
    issueCommentRecords: [],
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
  const storage = new MemoryStorage()
  const store = new TaskStore(storage)
  const compactionCalls: string[] = []
  const service = new TaskService({
    options,
    runner: buildFakeForge(sourceRepo, remoteUrl, state),
    store,
    workspaceRoot: root,
    getSessionFamily: input.getSessionFamily,
    getParentSessionID: input.getParentSessionID,
    compactSession: async (sessionID) => {
      compactionCalls.push(sessionID)
    },
    now: () => "2026-01-02T03:04:05.000Z",
  })
  return {
    root,
    sourceRepo,
    state,
    storage,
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

async function openAndReview(
  harness: ReturnType<typeof createHarness>,
  plan: string,
  sessionID = TEST_SESSION_ID,
  todoIds?: string[],
): Promise<void> {
  await harness.service.plan({ plan }, { sessionID })
  const state = await harness.service.loadState(sessionID)
  const resolvedTodoIds =
    todoIds ?? (state?.todos && state.todos.length > 0 ? [state.todos[0]!.id] : undefined)
  await harness.service.openPullRequest(
    { title: "Add widget", body: "Implements widget", ...(resolvedTodoIds ? { todoIds: resolvedTodoIds } : {}) },
    { sessionID },
  )
}

async function createPlannedHarness(): Promise<ReturnType<typeof createHarness>> {
  const harness = createHarness()
  await startTask(harness)
  await harness.service.plan({ plan: "Plan" }, { sessionID: TEST_SESSION_ID })
  return harness
}

async function createReviewingHarness(input: HarnessInput = {}) {
  const harness = createHarness(input)
  await startTask(harness)
  await openAndReview(harness, "Do the work")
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

async function mergeAndMarkChecklistDone(
  harness: ReturnType<typeof createHarness>,
): Promise<void> {
  await harness.service.merge({ sessionID: TEST_SESSION_ID })
  harness.state.issueBody = "Ship widget\n\n- [x] Build widget"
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
      expect(await h.service.status({ sessionID: TEST_SESSION_ID })).toContain("No active task")
      await startTask(h)
      const started = await h.service.loadState(TEST_SESSION_ID)
      expect(started?.stage).toBe(STAGE_STARTED)
      expect(started?.worktrees).toEqual([])
      expect(started?.todos?.map((todo) => todo.title)).toEqual(["Build widget"])
      expect(started?.issueSnapshot?.body).toBe("Ship widget\n\n- [ ] Build widget")
      expect(started?.issueSnapshot?.author).toBe("owner")
      await expect(startTask(h)).rejects.toThrow(/still active/)
      await h.service.plan({ plan: "Do the work" }, { sessionID: TEST_SESSION_ID })
      const planned = await h.service.loadState(TEST_SESSION_ID)
      expect(planned?.stage).toBe(STAGE_PLANNED)
      expect(planned?.plan).toBe("Do the work")
      expect(h.state.issueComments).toContain("Auto-Plan\n\nDo the work")
      expect(
        h.state.issueCommentRecords.filter((entry) => entry.body.startsWith(TASK_STATE_COMMENT_MARKER)),
      ).toHaveLength(1)
      expect(planned?.worktrees[0]?.path).toBe(
        join(h.root, ".worktrees", TEST_BRANCH, "widget"),
      )
      expect(existsSync(planned!.worktrees[0]!.path)).toBe(true)
      await h.service.openPullRequest(
        { title: "Add widget", body: "Implements widget", todoIds: [TEST_TODO_ID_1] },
        { sessionID: TEST_SESSION_ID },
      )
      const reviewing = await h.service.loadState(TEST_SESSION_ID)
      expect(reviewing?.stage).toBe(STAGE_REVIEWING)
      expect(reviewing?.pullRequests[0]).toMatchObject({
        number: 7,
        url: `https://github.com/${TEST_REPO_LABEL}/pull/7`,
        headSHA: TEST_SHA_A,
        state: "open",
      })
      expect(h.state.prBody).toContain("Auto-Task: acme/widget#42")
      const reviewSummary = await h.service.review(
        { verdict: VERDICT_APPROVE, findings: "Looks good" },
        { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
      )
      expect(reviewSummary).toContain("Issue snapshot:")
      expect(reviewSummary).toContain("- [ ] Build widget")
      expect(h.state.prComments[0]).toStartWith(`Auto-Review: ${TEST_SHA_A}`)
      expect(h.state.prComments[0]).toEndWith("VERDICT: APPROVE")
      expect((await h.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_APPROVED)
      expect(h.state.commands.some((c) => c.command === "git" && c.args[0] === "push")).toBe(true)
      expect(
        h.state.commands.some(
          (c) => c.command === "gh" && c.args[0] === "pr" && c.args[1] === "merge",
        ),
      ).toBe(false)

      h.state.localBranchExists = true
      const merged = await h.service.merge({ sessionID: TEST_SESSION_ID })
      expect(merged).toContain("Stage: planned")
      expect(h.compactionCalls).toEqual([TEST_SESSION_ID])
      expect((await h.service.loadState(TEST_SESSION_ID))?.pullRequests[0]?.state).toBe("merged")
      expect(h.state.prState).toBe("MERGED")
      h.state.issueBody = "Ship widget\n\n- [x] Build widget"
      const finish = await h.service.finish({ sessionID: TEST_SESSION_ID })
      expect(finish).toContain("Stage: finished")
      expect((await h.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_FINISHED)
      expect(h.state.issueState).toBe("CLOSED")
      expect(h.state.closedIssues).toHaveLength(1)
      expect(h.state.localBranchExists).toBe(false)
      expect(existsSync(join(h.root, ".worktrees", TEST_BRANCH, "widget"))).toBe(false)
      expect(await h.service.status({ sessionID: TEST_SESSION_ID })).toContain(
        fullToolName(TOOL_NAMES.taskStart),
      )
    } finally {
      harness.cleanup()
    }
  })

  test("requests compaction after merge unless both autoCompact and deterministicTruncation are disabled", async () => {
    const enabled = await createApprovedHarness({ task: { autoCompact: true } })
    try {
      await enabled.service.merge({ sessionID: TEST_SESSION_ID })
      expect(enabled.compactionCalls).toEqual([TEST_SESSION_ID])
    } finally {
      enabled.cleanup()
    }
    const disabled = await createApprovedHarness({
      task: { autoCompact: false, deterministicTruncation: false },
    })
    try {
      await disabled.service.merge({ sessionID: TEST_SESSION_ID })
      expect(disabled.compactionCalls).toEqual([])
    } finally {
      disabled.cleanup()
    }
  })

  test("runs the local forge flow without GitHub commands", async () => {
    const harness = createHarness({ task: { forge: FORGE_LOCAL } })
    try {
      await startLocalTask(harness)
      expect((await harness.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_STARTED)
      await openAndReview(harness, "Local plan")
      const reviewing = await harness.service.loadState(TEST_SESSION_ID)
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
      expect((await harness.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_PLANNED)
      await harness.service.finish({ sessionID: TEST_SESSION_ID })
      expect((await harness.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_FINISHED)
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
      expect(harness.state.commands.some((command) => command.args[0] === "worktree")).toBe(false)
      await openAndReview(harness, "Local plan")
      const worktreeAdd = harness.state.commands.find(
        (command) =>
          command.command === "git" &&
          command.args[0] === "worktree" &&
          command.args[1] === "add",
      )
      expect(worktreeAdd?.args[worktreeAdd.args.length - 1]).toBe("main")
      expect(harness.state.commands.some((command) => command.args[0] === "fetch")).toBe(false)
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
        harness.service.openPullRequest({ title: "Title", body: "Body" }, { sessionID: TEST_SESSION_ID }),
      ).rejects.toThrow(/uncommitted changes/)
      harness.state.dirty = false
      harness.state.diff = { nameStatus: "", numstat: "", unified: "" }
      await expect(
        harness.service.openPullRequest({ title: "Title", body: "Body" }, { sessionID: TEST_SESSION_ID }),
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
    const staleConfig = await createReviewingHarness({
      reviewers: {
        agents: {
          [TEST_IMPLEMENTER_AGENT]: TEST_FAMILY_A,
          [TEST_REVIEWER_AGENT]: TEST_FAMILY_B,
        },
      },
      getSessionFamily: () => TEST_FAMILY_A,
    })
    try {
      await expectFamilyRejection(staleConfig.service)
    } finally {
      staleConfig.cleanup()
    }
    const unknownFamily = await createReviewingHarness({
      reviewers: { agents: {} },
      getSessionFamily: () => undefined,
    })
    try {
      await expect(
        unknownFamily.service.review(
          { verdict: VERDICT_APPROVE },
          { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
        ),
      ).rejects.toThrow(/cannot verify reviewer independence/)
    } finally {
      unknownFamily.cleanup()
    }
  })
})

describe("task service merge preflight", () => {
  test("refuses merge before approval", async () => {
    const harness = await createReviewingHarness()
    try {
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /approved review is required/,
      )
      expect(harness.state.prState).toBe("OPEN")
    } finally {
      harness.cleanup()
    }
  })

  test("refuses CI failures, labels, body mistakes, protected paths, and head mismatch", async () => {
    const harness = await createApprovedHarness()
    try {
      harness.state.checks = [{ name: "ci", state: "FAILURE" }]
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(/CI not green/)
      harness.state.checks = [{ name: "ci", state: "SUCCESS" }]

      harness.state.prLabels = ["needs-human"]
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /pull request has label needs-human/,
      )
      harness.state.prLabels = []

      const body = harness.state.prBody
      harness.state.prBody = "Body without marker"
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /needs exactly one line/,
      )
      harness.state.prBody = body

      harness.state.diff = {
        nameStatus: "M\tAGENTS.md\n",
        numstat: "1\t0\tAGENTS.md\n",
        unified: "",
      }
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /protected path: AGENTS.md/,
      )
      harness.state.diff = {
        nameStatus: "M\tsrc/app.ts\n",
        numstat: "3\t1\tsrc/app.ts\n",
        unified: "",
      }

      harness.state.headSHA = TEST_SHA_B
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /local HEAD .* differs/,
      )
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
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /approved review is required/,
      )
      const state = await harness.service.loadState(TEST_SESSION_ID)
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
      await expect(harness.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /invalid base branch: missing/,
      )
      expect(harness.state.prState).toBe("OPEN")
    } finally {
      harness.cleanup()
    }
  })

  test("refuses a closed issue or a needs-human issue label", async () => {
    const closed = await createApprovedHarness()
    try {
      closed.state.issueState = "CLOSED"
      await expect(closed.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /task issue .* is closed/,
      )
    } finally {
      closed.cleanup()
    }
    const labeled = await createApprovedHarness()
    try {
      labeled.state.issueLabels = ["needs-human"]
      await expect(labeled.service.merge({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /task issue has label needs-human/,
      )
    } finally {
      labeled.cleanup()
    }
  })
})

async function finishWithChecklistDone(harness: ReturnType<typeof createHarness>): Promise<string> {
  harness.state.issueBody = "Ship widget\n\n- [x] Build widget"
  return harness.service.finish({ sessionID: TEST_SESSION_ID })
}

async function expectPreservedBranchFinish(harness: ReturnType<typeof createHarness>): Promise<void> {
  harness.state.localBranchExists = true
  const summary = await finishWithChecklistDone(harness)
  expect(summary).toContain("Preserved local branches with unmerged commits")
  expect(harness.state.localBranchExists).toBe(true)
}

describe("task service finish", () => {
  test("preserves a branch when finish runs without a pull request", async () => {
    const harness = await createPlannedHarness()
    try {
      await harness.service.todo(
        { action: TODO_ACTION_UPDATE, id: TEST_TODO_ID_1, status: TODO_STATUS_DONE, evidence: "Completed locally" },
        { sessionID: TEST_SESSION_ID },
      )
      await expectPreservedBranchFinish(harness)
      expect((await harness.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_FINISHED)
    } finally {
      harness.cleanup()
    }
  })

  test("preserves a branch when commits arrive after a merged pull request", async () => {
    const harness = await createApprovedHarness()
    try {
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      harness.state.headSHA = TEST_SHA_B
      await expectPreservedBranchFinish(harness)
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
      await mergeAndMarkChecklistDone(strict)
      strict.state.dirty = true
      await expect(strict.service.finish({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /uncommitted changes/,
      )
      strict.state.dirty = false
      expect((await strict.service.status({ sessionID: TEST_SESSION_ID })).length).toBeGreaterThan(0)
    } finally {
      strict.cleanup()
    }
    const relaxed = await createApprovedHarness({ task: { requireCleanFinish: false } })
    try {
      await mergeAndMarkChecklistDone(relaxed)
      relaxed.state.dirty = true
      const summary = await relaxed.service.finish({ sessionID: TEST_SESSION_ID })
      expect(summary).toContain("Left behind dirty worktrees")
      expect((await relaxed.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_FINISHED)
    } finally {
      relaxed.cleanup()
    }
  })

  test("refuses finish while checklist items remain unchecked or are dropped from snapshot", async () => {
    const harness = await createApprovedHarness()
    try {
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      await expect(harness.service.finish({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /unchecked checklist items: Build widget/,
      )
      harness.state.issueBody = "Ship widget\n\n(moved out of scope)"
      await expect(harness.service.finish({ sessionID: TEST_SESSION_ID })).rejects.toThrow(
        /dropped checklist items from the initial snapshot: Build widget/,
      )
    } finally {
      harness.cleanup()
    }
  })
})

describe("task service session isolation", () => {
  test("keeps concurrent sessions separate and lets child sessions review parent tasks", async () => {
    const harness = createHarness({
      getParentSessionID: async (id) => (id === "child-reviewer" ? TEST_SESSION_ID : undefined),
    })
    try {
      await startTask(harness)
      await openAndReview(harness, "Plan A")

      await harness.service.start(
        { issue: TEST_OTHER_TASK_REF, branch: "99-second-task", repos: [harness.sourceRepo] },
        { sessionID: "other-session", agent: TEST_IMPLEMENTER_AGENT },
      )
      expect((await harness.service.loadState(TEST_SESSION_ID))?.branch).toBe(TEST_BRANCH)
      expect((await harness.service.loadState("other-session"))?.branch).toBe("99-second-task")

      harness.state.issueBody = "Ship widget\n\n- [ ] Dropped"
      const statusBefore = await harness.service.status({ sessionID: "child-reviewer" })
      expect(statusBefore).toContain("Spec drift: WARNING")
      expect(statusBefore).toContain("Removed checklist items: Build widget")
      const summary = await harness.service.review(
        { verdict: VERDICT_APPROVE, findings: "Checked" },
        { sessionID: "child-reviewer", agent: TEST_REVIEWER_AGENT },
      )
      expect(summary).toContain("Spec drift: WARNING")
      expect(summary).toContain("Removed checklist items: Build widget")
      expect((await harness.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_APPROVED)
      expect((await harness.service.loadState("other-session"))?.stage).toBe(STAGE_STARTED)
    } finally {
      harness.cleanup()
    }
  })

  test("does not post review or persist approval when live issue read fails", async () => {
    const harness = await createReviewingHarness()
    try {
      harness.state.failIssueView = true
      await expect(
        harness.service.review(
          { verdict: VERDICT_APPROVE, findings: "Checked" },
          { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
        ),
      ).rejects.toThrow(/network down/)
      expect(harness.state.prComments).toEqual([])
      expect((await harness.service.loadState(TEST_SESSION_ID))?.stage).toBe(STAGE_REVIEWING)
    } finally {
      harness.cleanup()
    }
  })

  test("enforces discussion mode, stub-PR gate, todos, notes, checkpoint, and manual mode", async () => {
    const harness = createHarness({ task: { requirePlan: false } })
    try {
      await harness.service.start(
        { issue: TEST_ISSUE_URL, repos: [harness.sourceRepo] },
        { sessionID: TEST_SESSION_ID, agent: "plan" },
      )
      const discussed = await harness.service.loadState(TEST_SESSION_ID)
      expect(discussed?.stage).toBe(STAGE_STARTED)
      expect(discussed?.worktrees).toEqual([])
      await harness.service.note({ note: "Agreed on design" }, { sessionID: TEST_SESSION_ID, agent: "plan" })
      await harness.service.checkpoint(
        { note: "Pre-build checkpoint" },
        { sessionID: TEST_SESSION_ID, agent: "plan" },
      )
      expect(harness.compactionCalls).toEqual([TEST_SESSION_ID])
      await expect(
        harness.service.plan({ plan: "Blocked" }, { sessionID: TEST_SESSION_ID, agent: "plan" }),
      ).rejects.toThrow(/discussion mode/)

      await harness.service.plan(
        {
          plan: "Stubs first, then impl",
          repos: [harness.sourceRepo],
          todos: [{ title: "Merge API stubs", kind: TODO_KIND_STUB }, "Implement service"],
        },
        { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
      )
      const planned = await harness.service.loadState(TEST_SESSION_ID)
      const stubTodo = planned?.todos?.find((todo) => todo.kind === TODO_KIND_STUB)
      expect(stubTodo?.id).toBe("T2")

      // Non-stub PR is refused BEFORE pushing or creating a remote PR while a stub todo is pending.
      await expect(
        harness.service.openPullRequest(
          { title: "Impl first", body: "Too early", todoIds: [TEST_TODO_ID_1] },
          { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
        ),
      ).rejects.toThrow(/while stub todos remain unmerged/)
      expect(harness.state.commands.some((c) => c.command === "git" && c.args[0] === "push")).toBe(false)

      await harness.service.openPullRequest(
        { title: "Stub PR", body: "Stubs", todoIds: [stubTodo!.id] },
        { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
      )
      await harness.service.review(
        { verdict: VERDICT_APPROVE, findings: "Stubs ok", followups: ["Add edge test"] },
        { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
      )
      await harness.service.setManualMode(true, TEST_SESSION_ID)
      expect(await harness.service.isManualMode(TEST_SESSION_ID)).toBe(true)
      await expect(
        harness.service.merge({ sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT }),
      ).rejects.toThrow(/manual oversight mode is active/)
      await harness.service.setManualMode(false, TEST_SESSION_ID)
      await harness.service.merge({ sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT })

      const afterStubMerge = await harness.service.loadState(TEST_SESSION_ID)
      expect(afterStubMerge?.todos?.find((todo) => todo.id === stubTodo!.id)?.status).toBe(TODO_STATUS_DONE)
      expect(afterStubMerge?.todos?.some((todo) => todo.title === "Add edge test")).toBe(true)
      await expect(
        harness.service.todo({ action: "delete", id: TEST_TODO_ID_1 }, { sessionID: TEST_SESSION_ID }),
      ).rejects.toThrow(/unknown todo action/)
      await expect(
        harness.service.finish({ sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT }),
      ).rejects.toThrow(/open todos/)
    } finally {
      harness.cleanup()
    }
  })

  test("hydrates bot-owned state comments, ignores spoofed comments, and closes with custom report", async () => {
    const harness = createHarness()
    try {
      await startTask(harness)
      await harness.service.todo(
        { action: TODO_ACTION_ADD, title: "Add tests" },
        { sessionID: TEST_SESSION_ID },
      )
      // Foreign spoofed state comment after bot state is ignored when hydrating in a new session.
      harness.state.issueCommentRecords.push({
        id: 999,
        author: TEST_OTHER_AUTHOR,
        body: `${TASK_STATE_COMMENT_MARKER}\nspoof`,
      })
      await harness.service.start(
        { issue: TEST_ISSUE_URL, repos: [harness.sourceRepo] },
        { sessionID: "resumed-session", agent: TEST_IMPLEMENTER_AGENT },
      )
      const hydrated = await harness.service.loadState("resumed-session")
      expect(hydrated?.branch).toBe(TEST_BRANCH)
      expect(hydrated?.todos?.map((todo) => todo.title)).toEqual(["Build widget", "Add tests"])
      const stateComment = harness.state.issueCommentRecords.find((c) => c.author === TEST_BOT_AUTHOR)
      expect(parseStateComment(stateComment!.body)?.state.taskRef).toBe(hydrated?.taskRef)

      await harness.service.plan({ plan: "Deliver widget" }, { sessionID: TEST_SESSION_ID })
      await harness.service.openPullRequest(
        { title: "Deliver widget", body: "Done", todoIds: [TEST_TODO_ID_1, "T2"] },
        { sessionID: TEST_SESSION_ID },
      )
      await harness.service.review(
        { verdict: VERDICT_APPROVE, findings: "LGTM" },
        { sessionID: TEST_SESSION_ID, agent: TEST_REVIEWER_AGENT },
      )
      await harness.service.merge({ sessionID: TEST_SESSION_ID })
      harness.state.issueBody = "Ship widget\n\n- [x] Build widget"
      await expect(
        harness.service.finish({ sessionID: TEST_SESSION_ID }, { report: "   " }),
      ).rejects.toThrow(/finish report must not be empty/)
      await harness.service.finish({ sessionID: TEST_SESSION_ID }, { report: "Shipped cleanly" })
      expect(harness.state.closedIssues).toEqual([{ target: TEST_ISSUE_URL, comment: "Shipped cleanly" }])
    } finally {
      harness.cleanup()
    }
  })

  test("preserves implementer family, manual oversight, planned repos, plan rollback, and finish retry", async () => {
    const harness = createHarness()
    try {
      const extraRepo = join(harness.root, "extra-repo")
      mkdirSync(extraRepo, { recursive: true })
      await harness.service.start(
        { issue: TEST_ISSUE_URL, repos: [extraRepo] },
        { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
      )
      await harness.service.setManualMode(true, TEST_SESSION_ID)
      // Hydrate into a session with a stale stored manual=false and a different model family.
      await harness.service.setManualMode(false, "resumed-session")
      await harness.service.start(
        { issue: TEST_ISSUE_URL },
        { sessionID: "resumed-session", agent: TEST_REVIEWER_AGENT },
      )
      const resumed = await harness.service.loadState("resumed-session")
      expect(resumed?.implementerFamily).toBe(TEST_FAMILY_A)
      expect(resumed?.manualMode).toBe(true)
      expect(resumed?.plannedRepos).toEqual([extraRepo])

      // Plan failure rolls back newly created worktrees and local branches so retry succeeds.
      harness.state.failIssueComment = true
      harness.state.localBranchExists = true
      await expect(
        harness.service.plan({ plan: "Roll me back" }, { sessionID: "resumed-session" }),
      ).rejects.toThrow(/comment failed/)
      expect(existsSync(join(harness.root, ".worktrees", TEST_BRANCH, "extra-repo"))).toBe(false)
      expect(harness.state.localBranchExists).toBe(false)
      expect((await harness.service.loadState("resumed-session"))?.stage).toBe(STAGE_STARTED)

      // If local save fails AFTER remote state sync, worktrees remain on disk so a fresh session hydrates intact paths.
      harness.state.failIssueComment = false
      harness.storage.failNextSet = new Error("disk full")
      await expect(
        harness.service.plan({ plan: "Persisted repo plan" }, { sessionID: "resumed-session" }),
      ).rejects.toThrow(/disk full/)
      const expectedWorktree = join(harness.root, ".worktrees", TEST_BRANCH, "extra-repo")
      expect(existsSync(expectedWorktree)).toBe(true)
      await harness.service.start(
        { issue: TEST_ISSUE_URL },
        { sessionID: "after-plan-crash", agent: TEST_REVIEWER_AGENT },
      )
      const planned = await harness.service.loadState("after-plan-crash")
      expect(planned?.stage).toBe(STAGE_PLANNED)
      expect(planned?.worktrees[0]?.sourceRepo).toBe(extraRepo)
      expect(planned?.worktrees[0]?.path).toBe(expectedWorktree)
      expect(planned?.plannedRepos).toBeUndefined()

      await harness.service.openPullRequest(
        { title: "Widget PR", body: "Done", todoIds: [TEST_TODO_ID_1] },
        { sessionID: "after-plan-crash" },
      )
      // Original implementer still cannot approve their own PR after different-family hydration.
      await expect(
        harness.service.review(
          { verdict: VERDICT_APPROVE, findings: "Self" },
          { sessionID: "after-plan-crash", agent: TEST_IMPLEMENTER_AGENT },
        ),
      ).rejects.toThrow(/matches implementer family/)
      await harness.service.review(
        { verdict: VERDICT_APPROVE, findings: "Independent" },
        { sessionID: "after-plan-crash", agent: TEST_REVIEWER_AGENT },
      )
      // Hydrated manual mode refuses merge despite prior session's manual=false preference.
      await expect(harness.service.merge({ sessionID: "after-plan-crash" })).rejects.toThrow(
        /manual oversight mode is active/,
      )
      await harness.service.setManualMode(false, "after-plan-crash")
      await harness.service.merge({ sessionID: "after-plan-crash" })

      // Finish failure on closeIssue keeps BOTH local and remote state in planned so fresh hydration preserves history.
      harness.state.issueBody = "Ship widget\n\n- [x] Build widget"
      harness.state.failIssueClose = true
      await expect(harness.service.finish({ sessionID: "after-plan-crash" })).rejects.toThrow(/close failed/)
      expect((await harness.service.loadState("after-plan-crash"))?.stage).toBe(STAGE_PLANNED)
      await harness.service.start(
        { issue: TEST_ISSUE_URL },
        { sessionID: "after-close-fail", agent: TEST_IMPLEMENTER_AGENT },
      )
      const hydratedAfterCloseFail = await harness.service.loadState("after-close-fail")
      expect(hydratedAfterCloseFail?.stage).toBe(STAGE_PLANNED)
      expect(hydratedAfterCloseFail?.pullRequests).toHaveLength(1)
      expect(hydratedAfterCloseFail?.todos?.[0]?.status).toBe(TODO_STATUS_DONE)

      harness.state.failIssueClose = false
      await harness.service.finish({ sessionID: "after-close-fail" })
      expect((await harness.service.loadState("after-close-fail"))?.stage).toBe(STAGE_FINISHED)
    } finally {
      harness.cleanup()
    }
  })

  test("creates task issues via start(create) and surfaces recovery info on post-create failure", async () => {
    const harness = createHarness()
    try {
      const ctx = { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT }
      await expect(
        harness.service.start({ issue: TEST_ISSUE_URL, create: { title: "Dup", body: "Spec" } }, ctx),
      ).rejects.toThrow(/cannot combine create/)
      await expect(
        harness.service.start({ create: { title: "Bad branch", body: "Spec" }, branch: "bad..branch" }, ctx),
      ).rejects.toThrow(/invalid branch name/)
      expect(harness.state.createdIssues).toHaveLength(0)

      await harness.service.start(
        { create: { title: "Build search", body: "Scope\n\n- [ ] Add index", labels: ["feature"] }, repos: [harness.sourceRepo] },
        { sessionID: TEST_SESSION_ID, agent: "plan" },
      )
      expect(harness.state.createdIssues).toEqual([
        { ref: `${TEST_REPO_LABEL}#90`, title: "Build search", body: "Scope\n\n- [ ] Add index", labels: ["feature"] },
      ])
      const created = await harness.service.loadState(TEST_SESSION_ID)
      expect(created?.taskRef).toBe(`${TEST_REPO_LABEL}#90`)
      expect(created?.branch).toBe("90-build-search")
      expect(created?.worktrees).toHaveLength(0)
      expect(created?.todos?.map((todo) => todo.title)).toEqual(["Add index"])
      expect(created?.issueSnapshot?.author).toBe(TEST_BOT_AUTHOR)

      await harness.service.plan({ plan: "Build search plan" }, ctx)
      await harness.service.todo(
        { action: TODO_ACTION_UPDATE, id: TEST_TODO_ID_1, status: TODO_STATUS_DONE, evidence: "test pass" },
        { sessionID: TEST_SESSION_ID },
      )
      harness.state.extraIssues[`${TEST_REPO_LABEL}#90`]!.body = "Scope\n\n- [x] Add index"
      await harness.service.finish({ sessionID: TEST_SESSION_ID })
      expect(harness.state.closedIssues.map((entry) => entry.target)).toEqual([
        `https://github.com/${TEST_REPO_LABEL}/issues/90`,
      ])

      // Failure after createIssue surfaces the created issue ref so the caller can resume instead of duplicating.
      harness.state.failIssueView = true
      await expect(
        harness.service.start(
          { create: { title: "Retryable", body: "Spec" }, repos: [harness.sourceRepo] },
          { sessionID: "post-create-fail", agent: "plan" },
        ),
      ).rejects.toThrow(/created issue acme\/widget#91 .*resume with issue "acme\/widget#91"/)
      harness.state.failIssueView = false
      await harness.service.start(
        { issue: `${TEST_REPO_LABEL}#91`, repos: [harness.sourceRepo] },
        { sessionID: "post-create-fail", agent: "plan" },
      )
      expect((await harness.service.loadState("post-create-fail"))?.taskRef).toBe(`${TEST_REPO_LABEL}#91`)
    } finally {
      harness.cleanup()
    }
  })

  test("links multiple issues across forges, hydrates newly attached todos, and recovers partial close in a fresh session", async () => {
    const harness = createHarness({ task: { giteaHosts: ["gitea.example.test"] } })
    try {
      const secondaryRef = `${TEST_REPO_LABEL}#43`
      const giteaSameRefUrl = `https://gitea.example.test/${TEST_REPO_LABEL}/issues/42`
      const tertiaryRef = `${TEST_REPO_LABEL}#44`
      const makeIssue = (title: string, body: string): FakeIssueRecord => ({
        state: "OPEN", title, labels: [], body, author: TEST_OTHER_AUTHOR,
      })
      harness.state.extraIssues[secondaryRef] = makeIssue("Update docs", "Docs\n\n- [ ] Build widget\n- [ ] Document widget")
      harness.state.extraIssues[`gitea:${TEST_REPO_LABEL}#42`] = makeIssue("Gitea mirror", "Mirror\n\n- [ ] Sync mirror")
      harness.state.extraIssues[tertiaryRef] = makeIssue("Followup", "Extra\n\n- [ ] Build widget\n- [ ] Verify rollout")
      await expect(
        harness.service.start({ issues: [] }, { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT }),
      ).rejects.toThrow(/at least one issue reference/)

      // Same owner/repo#42 on GitHub and Gitea stay distinct instead of collapsing.
      await harness.service.start(
        { issues: [TEST_ISSUE_URL, secondaryRef, giteaSameRefUrl, TEST_ISSUE_URL], repos: [harness.sourceRepo] },
        { sessionID: TEST_SESSION_ID, agent: TEST_IMPLEMENTER_AGENT },
      )
      const started = await harness.service.loadState(TEST_SESSION_ID)
      expect(started?.taskRef).toBe(`${TEST_REPO_LABEL}#42`)
      expect(started?.relatedIssues?.map((i) => `${i.issueForge}:${i.taskRef}`)).toEqual([
        `github:${secondaryRef}`, `gitea:${TEST_REPO_LABEL}#42`,
      ])
      expect(started?.todos?.map((t) => t.title)).toEqual(["Build widget", "Document widget", "Sync mirror"])

      // Hydrating while attaching a new issue preserves existing todo IDs/statuses and seeds new items.
      await harness.service.todo(
        { action: TODO_ACTION_UPDATE, id: TEST_TODO_ID_1, status: TODO_STATUS_DONE, evidence: "checked" },
        { sessionID: TEST_SESSION_ID },
      )
      await harness.service.start(
        { issues: [TEST_ISSUE_URL, tertiaryRef], repos: [harness.sourceRepo] },
        { sessionID: "hydrated-multi", agent: TEST_IMPLEMENTER_AGENT },
      )
      const hydrated = await harness.service.loadState("hydrated-multi")
      expect(hydrated?.todos?.find((t) => t.id === TEST_TODO_ID_1)?.status).toBe(TODO_STATUS_DONE)
      expect(hydrated?.todos?.map((t) => `${t.id}:${t.title}`)).toEqual([
        "T1:Build widget", "T2:Document widget", "T3:Sync mirror", "T4:Verify rollout",
      ])

      harness.state.extraIssues[secondaryRef]!.body = "Docs edited\n\n- [ ] Build widget\n- [ ] Document widget"
      const statusText = await harness.service.status({ sessionID: "hydrated-multi" })
      expect(statusText).toContain(`Related issues: ${secondaryRef}`)
      expect(statusText).toContain(`### Related Issue: ${secondaryRef}`)
      expect(statusText).toContain("Spec drift:")

      await harness.service.plan({ plan: "Ship widget and docs" }, { sessionID: "hydrated-multi" })
      await harness.service.openPullRequest(
        { title: "Widget + docs", body: "Complete", todoIds: ["T2", "T3", "T4"] },
        { sessionID: "hydrated-multi" },
      )
      expect(harness.state.prBody).toContain(`Auto-Task: ${TEST_REPO_LABEL}#42`)
      expect(harness.state.prBody).toContain(`${ISSUE_REF_PREFIX}: ${secondaryRef}, ${tertiaryRef}`)

      await harness.service.review(
        { verdict: VERDICT_APPROVE, findings: "Looks good" },
        { sessionID: "hydrated-multi", agent: TEST_REVIEWER_AGENT },
      )
      harness.state.extraIssues[secondaryRef]!.labels = ["needs-human"]
      await expect(harness.service.merge({ sessionID: "hydrated-multi" })).rejects.toThrow(
        /related issue .* has label needs-human/,
      )
      harness.state.extraIssues[secondaryRef]!.labels = []
      await harness.service.merge({ sessionID: "hydrated-multi" })

      // Finish checks checklists across all linked issues and closes related issues before primary.
      harness.state.issueBody = "Ship widget\n\n- [x] Build widget"
      await expect(harness.service.finish({ sessionID: "hydrated-multi" })).rejects.toThrow(
        /acme\/widget#43 has unchecked checklist items/,
      )
      harness.state.extraIssues[secondaryRef]!.body = "Docs\n\n- [x] Build widget\n- [x] Document widget"
      harness.state.extraIssues[`gitea:${TEST_REPO_LABEL}#42`]!.body = "Mirror\n\n- [x] Sync mirror"
      harness.state.extraIssues[tertiaryRef]!.body = "Extra\n\n- [x] Build widget\n- [x] Verify rollout"
      harness.state.failIssueCloseTarget = "44"
      await expect(harness.service.finish({ sessionID: "hydrated-multi" })).rejects.toThrow(/close failed/)
      expect(harness.state.issueState).toBe("OPEN")
      expect(harness.state.closedIssues.map((e) => e.target)).toEqual([
        `https://github.com/${TEST_REPO_LABEL}/issues/43`, `${TEST_REPO_LABEL}#42`,
      ])

      harness.state.failIssueCloseTarget = undefined
      await harness.service.start(
        { issue: TEST_ISSUE_URL, repos: [harness.sourceRepo] },
        { sessionID: "fresh-recovery", agent: TEST_IMPLEMENTER_AGENT },
      )
      await harness.service.finish({ sessionID: "fresh-recovery" })
      expect(harness.state.closedIssues.map((e) => e.target)).toEqual([
        `https://github.com/${TEST_REPO_LABEL}/issues/43`,
        `${TEST_REPO_LABEL}#42`,
        `https://github.com/${TEST_REPO_LABEL}/issues/44`,
        TEST_ISSUE_URL,
      ])
      expect((await harness.service.loadState("fresh-recovery"))?.stage).toBe(STAGE_FINISHED)
    } finally {
      harness.cleanup()
    }
  })
})
