import { ERROR_PREFIX } from "../constants";

/** Length of a shorthand option such as `-R`, which may carry its value attached (`-Rowner/repo`). */
const SHORTHAND_OPTION_LENGTH = 2;

/** Returns every value given for an option, as `--name value`, `--name=value` or `-Nvalue`, in order. */
export function getOptionValues(args: string[], names: string[]): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const value = getOptionValueAt(args, index, names);
    if (value !== undefined) values.push(value);
  }
  return values;
}

/** Returns the first value given for an option, or undefined when it is absent. */
export function getOptionValue(args: string[], names: string[]): string | undefined {
  return getOptionValues(args, names)[0];
}

/** Splits arguments into options and positionals; a value option's next argument is its value, in neither list. */
export function splitArguments(
  args: string[],
  valueOptions: ReadonlySet<string>,
): { options: string[]; positionals: string[] } {
  const options: string[] = [];
  const positionals: string[] = [];
  let skip = false;
  let endOfOptions = false;
  for (const arg of args) {
    if (skip) {
      skip = false;
      continue;
    }
    if (!endOfOptions && arg === "--") {
      endOfOptions = true;
      continue;
    }
    if (endOfOptions || !arg.startsWith("-")) {
      positionals.push(arg);
      continue;
    }
    options.push(arg);
    if (valueOptions.has(arg)) skip = true;
  }
  return { options, positionals };
}

/** Runs a command-line entry point, printing any error with the CLI prefix and exiting 1. */
export function runMain(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`${ERROR_PREFIX} ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}

function getOptionValueAt(args: string[], index: number, names: string[]): string | undefined {
  const arg = args[index];
  for (const name of names) {
    if (arg === name) return args[index + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
    if (isShorthand(name) && arg.startsWith(name)) return arg.slice(name.length);
  }
  return undefined;
}

function isShorthand(name: string): boolean {
  return name.length === SHORTHAND_OPTION_LENGTH && name.startsWith("-") && name !== "--";
}
