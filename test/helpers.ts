import type { CommandResult, CommandRunner } from "../src/command"
import type { ToolResultValue } from "../src/guards/loop-guard/request"

export interface RecordedCommand {
  command: string
  args: readonly string[]
  cwd?: string
}

export function ok(stdout: string): CommandResult {
  return { exitCode: 0, stdout, stderr: "" }
}

export function fail(stderr: string): CommandResult {
  return { exitCode: 1, stdout: "", stderr }
}

export const binaries = { git: "git", gh: "gh", gt: "gt" }

export function makeRunner(
  handler: (command: string, args: readonly string[]) => CommandResult | Promise<CommandResult>,
): { runner: CommandRunner; commands: RecordedCommand[] } {
  const commands: RecordedCommand[] = []
  const runner: CommandRunner = async (command, args, options) => {
    commands.push({ command, args, cwd: options?.cwd })
    return handler(command, args)
  }
  return { runner, commands }
}

export interface ToolCallSpec {
  id: string
  name: string
  input: unknown
}

export interface ToolResultSpec {
  id: string
  name: string
  result: ToolResultValue
}

export type ToolExchangeMessage =
  | { role: "assistant"; content: Array<{ type: "tool-call"; id: string; name: string; input: unknown }> }
  | { role: "tool"; content: Array<{ type: "tool-result"; id: string; name: string; result: ToolResultValue }> }

/** Builds one assistant tool-call message and its tool-result message. */
export function toolExchange(
  calls: readonly ToolCallSpec[],
  results: readonly ToolResultSpec[],
): [ToolExchangeMessage, ToolExchangeMessage] {
  return [
    {
      role: "assistant",
      content: calls.map((call) => ({ type: "tool-call" as const, ...call })),
    },
    {
      role: "tool",
      content: results.map((item) => ({ type: "tool-result" as const, ...item })),
    },
  ]
}

/** Two identical text reads with the same result, used to test read deduplication. */
export function duplicateReadExchange(): [ToolExchangeMessage, ToolExchangeMessage] {
  const calls = [
    { id: "c1", name: "read", input: { path: "a.ts" } },
    { id: "c2", name: "read", input: { path: "a.ts" } },
  ]
  const results = [
    { id: "c1", name: "read", result: { type: "text", value: "same" } },
    { id: "c2", name: "read", result: { type: "text", value: "same" } },
  ]
  return toolExchange(calls, results)
}
