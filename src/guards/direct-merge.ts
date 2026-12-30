import { basename } from "node:path"
import {
  ENV_ASSIGNMENT_PATTERN,
  FORGE_MERGE,
  FORGE_MERGE_TOOLS,
  FORGE_PR,
  SHELL_COMMAND_FLAG,
  SHELL_COMMAND_INTRODUCERS,
  SHELL_COMMAND_PREFIXES,
  SHELL_EVAL_COMMAND,
  SHELL_INTERPRETER_COMMANDS,
  SHELL_PREFIX_OPTIONS_WITH_VALUES,
} from "../constants"

/** One simple shell command as its argv tokens, after quote and escape removal. */
type ShellCommand = string[]

/** An open `$(...)`, backtick, or `(...)` subshell; the quote to restore when it closes. */
interface SubstitutionFrame {
  readonly kind: "substitution" | "backtick" | "subshell"
  readonly savedQuote: "'" | '"' | undefined
}

/**
 * Splits a shell command line into simple commands at unquoted separators
 * (`;`, `&`, `|`, newlines, parentheses, redirections, backticks and `$(...)`).
 * Single quotes keep their contents literal; double quotes and backslashes
 * escape the next character. This is tokenisation for the merge guard only,
 * not expansion: `$VAR` tokens stay as written.
 */
function splitShellCommands(command: string): ShellCommand[] {
  const commands: ShellCommand[] = []
  const substitutions: SubstitutionFrame[] = []
  let argv: ShellCommand = []
  let token = ""
  let tokenStarted = false
  let quote: "'" | '"' | undefined

  const endToken = (): void => {
    if (!tokenStarted) return
    argv.push(token)
    token = ""
    tokenStarted = false
  }
  const endCommand = (): void => {
    endToken()
    if (argv.length === 0) return
    commands.push(argv)
    argv = []
  }
  // Inside a substitution the outer quote no longer applies: `$(...)` within
  // double quotes still splits words, so the saved quote resumes at the close.
  const openSubstitution = (kind: SubstitutionFrame["kind"], savedQuote: SubstitutionFrame["savedQuote"]): void => {
    endCommand()
    substitutions.push({ kind, savedQuote })
    quote = undefined
  }
  const closeSubstitution = (kind: SubstitutionFrame["kind"]): boolean => {
    const frame = substitutions.at(-1)
    if (frame === undefined || frame.kind !== kind) return false
    endCommand()
    substitutions.pop()
    quote = frame.savedQuote
    return true
  }

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]
    if (quote === "'") {
      if (character === "'") quote = undefined
      else token += character
      continue
    }
    if (character === "\\") {
      const escaped = command[index + 1]
      if (escaped !== undefined) {
        token += escaped
        tokenStarted = true
        index += 1
      }
      continue
    }
    if (quote === '"') {
      if (character === '"') quote = undefined
      else if (character === "$" && command[index + 1] === "(") {
        openSubstitution("substitution", '"')
        index += 1
      } else if (character === "`") openSubstitution("backtick", '"')
      else {
        token += character
        tokenStarted = true
      }
      continue
    }
    switch (character) {
      case "'":
        quote = "'"
        tokenStarted = true
        break
      case '"':
        quote = '"'
        tokenStarted = true
        break
      case ";":
      case "&":
      case "|":
      case "\n":
      case "<":
      case ">":
        endCommand()
        break
      case "(":
        endCommand()
        substitutions.push({ kind: "subshell", savedQuote: undefined })
        break
      case ")": {
        // A subshell close must not pop an enclosing substitution frame, or
        // the commands after it are swallowed as quoted text.
        const frame = substitutions.at(-1)
        if (frame?.kind === "subshell" || frame?.kind === "substitution") {
          endCommand()
          substitutions.pop()
          quote = frame.savedQuote
        } else endCommand()
        break
      }
      case "`":
        if (!closeSubstitution("backtick")) openSubstitution("backtick", undefined)
        break
      case "{":
        // Brace groups are reserved words: only recognised at command position
        // and followed by a separator. Elsewhere (`echo {a,b}`) they are data.
        if (
          argv.length === 0 &&
          !tokenStarted &&
          (command[index + 1] === undefined || /[\s;&|]/.test(command[index + 1]))
        ) {
          endCommand()
        } else {
          token += character
          tokenStarted = true
        }
        break
      case "}":
        if (argv.length === 0 && !tokenStarted) endCommand()
        else {
          token += character
          tokenStarted = true
        }
        break
      case "$":
        if (command[index + 1] === "(") {
          openSubstitution("substitution", undefined)
          index += 1
        } else {
          token += character
          tokenStarted = true
        }
        break
      case " ":
      case "\t":
      case "\r":
        endToken()
        break
      default:
        token += character
        tokenStarted = true
    }
  }
  endCommand()
  return commands
}

/**
 * Index of the executable token in one simple command: skips leading env
 * assignments, prefix commands such as `env`/`sudo`, and their options.
 */
function getExecutableIndex(argv: readonly string[]): number {
  let index = 0
  while (index < argv.length) {
    const token = argv[index]
    if (ENV_ASSIGNMENT_PATTERN.test(token)) {
      index += 1
      continue
    }
    if (SHELL_COMMAND_INTRODUCERS.includes(token)) {
      index += 1
      continue
    }
    if (!SHELL_COMMAND_PREFIXES.includes(basename(token))) break
    index += 1
    while (index < argv.length) {
      const option = argv[index]
      if (ENV_ASSIGNMENT_PATTERN.test(option)) {
        index += 1
        continue
      }
      if (SHELL_PREFIX_OPTIONS_WITH_VALUES.includes(option)) {
        index += 2
        continue
      }
      if (option.startsWith("-") && option !== "-") {
        index += 1
        continue
      }
      break
    }
  }
  return index
}

/** Whether one simple command runs `gh pr merge` or `gt pr merge`. */
function isDirectForgeMerge(argv: readonly string[]): boolean {
  const index = getExecutableIndex(argv)
  const executable = argv[index]
  if (executable === undefined) return false
  const name = basename(executable)
  if (FORGE_MERGE_TOOLS.includes(name as (typeof FORGE_MERGE_TOOLS)[number])) {
    return argv[index + 1] === FORGE_PR && argv[index + 2] === FORGE_MERGE
  }
  if (SHELL_INTERPRETER_COMMANDS.includes(name as (typeof SHELL_INTERPRETER_COMMANDS)[number])) {
    for (let flagIndex = index + 1; flagIndex < argv.length; flagIndex += 1) {
      if (argv[flagIndex] === SHELL_COMMAND_FLAG) {
        const nested = argv[flagIndex + 1]
        return nested !== undefined && containsDirectForgeMerge(nested)
      }
      if (!argv[flagIndex].startsWith("-")) break
    }
    return false
  }
  if (name === SHELL_EVAL_COMMAND) return containsDirectForgeMerge(argv.slice(index + 1).join(" "))
  return false
}

/**
 * Reports whether a shell command invokes `gh pr merge` or `gt pr merge` as a
 * simple command. Quoting, escapes, env assignments, prefix commands such as
 * `env`, `exec`, and `sudo`, reserved-word introducers such as `if` and `!`,
 * brace groups, subshells, (nested and quoted) command substitution,
 * `bash -c`, and `eval` are followed. Variable expansion, script files, and
 * other interpreters are not, so this stays defence-in-depth behind the task
 * merge preflight.
 */
export function containsDirectForgeMerge(command: string): boolean {
  return splitShellCommands(command).some((argv) => isDirectForgeMerge(argv))
}
