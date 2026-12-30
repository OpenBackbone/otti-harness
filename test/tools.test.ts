import { describe, expect, test } from "bun:test"
import {
  TODO_ACTION_ADD,
  TODO_KIND_STUB,
  TOOL_NAMES,
  TOOL_NAMESPACE,
  VERDICT_APPROVE,
  fullToolName,
} from "../src/constants"
import type { TaskService } from "../src/task/service"
import {
  registerTaskTools,
  type TaskToolCallContext,
  type TaskToolDefinition,
  type TaskToolEditor,
} from "../src/task/tools"
import { TEST_IMPLEMENTER_AGENT, TEST_ISSUE_URL, TEST_SESSION_ID, TEST_TASK_REF } from "./constants"

const TEST_CONTEXT: TaskToolCallContext = {
  sessionID: TEST_SESSION_ID,
  agent: TEST_IMPLEMENTER_AGENT,
}

function createToolHarness() {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const completed: TaskToolCallContext[] = []
  const tools = new Map<string, TaskToolDefinition>()
  const namespaces: Array<{ name: string; description: string }> = []

  const service = new Proxy({} as TaskService, {
    get(_target, prop: string) {
      return async (...args: unknown[]) => {
        calls.push({ method: prop, args })
        return `ok:${prop}`
      }
    },
  })

  const editor: TaskToolEditor = {
    namespace: (entry) => namespaces.push(entry),
    add: (tool) => tools.set(tool.name, tool),
  }

  registerTaskTools(editor, service, (context) => {
    completed.push(context)
  })

  return { calls, completed, tools, namespaces }
}

describe("registerTaskTools", () => {
  test("registers all task tools and forwards extended inputs to TaskService", async () => {
    const { calls, completed, tools, namespaces } = createToolHarness()
    expect(namespaces).toEqual([{ name: TOOL_NAMESPACE, description: expect.any(String) }])
    expect([...tools.keys()].sort()).toEqual(Object.values(TOOL_NAMES).sort())

    const startRes = await tools.get(TOOL_NAMES.taskStart)!.execute(
      {
        issues: [TEST_ISSUE_URL, TEST_TASK_REF],
        repos: ["apps/widget"],
      },
      TEST_CONTEXT,
    )
    expect(startRes).toEqual({
      content: "ok:start",
      metadata: { tool: fullToolName(TOOL_NAMES.taskStart) },
    })

    await tools.get(TOOL_NAMES.taskStart)!.execute(
      {
        create: { title: "New task", body: "Spec", labels: ["ops"] },
      },
      TEST_CONTEXT,
    )
    await tools.get(TOOL_NAMES.taskPlan)!.execute(
      {
        plan: "Plan text",
        repos: ["apps/widget"],
        todos: ["Plain todo", { title: "Merge stubs", kind: TODO_KIND_STUB }],
      },
      TEST_CONTEXT,
    )
    await tools.get(TOOL_NAMES.taskTodo)!.execute(
      {
        action: TODO_ACTION_ADD,
        title: "Add tests",
        kind: TODO_KIND_STUB,
      },
      TEST_CONTEXT,
    )
    await tools.get(TOOL_NAMES.taskNote)!.execute({ note: "Remember edge case" }, TEST_CONTEXT)
    await tools.get(TOOL_NAMES.taskCheckpoint)!.execute({ note: "Phase 1 done" }, TEST_CONTEXT)
    await tools.get(TOOL_NAMES.taskOpenPr)!.execute(
      {
        title: "Stub PR",
        body: "Stubs only",
        repo: "acme/widget",
        todoIds: ["T1"],
      },
      TEST_CONTEXT,
    )
    await tools.get(TOOL_NAMES.taskReview)!.execute(
      {
        verdict: VERDICT_APPROVE,
        findings: "Clean",
        followups: ["Document flag"],
      },
      TEST_CONTEXT,
    )
    await tools.get(TOOL_NAMES.taskMerge)!.execute({}, TEST_CONTEXT)
    await tools.get(TOOL_NAMES.taskFinish)!.execute({ report: "All done" }, TEST_CONTEXT)
    await tools.get(TOOL_NAMES.taskStatus)!.execute({}, TEST_CONTEXT)

    expect(completed).toHaveLength(11)
    expect(calls).toEqual([
      {
        method: "start",
        args: [
          {
            issue: undefined,
            issues: [TEST_ISSUE_URL, TEST_TASK_REF],
            create: undefined,
            branch: undefined,
            repos: ["apps/widget"],
          },
          TEST_CONTEXT,
        ],
      },
      {
        method: "start",
        args: [
          {
            issue: undefined,
            issues: undefined,
            create: { title: "New task", body: "Spec", labels: ["ops"] },
            branch: undefined,
            repos: undefined,
          },
          TEST_CONTEXT,
        ],
      },
      {
        method: "plan",
        args: [
          {
            plan: "Plan text",
            repos: ["apps/widget"],
            todos: ["Plain todo", { title: "Merge stubs", kind: TODO_KIND_STUB }],
          },
          TEST_CONTEXT,
        ],
      },
      {
        method: "todo",
        args: [
          {
            action: TODO_ACTION_ADD,
            id: undefined,
            title: "Add tests",
            source: undefined,
            kind: TODO_KIND_STUB,
            status: undefined,
            evidence: undefined,
            blockedBy: undefined,
          },
          TEST_CONTEXT,
        ],
      },
      { method: "note", args: [{ note: "Remember edge case" }, TEST_CONTEXT] },
      { method: "checkpoint", args: [{ note: "Phase 1 done" }, TEST_CONTEXT] },
      {
        method: "openPullRequest",
        args: [
          { title: "Stub PR", body: "Stubs only", repo: "acme/widget", todoIds: ["T1"] },
          TEST_CONTEXT,
        ],
      },
      {
        method: "review",
        args: [
          { verdict: VERDICT_APPROVE, findings: "Clean", followups: ["Document flag"] },
          TEST_CONTEXT,
        ],
      },
      { method: "merge", args: [TEST_CONTEXT] },
      { method: "finish", args: [TEST_CONTEXT, { report: "All done" }] },
      { method: "status", args: [TEST_CONTEXT] },
    ])
  })

  test("rejects malformed tool inputs before calling TaskService", async () => {
    const { calls, tools } = createToolHarness()
    await expect(tools.get(TOOL_NAMES.taskStart)!.execute("bad", TEST_CONTEXT)).rejects.toThrow(
      /must be an object/,
    )
    await expect(
      tools.get(TOOL_NAMES.taskStart)!.execute({ create: "bad" }, TEST_CONTEXT),
    ).rejects.toThrow(/create must be an object/)
    await expect(
      tools.get(TOOL_NAMES.taskStart)!.execute({ issues: [123] }, TEST_CONTEXT),
    ).rejects.toThrow(/issues must be a list of strings/)
    await expect(
      tools.get(TOOL_NAMES.taskPlan)!.execute({ plan: "ok", todos: "bad" }, TEST_CONTEXT),
    ).rejects.toThrow(/todos must be an array/)
    await expect(
      tools.get(TOOL_NAMES.taskPlan)!.execute({ plan: "ok", todos: [42] }, TEST_CONTEXT),
    ).rejects.toThrow(/todos\[0\] must be a string or object/)
    await expect(tools.get(TOOL_NAMES.taskNote)!.execute({}, TEST_CONTEXT)).rejects.toThrow(
      /note is required/,
    )
    await expect(
      tools.get(TOOL_NAMES.taskFinish)!.execute({ report: 42 }, TEST_CONTEXT),
    ).rejects.toThrow(/report must be a string/)
    expect(calls).toHaveLength(0)
  })
})
