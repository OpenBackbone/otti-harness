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
 * Single-pass shell tokeniser for the merge guard: splits a command line into
 * simple commands at unquoted separators (`;`, `&`, `|`, newlines,
 * parentheses, redirections, backticks and `$(...)`), removing quotes and
 * escapes. This is tokenisation only, not expansion: `$VAR` tokens stay as
 * written. The scanner state lives on the instance so each character class
 * reads as one small method.
 */
class ShellCommandSplitter {
  private readonly commands: ShellCommand[] = []
  private readonly substitutions: SubstitutionFrame[] = []
  private argv: ShellCommand = []
  private token = ""
  private tokenStarted = false
  private quote: "'" | '"' | undefined
  private source = ""
  private index = 0

  /** Tokenises one command line into its simple commands. */
  split(source: string): ShellCommand[] {
    this.source = source
    while (this.index < this.source.length) this.readNextCharacter()
    this.endCommand()
    return this.commands
  }

  private readNextCharacter(): void {
    const character = this.source[this.index]
    this.index += 1
    if (this.quote === "'") this.readSingleQuotedCharacter(character)
    else if (character === "\\") this.readEscapedCharacter()
    else if (this.quote === '"') this.readDoubleQuotedCharacter(character)
    else this.readUnquotedCharacter(character)
  }

  private readSingleQuotedCharacter(character: string): void {
    if (character === "'") this.quote = undefined
    else this.appendCharacter(character)
  }

  private readEscapedCharacter(): void {
    const escaped = this.source[this.index]
    if (escaped === undefined) return
    this.appendCharacter(escaped)
    this.index += 1
  }

  private readDoubleQuotedCharacter(character: string): void {
    if (character === '"') this.quote = undefined
    else if (character === "$" && this.source[this.index] === "(") {
      this.openSubstitution("substitution", '"')
      this.index += 1
    }
    else if (character === "`") this.openSubstitution("backtick", '"')
    else this.appendCharacter(character)
  }

  private readUnquotedCharacter(character: string): void {
    switch (character) {
      case "'":
        this.quote = "'"
        this.tokenStarted = true
        break
      case '"':
        this.quote = '"'
        this.tokenStarted = true
        break
      case ";":
      case "&":
      case "|":
      case "\n":
      case "<":
      case ">":
        this.endCommand()
        break
      case "(":
        this.endCommand()
        this.substitutions.push({ kind: "subshell", savedQuote: undefined })
        break
      case ")":
        this.closeParenthesis()
        break
      case "`":
        if (!this.closeSubstitution("backtick")) this.openSubstitution("backtick", undefined)
        break
      case "{":
        this.readBraceCharacter(character, true)
        break
      case "}":
        this.readBraceCharacter(character, false)
        break
      case "$":
        this.readDollarCharacter()
        break
      case " ":
      case "\t":
      case "\r":
        this.endToken()
        break
      default:
        this.appendCharacter(character)
    }
  }

  private readDollarCharacter(): void {
    if (this.source[this.index] !== "(") {
      this.appendCharacter("$")
      return
    }
    this.openSubstitution("substitution", undefined)
    this.index += 1
  }

  private readBraceCharacter(character: string, opening: boolean): void {
    // Brace groups are reserved words: `{` needs command position plus a
    // following separator, `}` needs command position. Elsewhere the brace
    // is an ordinary argument character (`echo {a,b}`).
    const atCommandPosition = this.argv.length === 0 && !this.tokenStarted
    const followedBySeparator =
      this.source[this.index] === undefined || /[\s;&|]/.test(this.source[this.index])
    if (atCommandPosition && (!opening || followedBySeparator)) this.endCommand()
    else this.appendCharacter(character)
  }

  private appendCharacter(character: string): void {
    this.token += character
    this.tokenStarted = true
  }

  private endToken(): void {
    if (!this.tokenStarted) return
    this.argv.push(this.token)
    this.token = ""
    this.tokenStarted = false
  }

  private endCommand(): void {
    this.endToken()
    if (this.argv.length === 0) return
    this.commands.push(this.argv)
    this.argv = []
  }

  // Inside a substitution the outer quote no longer applies: `$(...)` within
  // double quotes still splits words, so the saved quote resumes at the close.
  private openSubstitution(kind: SubstitutionFrame["kind"], savedQuote: SubstitutionFrame["savedQuote"]): void {
    this.endCommand()
    this.substitutions.push({ kind, savedQuote })
    this.quote = undefined
  }

  private closeSubstitution(kind: SubstitutionFrame["kind"]): boolean {
    const frame = this.substitutions.at(-1)
    if (frame === undefined || frame.kind !== kind) return false
    this.endCommand()
    this.substitutions.pop()
    this.quote = frame.savedQuote
    return true
  }

  private closeParenthesis(): void {
    // A subshell close must not pop an enclosing substitution frame, or the
    // commands after it are swallowed as quoted text.
    const frame = this.substitutions.at(-1)
    if (frame?.kind === "subshell" || frame?.kind === "substitution") {
      this.endCommand()
      this.substitutions.pop()
      this.quote = frame.savedQuote
      return
    }
    this.endCommand()
  }
}

/** Splits a shell command line into simple commands; see ShellCommandSplitter. */
function splitShellCommands(command: string): ShellCommand[] {
  return new ShellCommandSplitter().split(command)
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
