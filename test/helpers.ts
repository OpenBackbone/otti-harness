import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"

import { DEFAULT_REMOTE } from "../src/constants"
import { findTool } from "../src/identity/git"
import {
  FAKE_TOOL_SCRIPT,
  GIT_INIT_ARGUMENTS,
  GIT_REMOTE_ADD_ARGUMENTS,
  TEST_COMMIT_IDENTITY,
  TEST_SHELL_PATH,
  TRACKED_FILE_NAME,
} from "./constants"

/** Callback stored by a fake plugin hook registration. */
export type Hook = (event: Record<string, unknown>) => Promise<void> | void

/** Shape of one tool registered through the fake tool transform. */
export interface FakeToolInfo {
  name: string
  description: string
  input: unknown
  options?: unknown
  execute: (input: unknown, context?: unknown) => Promise<unknown> | unknown
}

/** Inputs for building a fake OpenCode plugin context. */
export interface FakeContextOptions {
  rawOptions?: Record<string, unknown>
  locationDirectory?: string
}

/** Builds a minimal OpenCode plugin context for otti-identity entry tests. */
export function createFakeContext(input: FakeContextOptions = {}) {
  const skills: unknown[] = []
  const tools: FakeToolInfo[] = []
  const hooks: Record<string, Hook> = {}
  const context = {
    options: input.rawOptions ?? {},
    location: { directory: input.locationDirectory ?? "/workspace" },
    skill: {
      transform: async (callback: (editor: { add: (skill: unknown) => void }) => void) => {
        callback({ add: (skill) => skills.push(skill) })
      },
    },
    tool: {
      transform: async (callback: (editor: { add: (tool: FakeToolInfo) => void }) => void) => {
        callback({ add: (tool) => tools.push(tool) })
      },
    },
    shell: {
      hook: async (name: string, callback: Hook) => {
        hooks[name] = callback
      },
    },
  }
  return { context, skills, tools, hooks }
}

/** Sets environment variables for one test and puts the previous values back afterwards. */
/** Saves and restores environment variables around one test. */
export class ToolEnvironment {
  private readonly previous = new Map<string, string | undefined>()

  /** Sets or clears one environment variable for the test. */
  set(name: string, value: string | undefined): void {
    if (!this.previous.has(name)) this.previous.set(name, process.env[name])
    if (value === undefined) {
      delete process.env[name]
      return
    }
    process.env[name] = value
  }

  /** Restores every environment variable touched by this instance. */
  restore(): void {
    for (const [name, value] of this.previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

/** Creates a directory holding an executable stand-in for a tool. */
export function createFakeToolDirectory(parent: string, directoryName: string, toolName: string): string {
  const directory = join(parent, directoryName)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, toolName), FAKE_TOOL_SCRIPT, { mode: 0o755 })
  return directory
}

/** Prepends a directory to the process PATH for one test environment. */
export function prependPath(environment: ToolEnvironment, directory: string): void {
  environment.set("PATH", [directory, process.env.PATH ?? ""].join(delimiter))
}

/** Runs the real git binary in a directory. */
export function runRealGit(cwd: string, args: string[]): void {
  execFileSync(findTool("git"), args, { cwd })
}

/** Commits one change to the tracked file in a checkout. */
export function commitTestChange(cwd: string, content: string): void {
  writeFileSync(join(cwd, TRACKED_FILE_NAME), content)
  runRealGit(cwd, ["add", TRACKED_FILE_NAME])
  runRealGit(cwd, [...TEST_COMMIT_IDENTITY, "commit", "-q", "-m", content])
}

/** Creates a temporary git checkout whose push remote is `url`. */
export function createTestCheckout(parent: string, name: string, url: string): string {
  const path = join(parent, name)
  mkdirSync(path, { recursive: true })
  runRealGit(path, GIT_INIT_ARGUMENTS)
  runRealGit(path, [...GIT_REMOTE_ADD_ARGUMENTS, DEFAULT_REMOTE, url])
  commitTestChange(path, "initial")
  return path
}

/** Runs a shell command and returns its buffered stdout, stderr and exit code. */
export function runShellCommand(command: string) {
  return Bun.spawnSync([TEST_SHELL_PATH, "-c", command], { stdout: "pipe", stderr: "pipe" })
}
