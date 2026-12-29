import { commandFailureDetail, runOrThrow, type CommandRunner } from "../command"
import {
  ARG_BASE,
  ARG_BODY,
  ARG_DELETE_BRANCH,
  ARG_HEAD,
  ARG_MATCH_HEAD_COMMIT,
  ARG_TITLE,
  CHECKS_JSON_FIELDS,
  FLAG_JSON,
  FLAG_YES,
  FORGE_CHECKS,
  FORGE_COMMENT,
  FORGE_CREATE,
  FORGE_GITEA,
  FORGE_GITHUB,
  FORGE_ISSUE,
  FORGE_JSON_SUCCESS_STATES,
  FORGE_LOCAL,
  FORGE_MERGE,
  FORGE_PR,
  FORGE_VIEW,
  GITHUB_HOSTNAME,
  GITHUB_PR_JSON_FIELDS,
  GITEA_PR_JSON_FIELDS,
  ISSUE_JSON_FIELDS,
  ISSUE_URL_PATH_PATTERN,
  MERGE_METHOD_FLAGS,
  PR_URL_NUMBER_PATTERN,
  TASK_REF_PATTERN,
  TASK_REF_SEPARATOR,
} from "../constants"
import { HarnessError } from "../errors"
import type { BinariesOptions } from "../options"

export interface ForgeCallOptions {
  cwd: string
  binaries: BinariesOptions
}

/** A task reference parsed from `owner/repo#N` or an issue URL. */
export interface TaskReference {
  repo: string
  number: number
  url?: string
  host?: string
}

export interface ForgeIssue {
  state: string
  title: string
  labels: string[]
}

export interface ForgePullRequest {
  number: number
  url: string
  headSHA: string
  state: "open" | "merged" | "closed"
  labels: string[]
  body: string
}

export interface ForgeChecks {
  green: boolean
  detail: string
}

export interface CreatePullRequestInput {
  title: string
  body: string
  base: string
  head: string
}

export interface MergePullRequestInput {
  number: number
  sha: string
  method: string
  deleteBranch: boolean
}

/** Forge operations the task workflow needs, implemented over each host's CLI. */
export interface Forge {
  readonly name: string
  viewIssue(ref: string, options: ForgeCallOptions): Promise<ForgeIssue>
  commentIssue(ref: string, body: string, options: ForgeCallOptions): Promise<void>
  createPullRequest(input: CreatePullRequestInput, options: ForgeCallOptions): Promise<ForgePullRequest>
  viewPullRequest(number: number, options: ForgeCallOptions): Promise<ForgePullRequest>
  commentPullRequest(number: number, body: string, options: ForgeCallOptions): Promise<void>
  getChecks(number: number, options: ForgeCallOptions): Promise<ForgeChecks>
  mergePullRequest(input: MergePullRequestInput, options: ForgeCallOptions): Promise<void>
}

/** Parses a task reference written as `owner/repo#N` or an issue URL. */
export function parseTaskRef(taskRef: string): TaskReference | undefined {
  const trimmed = taskRef.trim()
  const qualified = TASK_REF_PATTERN.exec(trimmed)
  if (qualified) return { repo: qualified[1], number: Number(qualified[2]) }
  try {
    const url = new URL(trimmed)
    const match = ISSUE_URL_PATH_PATTERN.exec(url.pathname)
    if (!match) return undefined
    return {
      repo: `${match[1]}/${match[2]}`,
      number: Number(match[3]),
      url: url.toString(),
      host: url.hostname.toLowerCase(),
    }
  } catch {
    return undefined
  }
}

/** Parses a pull request number printed in a URL. */
function getPullRequestNumberFromUrl(url: string): number | undefined {
  const match = PR_URL_NUMBER_PATTERN.exec(url.trim())
  return match ? Number(match[1]) : undefined
}

/** Parses JSON produced by a forge CLI, turning malformed output into a clear error. */
function parseJsonOutput<T>(output: string, purpose: string): T {
  try {
    return JSON.parse(output) as T
  } catch {
    throw new HarnessError(`${purpose} returned invalid JSON: ${output.slice(0, 200)}`)
  }
}

function normalizeLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((label) => {
      if (typeof label === "string") return label
      if (label && typeof label === "object" && typeof (label as { name?: unknown }).name === "string") {
        return (label as { name: string }).name
      }
      return undefined
    })
    .filter((label): label is string => label !== undefined)
}

function normalizeState(raw: unknown, merged?: unknown): "open" | "merged" | "closed" {
  const state = String(raw ?? "").toLowerCase()
  if (merged === true || state === "merged") return "merged"
  if (state === "closed") return "closed"
  return "open"
}

/** Checks whether every reported check is successful; no checks is not green. */
export function evaluateChecks(checks: ReadonlyArray<{ name?: string; state?: string }>): ForgeChecks {
  if (checks.length === 0) return { green: false, detail: "no checks reported" }
  const failed = checks.filter(
    (check) => !FORGE_JSON_SUCCESS_STATES.has(String(check.state ?? "").toLowerCase()),
  )
  if (failed.length === 0) return { green: true, detail: "all checks passed" }
  return {
    green: false,
    detail: failed.map((check) => `${check.name ?? "check"}=${check.state ?? "unknown"}`).join(", "),
  }
}

class LocalForge implements Forge {
  readonly name = FORGE_LOCAL

  async viewIssue(): Promise<ForgeIssue> {
    return { state: "open", title: "", labels: [] }
  }

  async commentIssue(): Promise<void> {}

  async createPullRequest(): Promise<ForgePullRequest> {
    return { number: 0, url: "", headSHA: "", state: "open", labels: [], body: "" }
  }

  async viewPullRequest(): Promise<ForgePullRequest> {
    return { number: 0, url: "", headSHA: "", state: "open", labels: [], body: "" }
  }

  async commentPullRequest(): Promise<void> {}

  async getChecks(): Promise<ForgeChecks> {
    return { green: true, detail: "local forge has no checks" }
  }

  async mergePullRequest(): Promise<void> {}
}

class GithubForge implements Forge {
  readonly name = FORGE_GITHUB

  constructor(private readonly runner: CommandRunner) {}

  private issueUrl(ref: string): string {
    const parsed = parseTaskRef(ref)
    if (!parsed) throw new HarnessError(`invalid task reference: ${ref}`)
    return parsed.url ?? `https://${GITHUB_HOSTNAME}/${parsed.repo}/issues/${parsed.number}`
  }

  async viewIssue(ref: string, options: ForgeCallOptions): Promise<ForgeIssue> {
    const output = await runOrThrow(
      this.runner,
      options.binaries.gh,
      [FORGE_ISSUE, FORGE_VIEW, this.issueUrl(ref), FLAG_JSON, ISSUE_JSON_FIELDS],
      { cwd: options.cwd, purpose: "gh issue view" },
    )
    const issue = parseJsonOutput<{ state?: unknown; title?: unknown; labels?: unknown }>(
      output,
      "gh issue view",
    )
    return {
      state: String(issue.state ?? "").toLowerCase(),
      title: String(issue.title ?? ""),
      labels: normalizeLabels(issue.labels),
    }
  }

  async commentIssue(ref: string, body: string, options: ForgeCallOptions): Promise<void> {
    await runOrThrow(
      this.runner,
      options.binaries.gh,
      [FORGE_ISSUE, FORGE_COMMENT, this.issueUrl(ref), ARG_BODY, body],
      { cwd: options.cwd, purpose: "gh issue comment" },
    )
  }

  async createPullRequest(input: CreatePullRequestInput, options: ForgeCallOptions): Promise<ForgePullRequest> {
    const url = await runOrThrow(
      this.runner,
      options.binaries.gh,
      [FORGE_PR, FORGE_CREATE, ARG_TITLE, input.title, ARG_BODY, input.body, ARG_BASE, input.base, ARG_HEAD, input.head],
      { cwd: options.cwd, purpose: "gh pr create" },
    )
    const number = getPullRequestNumberFromUrl(url.split("\n").filter(Boolean).pop() ?? "")
    if (!number) throw new HarnessError(`could not parse pull request number from gh output: ${url}`)
    return this.viewPullRequest(number, options)
  }

  async viewPullRequest(number: number, options: ForgeCallOptions): Promise<ForgePullRequest> {
    const output = await runOrThrow(
      this.runner,
      options.binaries.gh,
      [FORGE_PR, FORGE_VIEW, String(number), FLAG_JSON, GITHUB_PR_JSON_FIELDS],
      { cwd: options.cwd, purpose: "gh pr view" },
    )
    const pull = parseJsonOutput<{
      number?: number
      url?: string
      headRefOid?: string
      state?: string
      labels?: unknown
      body?: string
    }>(output, "gh pr view")
    return {
      number: pull.number ?? number,
      url: pull.url ?? "",
      headSHA: pull.headRefOid ?? "",
      state: normalizeState(pull.state),
      labels: normalizeLabels(pull.labels),
      body: pull.body ?? "",
    }
  }

  async commentPullRequest(number: number, body: string, options: ForgeCallOptions): Promise<void> {
    await runOrThrow(this.runner, options.binaries.gh, [FORGE_PR, FORGE_COMMENT, String(number), ARG_BODY, body], {
      cwd: options.cwd,
      purpose: "gh pr comment",
    })
  }

  async getChecks(number: number, options: ForgeCallOptions): Promise<ForgeChecks> {
    const result = await this.runner(
      options.binaries.gh,
      [FORGE_PR, FORGE_CHECKS, String(number), FLAG_JSON, CHECKS_JSON_FIELDS],
      { cwd: options.cwd },
    )
    try {
      return evaluateChecks(parseJsonOutput<Array<{ name?: string; state?: string }>>(result.stdout, "gh pr checks"))
    } catch (error) {
      return { green: false, detail: result.exitCode === 0 ? (error as Error).message : commandFailureDetail(result) }
    }
  }

  async mergePullRequest(input: MergePullRequestInput, options: ForgeCallOptions): Promise<void> {
    const args = [FORGE_PR, FORGE_MERGE, String(input.number), ARG_MATCH_HEAD_COMMIT, input.sha]
    const methodFlag = MERGE_METHOD_FLAGS[input.method]
    if (methodFlag) args.push(methodFlag)
    if (input.deleteBranch) args.push(ARG_DELETE_BRANCH)
    await runOrThrow(this.runner, options.binaries.gh, args, { cwd: options.cwd, purpose: "gh pr merge" })
  }
}

class GiteaForge implements Forge {
  readonly name = FORGE_GITEA

  constructor(private readonly runner: CommandRunner) {}

  private issueArgument(ref: string): string {
    const parsed = parseTaskRef(ref)
    if (!parsed) throw new HarnessError(`invalid task reference: ${ref}`)
    if (parsed.url) return parsed.url
    return `${parsed.repo}${TASK_REF_SEPARATOR}${parsed.number}`
  }

  async viewIssue(ref: string, options: ForgeCallOptions): Promise<ForgeIssue> {
    const output = await runOrThrow(
      this.runner,
      options.binaries.gt,
      [FORGE_ISSUE, FORGE_VIEW, this.issueArgument(ref), FLAG_JSON, ISSUE_JSON_FIELDS],
      { cwd: options.cwd, purpose: "gt issue view" },
    )
    const issue = parseJsonOutput<{ state?: unknown; title?: unknown; labels?: unknown }>(
      output,
      "gt issue view",
    )
    return {
      state: String(issue.state ?? "").toLowerCase(),
      title: String(issue.title ?? ""),
      labels: normalizeLabels(issue.labels),
    }
  }

  async commentIssue(ref: string, body: string, options: ForgeCallOptions): Promise<void> {
    await runOrThrow(
      this.runner,
      options.binaries.gt,
      [FORGE_ISSUE, FORGE_COMMENT, this.issueArgument(ref), ARG_BODY, body, FLAG_YES],
      { cwd: options.cwd, purpose: "gt issue comment" },
    )
  }

  async createPullRequest(input: CreatePullRequestInput, options: ForgeCallOptions): Promise<ForgePullRequest> {
    const url = await runOrThrow(
      this.runner,
      options.binaries.gt,
      [
        FORGE_PR,
        FORGE_CREATE,
        ARG_TITLE,
        input.title,
        ARG_BODY,
        input.body,
        ARG_BASE,
        input.base,
        ARG_HEAD,
        input.head,
        FLAG_YES,
      ],
      { cwd: options.cwd, purpose: "gt pr create" },
    )
    const number = getPullRequestNumberFromUrl(url.split("\n").filter(Boolean).pop() ?? "")
    if (!number) throw new HarnessError(`could not parse pull request number from gt output: ${url}`)
    return this.viewPullRequest(number, options)
  }

  async viewPullRequest(number: number, options: ForgeCallOptions): Promise<ForgePullRequest> {
    const output = await runOrThrow(
      this.runner,
      options.binaries.gt,
      [FORGE_PR, FORGE_VIEW, String(number), FLAG_JSON, GITEA_PR_JSON_FIELDS],
      { cwd: options.cwd, purpose: "gt pr view" },
    )
    const pull = parseJsonOutput<{
      number?: number
      url?: string
      head_sha?: string
      state?: string
      labels?: unknown
      merged?: boolean
      body?: string
    }>(output, "gt pr view")
    return {
      number: pull.number ?? number,
      url: pull.url ?? "",
      headSHA: pull.head_sha ?? "",
      state: normalizeState(pull.state, pull.merged),
      labels: normalizeLabels(pull.labels),
      body: pull.body ?? "",
    }
  }

  async commentPullRequest(number: number, body: string, options: ForgeCallOptions): Promise<void> {
    await runOrThrow(
      this.runner,
      options.binaries.gt,
      [FORGE_PR, FORGE_COMMENT, String(number), ARG_BODY, body, FLAG_YES],
      { cwd: options.cwd, purpose: "gt pr comment" },
    )
  }

  async getChecks(number: number, options: ForgeCallOptions): Promise<ForgeChecks> {
    const result = await this.runner(
      options.binaries.gt,
      [FORGE_PR, FORGE_CHECKS, String(number), FLAG_JSON, CHECKS_JSON_FIELDS],
      { cwd: options.cwd },
    )
    try {
      return evaluateChecks(parseJsonOutput<Array<{ name?: string; state?: string }>>(result.stdout, "gt pr checks"))
    } catch (error) {
      return { green: false, detail: result.exitCode === 0 ? (error as Error).message : commandFailureDetail(result) }
    }
  }

  async mergePullRequest(input: MergePullRequestInput, options: ForgeCallOptions): Promise<void> {
    const args = [FORGE_PR, FORGE_MERGE, String(input.number), ARG_MATCH_HEAD_COMMIT, input.sha]
    const methodFlag = MERGE_METHOD_FLAGS[input.method]
    if (methodFlag) args.push(methodFlag)
    if (input.deleteBranch) args.push(ARG_DELETE_BRANCH)
    args.push(FLAG_YES)
    await runOrThrow(this.runner, options.binaries.gt, args, { cwd: options.cwd, purpose: "gt pr merge" })
  }
}

/** Returns the forge adapter for a detected forge name. */
export function createForge(name: string, runner: CommandRunner): Forge {
  switch (name) {
    case FORGE_GITHUB:
      return new GithubForge(runner)
    case FORGE_GITEA:
      return new GiteaForge(runner)
    case FORGE_LOCAL:
      return new LocalForge()
    default:
      throw new HarnessError(`unknown forge: ${name}`)
  }
}
