import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  BRANCH_SLUG_MAX_LENGTH, DEFAULT_DISCUSSION_AGENTS, DEFAULT_WORKTREE_ROOT, GROUP_STATE_FINISHED, GROUP_TASK_STATE_CLOSED, IDLE_NUDGE_DESCRIPTION,
  PERMISSION_ACTION_EDIT, PERMISSION_ACTION_SHELL, PERMISSION_EFFECT_DENY, PERMISSION_EVALUATE_HOOK,
  SESSION_COMPACTION_HOOK, SESSION_IDLE_HOOK, SESSION_PROMPT_HOOK, SUBAGENT_ROLE_ERRAND_RUNNER, SUBAGENT_ROLE_PR_REVIEWER, SUBAGENT_ROLE_WORKER, TOOL_EXECUTE_AFTER_HOOK,
} from "../src/constants"
import agentsPlugin from "../src/agents/index"
import { ContextStore, applyContextGroup, createSessionContext, type SessionContext } from "../src/agents/context"
import { getGroupEditDenial, isForgeReviewShellCommand, isReadOnlyShellCommand } from "../src/agents/gates"
import { requestGroupReplan } from "../src/agents/group"
import { GroupService } from "../src/agents/service"
import { allocateGroupBranch, createGroupWorktree, deriveGroupBranch, getGroupWorktreePath } from "../src/agents/worktree"
import { binaries, buildDraftGroup, buildLockedGroup, createFakeContext, createMapStorage, makeRunner, ok } from "./helpers"
import {
  TEST_BEHAVIOUR_GUIDELINES, TEST_CHILD_SESSION_ID, TEST_DEFINITION_OF_DONE, TEST_GRANDCHILD_SESSION_ID, TEST_GROUP_TASK_TITLE, TEST_GROUP_TITLE,
  TEST_HEAD_SHA, TEST_NOW, TEST_PR_NUMBER, TEST_REPLAN_REASON, TEST_REVIEWER_AGENT, TEST_SESSION_ID, TEST_SESSION_ID_A, TEST_SESSION_ID_B, TEST_WORKSPACE,
} from "./constants"

const SLUG_PATH = join(TEST_WORKSPACE, DEFAULT_WORKTREE_ROOT, "ship-the-widget")
const INSIDE_PATH = join(SLUG_PATH, "src", "widget.ts")

/** Builds a locked-group Context with a recorded verified worktree path. */
function lockedContext(): SessionContext {
  return { ...applyContextGroup(createSessionContext(TEST_NOW), buildLockedGroup(), TEST_NOW), worktreePath: SLUG_PATH }
}

/** Finds a fake agent by id. */
function agentById(fake: ReturnType<typeof createFakeContext>, id: string) {
  return fake.agents.find((agent) => agent.id === id)
}

/** Fires one permission event through the fake and returns the mutated event. */
async function firePermission(fake: ReturnType<typeof createFakeContext>, event: Record<string, unknown>) {
  await fake.hooks[PERMISSION_EVALUATE_HOOK]!(event)
  return event
}

describe("group worktrees and editing gate", () => {
  test("allocates per session, creates, persists, verifies reuse, and refuses unverified paths", async () => {
    const group = buildLockedGroup()
    expect(deriveGroupBranch(TEST_GROUP_TITLE)).toBe("ship-the-widget")
    expect(deriveGroupBranch("   ")).toBe("group")
    expect(deriveGroupBranch(`Widget ${"x".repeat(80)}`).length).toBeLessThanOrEqual(BRANCH_SLUG_MAX_LENGTH)
    expect(allocateGroupBranch(group, TEST_SESSION_ID_B)).not.toBe(allocateGroupBranch(group, TEST_SESSION_ID))
    expect(allocateGroupBranch({ ...group, createdAt: "2027-01-01T00:00:00.000Z" }, TEST_SESSION_ID)).not.toBe(allocateGroupBranch(group, TEST_SESSION_ID))
    const branch = allocateGroupBranch(group, TEST_SESSION_ID)
    const created = makeRunner(async () => ok(""))
    const createdPath = await createGroupWorktree(created.runner, binaries, TEST_WORKSPACE, DEFAULT_WORKTREE_ROOT, "main", group, TEST_SESSION_ID)
    expect(created.commands[0]?.args).toEqual(["worktree", "add", createdPath, "-b", branch, "main"])
    expect(created.commands[0]?.cwd).toBe(TEST_WORKSPACE)
    expect(createdPath).toBe(getGroupWorktreePath(TEST_WORKSPACE, DEFAULT_WORKTREE_ROOT, branch))
    const store = new ContextStore(createMapStorage().storage)
    const service = new GroupService({ store, discussionAgents: DEFAULT_DISCUSSION_AGENTS, reviewerAgents: {}, createGroupWorktree: async () => createdPath, now: () => TEST_NOW })
    const build = { sessionID: TEST_SESSION_ID, agent: "build" }
    await service.draftGroup({ title: TEST_GROUP_TITLE, tasks: [{ title: TEST_GROUP_TASK_TITLE, definitionOfDone: TEST_DEFINITION_OF_DONE }] }, build)
    expect(await service.startGroup(build)).toContain(createdPath)
    expect((await store.load(TEST_SESSION_ID))?.worktreePath).toBe(createdPath)
    const workspace = mkdtempSync(join(tmpdir(), "otti-agents-workspace-"))
    const outside = mkdtempSync(join(tmpdir(), "otti-agents-outside-"))
    const path = join(workspace, DEFAULT_WORKTREE_ROOT, branch)
    mkdirSync(path, { recursive: true })
    const matching = makeRunner(async (_command, args) => ok(args.includes("list") ? `worktree ${path}\nbranch refs/heads/${branch}\n\nworktree ${workspace}\n` : ""))
    const foreign = makeRunner(async () => ok(""))
    const create = (runner: typeof matching.runner) => createGroupWorktree(runner, binaries, workspace, DEFAULT_WORKTREE_ROOT, "main", group, TEST_SESSION_ID)
    try {
      await expect(create(matching.runner)).resolves.toBe(path)
      await expect(create(foreign.runner)).rejects.toThrow("refusing to reuse")
      rmSync(path, { recursive: true, force: true })
      symlinkSync(outside, path)
      await expect(create(foreign.runner)).rejects.toThrow("outside the group worktree root")
    } finally {
      rmSync(workspace, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
    const base = { discussionAgents: DEFAULT_DISCUSSION_AGENTS, locationDirectory: TEST_WORKSPACE, worktreeRoot: DEFAULT_WORKTREE_ROOT }
    const locked = lockedContext()
    const unverified = applyContextGroup(createSessionContext(TEST_NOW), buildLockedGroup(), TEST_NOW)
    expect(getGroupEditDenial({ ...base, context: unverified, agent: "build", resources: [INSIDE_PATH] })).toContain("no verified worktree")
    expect(getGroupEditDenial({ ...base, context: locked, agent: "plan", resources: [INSIDE_PATH] })).toContain("read-only")
    expect(getGroupEditDenial({ ...base, context: undefined, agent: "build", resources: [INSIDE_PATH] })).toContain("no task group")
    const finished: SessionContext = { ...locked, group: { ...locked.group!, state: GROUP_STATE_FINISHED, tasks: locked.group!.tasks.map((task) => ({ ...task, state: GROUP_TASK_STATE_CLOSED })) } }
    expect(getGroupEditDenial({ ...base, context: finished, agent: "build", resources: [INSIDE_PATH] })).toContain("finished")
    expect(getGroupEditDenial({ ...base, context: applyContextGroup(createSessionContext(TEST_NOW), buildDraftGroup(), TEST_NOW), agent: "build", resources: [INSIDE_PATH] })).toContain("not started")
    const replanContext = applyContextGroup(createSessionContext(TEST_NOW), requestGroupReplan(buildLockedGroup(), TEST_REPLAN_REASON, TEST_NOW), TEST_NOW)
    expect(getGroupEditDenial({ ...base, context: { ...replanContext, worktreePath: SLUG_PATH }, agent: "build", resources: [INSIDE_PATH] })).toContain("awaits the owner's replan decision")
    expect(getGroupEditDenial({ ...base, context: locked, agent: "build", resources: [INSIDE_PATH] })).toBeUndefined()
    expect(getGroupEditDenial({ ...base, context: locked, agent: "build", resources: [join(SLUG_PATH, "src/not-created/yet.ts")] })).toBeUndefined()
    expect(getGroupEditDenial({ ...base, context: locked, agent: "build", resources: [join(TEST_WORKSPACE, "src/widget.ts")] })).toContain("outside")
    expect(getGroupEditDenial({ ...base, context: locked, agent: "build", resources: [join(TEST_WORKSPACE, DEFAULT_WORKTREE_ROOT, "sibling", "src/widget.ts")] })).toContain("outside")
    expect(getGroupEditDenial({ ...base, context: { ...locked, worktreePath: join(TEST_WORKSPACE, DEFAULT_WORKTREE_ROOT) }, agent: "build", resources: [INSIDE_PATH] })).toContain("not verified")
    // A session moved into the group worktree reports that worktree as its location;
    // the gate derives the workspace root from the recorded worktree instead.
    expect(getGroupEditDenial({ ...base, locationDirectory: SLUG_PATH, context: locked, agent: "build", resources: [INSIDE_PATH] })).toBeUndefined()
    expect(getGroupEditDenial({ ...base, locationDirectory: join(SLUG_PATH, "src"), context: locked, agent: "build", resources: ["widget.ts"] })).toBeUndefined()
    expect(getGroupEditDenial({ ...base, locationDirectory: SLUG_PATH, context: locked, agent: "build", resources: [join(TEST_WORKSPACE, "src/widget.ts")] })).toContain("outside")
    expect(getGroupEditDenial({ ...base, locationDirectory: SLUG_PATH, context: { ...locked, worktreePath: join(TEST_WORKSPACE, "elsewhere") }, agent: "build", resources: [INSIDE_PATH] })).toContain("not verified")
  })
})

describe("read-only shell classification", () => {
  test("allows only validated read-only forms", () => {
    expect(isReadOnlyShellCommand("git status --porcelain")).toBe(true)
    expect(isReadOnlyShellCommand("git branch new-name")).toBe(false)
    expect(isReadOnlyShellCommand("git diff --output=report.txt")).toBe(false)
    expect(isReadOnlyShellCommand(`git diff "--output=report.txt"`)).toBe(false)
    expect(isReadOnlyShellCommand("bun test")).toBe(false)
    expect(isReadOnlyShellCommand("git branch --list")).toBe(true)
    expect(isReadOnlyShellCommand("echo $HOME")).toBe(false)
    expect(isReadOnlyShellCommand("ls `pwd`")).toBe(false)
  })
})

describe("pr reviewer shell classification", () => {
  const approveBody = `Auto-Review: ${TEST_HEAD_SHA}\nDiff inspected and checks run.\nVERDICT: APPROVE`
  const changesBody = `Auto-Review: ${TEST_HEAD_SHA}\nDiff drops a required case.\nVERDICT: CHANGES`

  test("allows read-only forge inspection and well-formed Auto-Review posts", () => {
    expect(isForgeReviewShellCommand("gt pr view 7")).toBe(true)
    expect(isForgeReviewShellCommand("gh pr diff 7")).toBe(true)
    expect(isForgeReviewShellCommand("gt issue view 42 --json title")).toBe(true)
    expect(isForgeReviewShellCommand("git status --porcelain")).toBe(true)
    expect(isForgeReviewShellCommand(`gt pr comment ${TEST_PR_NUMBER} '${approveBody}'`)).toBe(true)
    expect(isForgeReviewShellCommand(`gh pr comment ${TEST_PR_NUMBER} --body '${changesBody}'`)).toBe(true)
    expect(isForgeReviewShellCommand(`gt pr view ${TEST_PR_NUMBER} && gt pr comment ${TEST_PR_NUMBER} '${approveBody}'`)).toBe(true)
  })

  test("refuses merges, malformed verdicts, and shell escape hatches", () => {
    expect(isForgeReviewShellCommand("gt pr merge 7")).toBe(false)
    expect(isForgeReviewShellCommand("gh pr merge 7")).toBe(false)
    expect(isForgeReviewShellCommand("gt pr comment 7 'looks fine'")).toBe(false)
    expect(isForgeReviewShellCommand(`gt pr comment 7 'Auto-Review: ${TEST_HEAD_SHA}\nVERDICT: APPROVE'`)).toBe(false)
    expect(isForgeReviewShellCommand(`gt pr comment 7 'Auto-Review: abc123\nFindings here.\nVERDICT: APPROVE'`)).toBe(false)
    expect(isForgeReviewShellCommand("rm -rf build")).toBe(false)
    expect(isForgeReviewShellCommand("gt pr comment 7 \"$(touch hacked)\"")).toBe(false)
    expect(isForgeReviewShellCommand(`gt pr comment 7 '${approveBody}' > verdict.txt`)).toBe(false)
    expect(isForgeReviewShellCommand(`gt pr comment 7 '${approveBody}' && rm -rf build`)).toBe(false)
  })
})

describe("otti-agents entrypoint hooks", () => {
  test("injects briefs and both guidelines for every subagent role, forge-free for reviewers", async () => {
    const roles: Array<[string, string]> = [
      [TEST_REVIEWER_AGENT, "You verify task completion against its definition of done."],
      [SUBAGENT_ROLE_PR_REVIEWER, "You are the cross-family reviewer of one pull request."],
      [SUBAGENT_ROLE_WORKER, "You implement one briefed subtask."],
      [SUBAGENT_ROLE_ERRAND_RUNNER, "You run one read-only shell errand."],
    ]
    for (const [agent, briefLine] of roles) {
      const fake = createFakeContext({ sessions: { [TEST_SESSION_ID]: { agent: "build" }, [TEST_SESSION_ID_B]: { agent, parentID: TEST_SESSION_ID } } })
      await agentsPlugin.setup(fake.context as never)
      await fake.hooks[SESSION_PROMPT_HOOK]!({ sessionID: TEST_SESSION_ID_B })
      const value = String(fake.instructionPuts.at(-1)?.value ?? "")
      expect(value).toContain(briefLine)
      expect(value).toContain("## Behaviour guidelines")
      expect(value).toContain("## Coding guidelines")
      if (agent === TEST_REVIEWER_AGENT) expect(value).not.toContain("Auto-Review")
      if (agent === SUBAGENT_ROLE_PR_REVIEWER) expect(value).toContain("gt pr comment")
    }
    const root = createFakeContext({ sessions: { [TEST_SESSION_ID]: { agent: "build" } } })
    await agentsPlugin.setup(root.context as never)
    await root.hooks[SESSION_PROMPT_HOOK]!({ sessionID: TEST_SESSION_ID })
    const rootValue = String(root.instructionPuts.at(-1)?.value ?? "")
    expect(rootValue).toContain(TEST_BEHAVIOUR_GUIDELINES)
    expect(rootValue).toContain("## Coding guidelines")
  })

  test("compacts fresh sessions, inherits Context, and denies discussion ancestry and mutating errand shell", async () => {
    const fake = createFakeContext({
      sessions: {
        [TEST_SESSION_ID]: { agent: "plan" },
        [TEST_SESSION_ID_B]: { agent: SUBAGENT_ROLE_WORKER, parentID: TEST_SESSION_ID },
        [TEST_CHILD_SESSION_ID]: { agent: SUBAGENT_ROLE_WORKER, parentID: TEST_SESSION_ID_B },
        [TEST_SESSION_ID_A]: { agent: "build" },
        [TEST_GRANDCHILD_SESSION_ID]: { agent: SUBAGENT_ROLE_ERRAND_RUNNER, parentID: TEST_SESSION_ID_A },
      },
    })
    await agentsPlugin.setup(fake.context as never)
    const fresh: Record<string, unknown> = { sessionID: TEST_SESSION_ID }
    await fake.hooks[SESSION_COMPACTION_HOOK]!(fresh)
    expect(String((fresh.result as { summary: string }).summary)).toContain("Task group: none")
    await new ContextStore(fake.context.storage).save(lockedContext(), TEST_SESSION_ID)
    const inherited: Record<string, unknown> = { sessionID: TEST_SESSION_ID_B }
    await fake.hooks[SESSION_COMPACTION_HOOK]!(inherited)
    expect(String((inherited.result as { summary: string }).summary)).toContain(TEST_GROUP_TITLE)
    expect((await firePermission(fake, { action: PERMISSION_ACTION_SHELL, resources: ["touch x"], sessionID: TEST_CHILD_SESSION_ID })).effect).toBe(PERMISSION_EFFECT_DENY)
    expect((await firePermission(fake, { action: PERMISSION_ACTION_EDIT, resources: [INSIDE_PATH], sessionID: TEST_SESSION_ID_B })).effect).toBe(PERMISSION_EFFECT_DENY)
    const mutating = await firePermission(fake, { action: PERMISSION_ACTION_SHELL, resources: ["rm -rf build"], sessionID: TEST_GRANDCHILD_SESSION_ID })
    expect(mutating.effect).toBe(PERMISSION_EFFECT_DENY)
    expect((await firePermission(fake, { action: PERMISSION_ACTION_SHELL, resources: ["git status --porcelain"], sessionID: TEST_GRANDCHILD_SESSION_ID })).effect).toBeUndefined()
  })

  test("lets the pr reviewer post Auto-Review verdicts but never merge or edit", async () => {
    const fake = createFakeContext({
      sessions: {
        [TEST_SESSION_ID]: { agent: "build" },
        [TEST_SESSION_ID_B]: { agent: SUBAGENT_ROLE_PR_REVIEWER, parentID: TEST_SESSION_ID },
      },
    })
    await agentsPlugin.setup(fake.context as never)
    const approveBody = `Auto-Review: ${TEST_HEAD_SHA}\nDiff inspected and checks run.\nVERDICT: APPROVE`
    const posted = await firePermission(fake, {
      action: PERMISSION_ACTION_SHELL,
      resources: [`gt pr comment ${TEST_PR_NUMBER} '${approveBody}'`],
      sessionID: TEST_SESSION_ID_B,
    })
    expect(posted.effect).toBeUndefined()
    const merging = await firePermission(fake, {
      action: PERMISSION_ACTION_SHELL,
      resources: [`gt pr merge ${TEST_PR_NUMBER}`],
      sessionID: TEST_SESSION_ID_B,
    })
    expect(merging.effect).toBe(PERMISSION_EFFECT_DENY)
    expect(String(merging.message)).toContain("Auto-Review")
    const editing = await firePermission(fake, {
      action: PERMISSION_ACTION_EDIT,
      resources: [INSIDE_PATH],
      sessionID: TEST_SESSION_ID_B,
    })
    expect(editing.effect).toBe(PERMISSION_EFFECT_DENY)
  })

})

describe("symlinked worktree root", () => {
  test("refuses creation through a symlinked root before running any command", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "otti-agents-root-"))
    const outside = mkdtempSync(join(tmpdir(), "otti-agents-root-outside-"))
    const { runner, commands } = makeRunner(async () => ok(""))
    try {
      symlinkSync(outside, join(workspace, DEFAULT_WORKTREE_ROOT))
      await expect(createGroupWorktree(runner, binaries, workspace, DEFAULT_WORKTREE_ROOT, "main", buildLockedGroup(), TEST_SESSION_ID)).rejects.toThrow("refusing to create worktrees")
      await expect(createGroupWorktree(runner, binaries, workspace, "../absent-root-x", "main", buildLockedGroup(), TEST_SESSION_ID)).rejects.toThrow("refusing to create worktrees")
      expect(commands).toHaveLength(0)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe("role agent configuration and idle nudges", () => {
  test("configures role agents as subagents and bounds idle nudges", async () => {
    const roleIds = [TEST_REVIEWER_AGENT, SUBAGENT_ROLE_PR_REVIEWER, SUBAGENT_ROLE_WORKER, SUBAGENT_ROLE_ERRAND_RUNNER]
    const fake = createFakeContext({
      sessions: {
        [TEST_SESSION_ID]: { agent: "build" },
        [TEST_SESSION_ID_A]: { agent: "plan" },
        [TEST_SESSION_ID_B]: { agent: SUBAGENT_ROLE_WORKER, parentID: TEST_SESSION_ID },
      },
      agents: roleIds.map((id) => ({ id, name: id })),
    })
    await new ContextStore(fake.context.storage).save(lockedContext(), TEST_SESSION_ID)
    await new ContextStore(fake.context.storage).save(lockedContext(), TEST_SESSION_ID_A)
    await agentsPlugin.setup(fake.context as never)
    const editDeny = [{ action: PERMISSION_ACTION_EDIT, resource: "*", effect: PERMISSION_EFFECT_DENY }]
    expect(agentById(fake, SUBAGENT_ROLE_WORKER)?.mode).toBe("subagent")
    expect(agentById(fake, SUBAGENT_ROLE_WORKER)?.permissions).toHaveLength(0)
    expect(agentById(fake, TEST_REVIEWER_AGENT)?.permissions).toEqual(editDeny)
    expect(agentById(fake, SUBAGENT_ROLE_PR_REVIEWER)?.permissions).toEqual(editDeny)
    expect(agentById(fake, SUBAGENT_ROLE_ERRAND_RUNNER)?.permissions).toEqual(editDeny)
    expect((await firePermission(fake, { action: PERMISSION_ACTION_EDIT, resources: [INSIDE_PATH], sessionID: TEST_SESSION_ID })).effect).toBeUndefined()
    const outside = await firePermission(fake, { action: PERMISSION_ACTION_EDIT, resources: [join(TEST_WORKSPACE, "src/widget.ts")], sessionID: TEST_SESSION_ID })
    expect(outside.effect).toBe(PERMISSION_EFFECT_DENY)
    expect(String(outside.message)).toContain("outside the task-group worktree")
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID, background: [{ id: "bg" }] })
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID_A, background: [] })
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID_B, background: [] })
    expect(fake.syntheticCalls).toHaveLength(0)
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID, background: [] })
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID, background: [] })
    expect(fake.syntheticCalls).toHaveLength(1)
    expect(fake.syntheticCalls[0]?.description).toBe(IDLE_NUDGE_DESCRIPTION)
    await fake.hooks[SESSION_PROMPT_HOOK]!({ sessionID: TEST_SESSION_ID })
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID, background: [] })
    expect(fake.syntheticCalls).toHaveLength(2)
    await fake.hooks[TOOL_EXECUTE_AFTER_HOOK]!({ sessionID: TEST_SESSION_ID, tool: "read", status: "completed" })
    await fake.hooks[SESSION_IDLE_HOOK]!({ sessionID: TEST_SESSION_ID, background: [] })
    expect(fake.syntheticCalls).toHaveLength(3)
  })
})
