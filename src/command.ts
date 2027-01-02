import { COMMAND_NOT_FOUND_EXIT_CODE } from "./constants"

/** Result of one external command. */
export interface CommandResult {
  exitCode: number
  stdout: string
  stderr: string
}

/** Runs an external command in a directory and returns its streams and exit code. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: { cwd?: string },
) => Promise<CommandResult>

/** Creates a runner that inherits the server environment plus the given overrides. */
export function createBunCommandRunner(
  environment: Record<string, string | undefined> = {},
): CommandRunner {
  return async (command, args, options) => {
    let process: ReturnType<typeof Bun.spawn>
    try {
      process = Bun.spawn([command, ...args], {
        cwd: options?.cwd,
        stdout: "pipe",
        stderr: "pipe",
        env: processEnv(environment),
      })
    } catch (error) {
      return {
        exitCode: COMMAND_NOT_FOUND_EXIT_CODE,
        stdout: "",
        stderr: `cannot run ${command}: ${(error as Error).message}`,
      }
    }
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(process.stdout as ReadableStream<Uint8Array>).text(),
      new Response(process.stderr as ReadableStream<Uint8Array>).text(),
      process.exited,
    ])
    return { exitCode, stdout, stderr }
  }
}

/** Environment values a plugin publishes for every command the shared runner spawns. */
let sharedCommandEnvironment: Record<string, string> = {}

/** Publishes environment values for plugin-spawned commands; later registrations merge over earlier ones. */
export function registerSharedCommandEnvironment(values: Record<string, string>): void {
  sharedCommandEnvironment = { ...sharedCommandEnvironment, ...values }
}

function processEnv(environment: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...process.env, ...sharedCommandEnvironment, ...environment }
}
