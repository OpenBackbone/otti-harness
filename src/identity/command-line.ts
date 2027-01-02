import { ERROR_PREFIX } from "../constants";

/** Runs a command-line entry point, printing any error with the CLI prefix and exiting 1. */
export function runMain(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`${ERROR_PREFIX} ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
