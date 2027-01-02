import { parseArgs } from "node:util";
import { ERROR_PREFIX } from "../constants";

/** Returns the first value given for a named option, as `--name value` or `--name=value`. */
export function getOptionValue(args: string[], names: string[]): string | undefined {
  const options = Object.fromEntries(
    names.map((name) => [normalizeOptionName(name), { type: "string" as const, multiple: true }]),
  );
  const { values } = parseArgs({ args, options, strict: false, allowPositionals: true });
  for (const name of names) {
    const value = values[normalizeOptionName(name)];
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  }
  return undefined;
}

function normalizeOptionName(name: string): string {
  return name.replace(/^--?/, "");
}

/** Runs a command-line entry point, printing any error with the CLI prefix and exiting 1. */
export function runMain(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`${ERROR_PREFIX} ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
