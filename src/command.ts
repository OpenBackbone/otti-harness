import { HarnessError } from "./errors"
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

/** Runs commands through Bun on the host's PATH, inheriting the server environment. */
export const bunCommandRunner: CommandRunner = createBunCommandRunner()

/** Environment values a plugin publishes for every command the shared runner spawns. */
let sharedCommandEnvironment: Record<string, string> = {}

/** Publishes environment values for plugin-spawned commands; later registrations merge over earlier ones. */
export function registerSharedCommandEnvironment(values: Record<string, string>): void {
  sharedCommandEnvironment = { ...sharedCommandEnvironment, ...values }
}

function processEnv(environment: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...process.env, ...sharedCommandEnvironment, ...environment }
}

/** Joins the useful part of a failed command's output, preferring stderr. */
export function commandFailureDetail(result: CommandResult): string {
  const detail = `${result.stderr}${result.stdout}`.trim()
  return detail.length > 0 ? detail : `exited with code ${result.exitCode}`
}

/** Runs a command and throws a HarnessError naming the command when it fails. */
export async function runOrThrow(
  runner: CommandRunner,
  command: string,
  args: readonly string[],
  options: { cwd?: string; purpose: string },
): Promise<string> {
  const result = await runner(command, args, { cwd: options.cwd })
  if (result.exitCode !== 0) {
    throw new HarnessError(`${options.purpose} failed: ${commandFailureDetail(result)}`)
  }
  return result.stdout.trim()
}
