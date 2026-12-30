import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseOptions } from "../src/options"
import { getLongestSleepSeconds, moveToBackground } from "../src/guards/background"
import {
  getEffectiveWindow,
  getModelReference,
  shouldCapModel,
} from "../src/guards/compaction-cap"
import { containsDirectForgeMerge } from "../src/guards/direct-merge"
import { getFingerprint, formatMessage } from "../src/guards/loop-guard/fingerprint"
import {
  isGuardedModel,
  RepeatLevel,
  reviewRequest,
  type RequestMessage,
  type ToolResultValue,
  type Verdict,
} from "../src/guards/loop-guard/request"
import { VerdictLog } from "../src/guards/loop-guard/verdict-log"
import { TEST_TEMP_PREFIX } from "./constants"
import { duplicateReadExchange, toolExchange } from "./helpers"

function loopGuardOptions(overrides: Record<string, unknown> = {}) {
  return parseOptions({ guards: { loopGuard: overrides } }).guards.loopGuard
}

function toolResultMessage(callID: string, name: string, result: ToolResultValue): RequestMessage {
  return {
    role: "tool",
    content: [{ type: "tool-result", id: callID, name, result }],
  }
}

function toolCallMessage(callID: string, name: string, input: unknown): RequestMessage {
  return {
    role: "assistant",
    content: [{ type: "tool-call", id: callID, name, input }],
  }
}

function createVerdict(overrides: Partial<Verdict> = {}): Verdict {
  return {
    callID: "c1",
    tool: "read",
    streak: 2,
    duplicateRead: true,
    repeat: RepeatLevel.Warn,
    failed: false,
    enforced: true,
    changed: true,
    ...overrides,
  }
}

describe("background shell guard", () => {
  test("finds the longest sleep duration in seconds", () => {
    expect(getLongestSleepSeconds("sleep 10")).toBe(10)
    expect(getLongestSleepSeconds("sleep 1m; echo done; sleep 2h")).toBe(7200)
    expect(getLongestSleepSeconds("sleep 5d")).toBe(432000)
    expect(getLongestSleepSeconds("sleep 1.5s")).toBe(1.5)
    expect(getLongestSleepSeconds("echo sleep")).toBe(0)
  })

  test("moves long sleeps and timeouts to the background without a timeout", () => {
    const options = parseOptions({}).guards.backgroundShell
    expect(moveToBackground({ command: "sleep 30" }, options)).toEqual({
      command: "sleep 30",
      background: true,
    })
    expect(moveToBackground({ command: "sleep 30", timeout: 5000 }, options)).toEqual({
      command: "sleep 30",
      background: true,
    })
    expect(moveToBackground({ command: "echo hi", timeout: 120001 }, options)).toEqual({
      command: "echo hi",
      background: true,
    })
    expect(moveToBackground({ command: "echo hi", timeout: 120000 }, options)).toBeUndefined()
    expect(moveToBackground({ command: "sleep 29" }, options)).toBeUndefined()
    expect(moveToBackground({ command: "sleep 60", background: true }, options)).toBeUndefined()
    expect(moveToBackground({ command: 42, timeout: 5000 }, options)).toBeUndefined()
    expect(moveToBackground("not-an-object", options)).toBeUndefined()
  })

  test("respects disabled thresholds", () => {
    const options = parseOptions({
      guards: { backgroundShell: { minimumSleepSeconds: 60, maxForegroundTimeoutMs: 10 } },
    }).guards.backgroundShell
    expect(moveToBackground({ command: "sleep 59" }, options)).toBeUndefined()
    expect(moveToBackground({ command: "sleep 60" }, options)?.background).toBe(true)
    expect(moveToBackground({ timeout: 11 }, options)?.background).toBe(true)
  })
})

describe("compaction cap guard", () => {
  test("computes the effective window and model reference", () => {
    expect(getEffectiveWindow({ input: 100, context: 200 })).toBe(100)
    expect(getEffectiveWindow({ context: 200 })).toBe(200)
    expect(getEffectiveWindow({ input: 300, context: 200 })).toBe(200)
    expect(getEffectiveWindow({})).toBe(Infinity)
    expect(getModelReference({ providerID: "p", id: "m" })).toBe("p/m")
  })

  test("caps only enabled, included models with a larger window", () => {
    const options = parseOptions({
      guards: { compactionCap: { inputLimit: 1000, exclude: ["p/excluded"] } },
    }).guards.compactionCap
    const excluded = new Set(options.exclude)
    expect(shouldCapModel({ providerID: "p", id: "big", limit: { input: 2000 } }, options, excluded)).toBe(true)
    expect(shouldCapModel({ providerID: "p", id: "small", limit: { input: 1000 } }, options, excluded)).toBe(false)
    expect(shouldCapModel({ providerID: "p", id: "excluded", limit: { input: 2000 } }, options, excluded)).toBe(false)
    expect(
      shouldCapModel(
        { providerID: "p", id: "big", limit: { input: 2000 } },
        { ...options, enabled: false },
        excluded,
      ),
    ).toBe(false)
  })
})

describe("direct forge merge guard", () => {
  test("detects direct gh and gt merge commands", () => {
    expect(containsDirectForgeMerge("gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("git status && gt pr merge 7 --yes")).toBe(true)
    expect(containsDirectForgeMerge("/usr/local/bin/gh pr merge --squash")).toBe(true)
    expect(containsDirectForgeMerge("gh pr view 7")).toBe(false)
    expect(containsDirectForgeMerge("gt pr checks 7")).toBe(false)
    expect(containsDirectForgeMerge("otti_task_merge")).toBe(false)
  })

  test("follows quoting, escapes, prefixes, and nested shells", () => {
    expect(containsDirectForgeMerge("'gh' pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge('"gh" pr merge 7')).toBe(true)
    expect(containsDirectForgeMerge("g''h pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("g\\h pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("GH_TOKEN=secret gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("env gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("sudo gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("command gt pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("(gh pr merge 7)")).toBe(true)
    expect(containsDirectForgeMerge("echo $(gh pr merge 7)")).toBe(true)
    expect(containsDirectForgeMerge("bash -c 'gh pr merge 7'")).toBe(true)
    expect(containsDirectForgeMerge("eval gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge('echo "$(gh pr merge 7)"')).toBe(true)
    expect(containsDirectForgeMerge('echo "$(echo "$(gh pr merge 7)")"')).toBe(true)
    expect(containsDirectForgeMerge("echo \"`gh pr merge 7`\"")).toBe(true)
    expect(containsDirectForgeMerge("exec gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("exec -a other-name gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("if gh pr merge 7; then echo ok; fi")).toBe(true)
    expect(containsDirectForgeMerge("while gh pr merge 7; do echo again; done")).toBe(true)
    expect(containsDirectForgeMerge("! gh pr merge 7")).toBe(true)
    expect(containsDirectForgeMerge("{ gh pr merge 7; }")).toBe(true)
    expect(containsDirectForgeMerge('echo "$( (echo done); gh pr merge 7 )"')).toBe(true)
    expect(containsDirectForgeMerge("echo $( (echo done); gh pr merge 7 )")).toBe(true)
    expect(containsDirectForgeMerge("coproc gh pr merge 7")).toBe(true)
  })

  test("does not flag forge names that are only arguments", () => {
    expect(containsDirectForgeMerge('echo "gh pr merge"')).toBe(false)
    expect(containsDirectForgeMerge("echo gh pr merge")).toBe(false)
    expect(containsDirectForgeMerge("grep 'gh pr merge' notes.txt")).toBe(false)
    expect(containsDirectForgeMerge('git log --grep="gh pr merge"')).toBe(false)
    expect(containsDirectForgeMerge("echo if gh pr merge")).toBe(false)
    expect(containsDirectForgeMerge('echo "{ gh pr merge }"')).toBe(false)
    expect(containsDirectForgeMerge('echo "$(echo done)"')).toBe(false)
    expect(containsDirectForgeMerge("echo { gh pr merge }")).toBe(false)
    expect(containsDirectForgeMerge("echo {a,b} {c,d}")).toBe(false)
    expect(containsDirectForgeMerge("cat {notes,readme}.md")).toBe(false)
  })

  test("cannot follow variable indirection", () => {
    expect(containsDirectForgeMerge("$GH pr merge 7")).toBe(false)
  })
})

describe("loop guard", () => {
  test("hashes values stably and formats placeholders", () => {
    expect(getFingerprint({ a: 1, b: { c: 2, d: 3 } })).toBe(
      getFingerprint({ b: { d: 3, c: 2 }, a: 1 }),
    )
    expect(getFingerprint("x")).not.toBe(getFingerprint("y"))
    expect(formatMessage("{tool} repeated {count} times", "read", 3)).toBe("read repeated 3 times")
  })

  test("selects guarded models by pattern and enabled flag", () => {
    const defaults = loopGuardOptions()
    expect(isGuardedModel(defaults, "opencode-go", "deepseek")).toBe(true)
    const scoped = loopGuardOptions({ modelPattern: "^opencode-go/" })
    expect(isGuardedModel(scoped, "opencode-go", "deepseek")).toBe(true)
    expect(isGuardedModel(scoped, "openai", "gpt")).toBe(false)
    expect(isGuardedModel({ ...scoped, enabled: false }, "opencode-go", "deepseek")).toBe(false)
  })

  test("replaces duplicate reads with a pointer to the earlier result", () => {
    const options = loopGuardOptions()
    const messages = duplicateReadExchange()
    const verdicts = reviewRequest(messages, options)
    expect(verdicts).toHaveLength(1)
    expect(verdicts[0]).toMatchObject({
      callID: "c2",
      tool: "read",
      streak: 2,
      duplicateRead: true,
      repeat: RepeatLevel.Warn,
      enforced: true,
      changed: true,
    })
    const results = (messages[1]?.content as unknown as Array<{ result?: { type: string; value: string } }>)
    expect(results[0]?.result?.value).toBe("same")
    expect(results[1]?.result?.value).toContain("Same read result")
    expect(results[1]?.result?.value).toContain("read")
  })

  test("escalates repeated non-read calls from warning to correction", () => {
    const options = loopGuardOptions()
    const ids = ["s1", "s2", "s3"]
    const messages = toolExchange(
      ids.map((id) => ({ id, name: "shell", input: { command: "ls" } })),
      ids.map((id) => ({ id, name: "shell", result: { type: "text", value: "out" } })),
    )
    const verdicts = reviewRequest(messages, options)
    expect(verdicts.map((verdict) => verdict.repeat)).toEqual([
      RepeatLevel.Warn,
      RepeatLevel.Correct,
    ])
    const results = (messages[1]?.content as unknown as Array<{ result?: { value: string } }>)
    expect(results[1]?.result?.value).toContain("returned the same result 2 times in a row")
    expect(results[2]?.result?.value).toContain("Stop repeating it")
    expect(results[2]?.result?.value).toContain("3 times")
  })

  test("respects observe-only mode, exempt tools, and error results", () => {
    const observed = loopGuardOptions({ observeOnly: true })
    const messages: RequestMessage[] = [
      toolCallMessage("c1", "read", { path: "a" }),
      toolCallMessage("c2", "read", { path: "a" }),
      toolResultMessage("c1", "read", { type: "text", value: "same" }),
      toolResultMessage("c2", "read", { type: "text", value: "same" }),
    ]
    const verdicts = reviewRequest(messages, observed)
    expect(verdicts[0]).toMatchObject({ enforced: false, changed: false })
    expect(
      (messages[3]?.content as unknown as Array<{ result?: { value: string } }>)[0]?.result?.value,
    ).toBe("same")

    const exemptMessages: RequestMessage[] = [
      toolCallMessage("q1", "question", { prompt: "?" }),
      toolCallMessage("q2", "question", { prompt: "?" }),
      toolResultMessage("q1", "question", { type: "text", value: "answer" }),
      toolResultMessage("q2", "question", { type: "text", value: "answer" }),
    ]
    expect(reviewRequest(exemptMessages, loopGuardOptions())).toEqual([])

    const errorMessages: RequestMessage[] = [
      toolCallMessage("e1", "shell", { command: "false" }),
      toolCallMessage("e2", "shell", { command: "false" }),
      toolResultMessage("e1", "shell", { type: "error", value: { error: { message: "boom" } } }),
      toolResultMessage("e2", "shell", { type: "error", value: { error: { message: "boom" } } }),
    ]
    const errorVerdicts = reviewRequest(errorMessages, loopGuardOptions())
    expect(errorVerdicts[0]).toMatchObject({ failed: true, repeat: RepeatLevel.Warn, changed: true })
    expect(
      (errorMessages[3]?.content as unknown as Array<{ result?: { value: { error: { message: string } } } }>)[0]
        ?.result?.value.error.message,
    ).toContain("returned the same result 2 times in a row")
  })

  test("recognizes correction notes on content arrays and skips JSON results", () => {
    const messages: RequestMessage[] = [
      toolCallMessage("j1", "shell", { command: "ls" }),
      toolCallMessage("j2", "shell", { command: "ls" }),
      toolCallMessage("j3", "shell", { command: "ls" }),
      toolResultMessage("j1", "shell", { type: "json", value: { ok: true } }),
      toolResultMessage("j2", "shell", { type: "json", value: { ok: true } }),
      toolResultMessage("j3", "shell", { type: "json", value: { ok: true } }),
    ]
    const verdicts = reviewRequest(messages, loopGuardOptions())
    expect(verdicts).toHaveLength(2)
    expect(verdicts.every((verdict) => !verdict.changed)).toBe(true)

    const contentMessages: RequestMessage[] = [
      toolCallMessage("r1", "read", { path: "a" }),
      toolCallMessage("r2", "read", { path: "a" }),
      toolResultMessage("r1", "read", {
        type: "content",
        value: [{ type: "text", text: "same" }],
      }),
      toolResultMessage("r2", "read", {
        type: "content",
        value: [{ type: "text", text: "same" }],
      }),
    ]
    const contentVerdicts = reviewRequest(contentMessages, loopGuardOptions())
    expect(contentVerdicts[0]).toMatchObject({ duplicateRead: true, changed: true })
    const pointer = (
      contentMessages[3]?.content as unknown as Array<{
        result?: { type: string; value: string }
      }>
    )[0]?.result
    expect(pointer?.type).toBe("text")
    expect(pointer?.value).toContain("Same read result")

    const shellContentMessages: RequestMessage[] = [
      toolCallMessage("sc1", "shell", { command: "cat a" }),
      toolCallMessage("sc2", "shell", { command: "cat a" }),
      toolResultMessage("sc1", "shell", {
        type: "content",
        value: [{ type: "text", text: "same" }],
      }),
      toolResultMessage("sc2", "shell", {
        type: "content",
        value: [{ type: "text", text: "same" }],
      }),
    ]
    const shellVerdicts = reviewRequest(shellContentMessages, loopGuardOptions())
    expect(shellVerdicts[0]).toMatchObject({ duplicateRead: false, repeat: RepeatLevel.Warn })
    expect(
      (shellContentMessages[3]?.content as unknown as Array<{ result?: { value: unknown } }>)[0]
        ?.result?.value,
    ).toEqual([
      { type: "text", text: "same" },
      { type: "text", text: expect.stringContaining("returned the same result 2 times in a row") },
    ])
  })
})

describe("verdict log", () => {
  test("writes one JSON line per call per session and deduplicates retries", () => {
    const directory = mkdtempSync(join(tmpdir(), TEST_TEMP_PREFIX))
    try {
      const now = new Date("2026-01-02T03:04:05.000Z")
      const log = new VerdictLog(directory, 30, () => now)
      log.write("session-a", "p/m", [createVerdict(), createVerdict({ callID: "c2" })])
      log.write("session-a", "p/m", [createVerdict(), createVerdict({ callID: "c2" })])
      log.write("session-b", "p/m", [createVerdict()])
      const lines = readFileSync(join(directory, "verdicts-2026-01-02.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>)
      expect(lines).toHaveLength(3)
      expect(lines[0]).toMatchObject({
        time: "2026-01-02T03:04:05.000Z",
        sessionID: "session-a",
        model: "p/m",
        callID: "c1",
        tool: "read",
      })
      expect(lines.map((line) => line.sessionID)).toEqual(["session-a", "session-a", "session-b"])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test("removes expired daily files and leaves other files alone", () => {
    const directory = mkdtempSync(join(tmpdir(), TEST_TEMP_PREFIX))
    try {
      writeFileSync(join(directory, "verdicts-2026-01-01.jsonl"), "{}\n")
      writeFileSync(join(directory, "verdicts-2026-01-09.jsonl"), "{}\n")
      writeFileSync(join(directory, "verdicts-2026-02-30.jsonl"), "{}\n")
      writeFileSync(join(directory, "notes.txt"), "keep\n")
      const now = new Date("2026-01-10T12:00:00.000Z")
      const log = new VerdictLog(directory, 5, () => now)
      log.removeExpired()
      expect(() => readFileSync(join(directory, "verdicts-2026-01-01.jsonl"))).toThrow()
      expect(readFileSync(join(directory, "verdicts-2026-01-09.jsonl"), "utf8")).toBe("{}\n")
      expect(readFileSync(join(directory, "verdicts-2026-02-30.jsonl"), "utf8")).toBe("{}\n")
      expect(readFileSync(join(directory, "notes.txt"), "utf8")).toBe("keep\n")
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
