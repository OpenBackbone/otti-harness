import { commandFailureDetail, runOrThrow, type CommandRunner } from "../command"
import {
  ARG_BASE,
  ARG_BODY,
  ARG_COMMENT,
  ARG_DELETE_BRANCH,
  ARG_HEAD,
  ARG_LABEL,
  ARG_LIMIT,
  ARG_MATCH_HEAD_COMMIT,
  ARG_METHOD,
  ARG_RAW_FIELD,
  ARG_TITLE,
  CHECKS_JSON_FIELDS,
  DEFAULT_ISSUE_COMMENTS_LIMIT,
  FLAG_JSON,
  FLAG_PAGINATE,
  FLAG_SLURP,
  FLAG_YES,
  FORGE_API,
  FORGE_API_USER_ENDPOINT,
  FORGE_CHECKS,
  FORGE_CLOSE,
  FORGE_COMMENT,
  FORGE_CREATE,
  FORGE_EDIT_SUBCOMMAND,
  FORGE_GITEA,
  FORGE_GITHUB,
  FORGE_ISSUE,
  FORGE_JSON_SUCCESS_STATES,
  FORGE_LIST,
  FORGE_LOCAL,
  FORGE_MERGE,
  FORGE_PR,
  FORGE_VIEW,
  GITEA_ISSUE_COMMENTS_JSON_FIELDS,
  GITEA_PR_JSON_FIELDS,
  GITHUB_API_BODY_FIELD_PREFIX,
  GITHUB_HOSTNAME,
  GITHUB_ISSUE_COMMENTS_PER_PAGE,
  GITHUB_PR_JSON_FIELDS,
  HTTP_METHOD_PATCH,
  ISSUE_JSON_FIELDS,
  ISSUE_URL_PATH_PATTERN,
  LOCAL_ISSUE_REF,
  MERGE_METHOD_FLAGS,
  PR_URL_NUMBER_PATTERN,
  TASK_REF_PATTERN,
  TASK_REF_SEPARATOR,
} from "../constants"
import { HarnessError } from "../errors"
import type { BinariesOptions } from "../options"
import { isStateCommentBody } from "./state-comment"

export interface ForgeCallOptions {
  cwd: string
  binaries: BinariesOptions
  /** Optional trusted login of the authenticated bot, used when `api user` is unavailable (e.g. GitHub App tokens). */
  expectedAuthor?: string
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
  body: string
  author: string
}

export interface ForgePullRequest {
  number: number
  url: string
  headSHA: string
  baseBranch: string
  state: "open" | "merged" | "closed"
  labels: string[]
  body: string
}

export interface ForgeChecks {
  green: boolean
  detail: string
}

export interface CreateIssueInput {
  title: string
  body: string
  labels?: string[]
}

/** Reference returned after creating a new forge issue. */
export interface CreatedIssue {
  ref: string
  number: number
  url: string
}

/** One comment returned when listing an issue's comment thread. */
export interface ForgeIssueComment {
  id: number | string
  author: string
  body: string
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
  createIssue(input: CreateIssueInput, options: ForgeCallOptions): Promise<CreatedIssue>
  viewIssue(ref: string, options: ForgeCallOptions): Promise<ForgeIssue>
  commentIssue(ref: string, body: string, options: ForgeCallOptions): Promise<void>
  listIssueComments(ref: string, options: ForgeCallOptions): Promise<ForgeIssueComment[]>
  upsertStateComment(ref: string, marker: string, body: string, options: ForgeCallOptions): Promise<void>
  closeIssue(ref: string, comment: string | undefined, options: ForgeCallOptions): Promise<void>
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

/** Normalizes an issue author reported as a login string (`gt`) or `{ login }` object (`gh`). */
export function normalizeIssueAuthor(raw: unknown): string {
  if (typeof raw === "string") return raw.trim()
  if (raw && typeof raw === "object" && typeof (raw as { login?: unknown }).login === "string") {
    return (raw as { login: string }).login.trim()
  }
  return ""
}

function normalizeState(raw: unknown, merged?: unknown): "open" | "merged" | "closed" {
  const state = String(raw ?? "").toLowerCase()
  if (merged === true || state === "merged") return "merged"
  if (state === "closed") return "closed"
  return "open"
}

function normalizeCommentId(raw: unknown): number | string {
  if (typeof raw === "number" && Number.isSafeInteger(raw)) return raw
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim()
  return ""
}

function normalizeIssueComment(raw: unknown, purpose: string): ForgeIssueComment {
  if (!raw || typeof raw !== "object" || typeof (raw as { body?: unknown }).body !== "string") {
    throw new HarnessError(`${purpose} returned invalid comment entry`)
  }
  const entry = raw as { id?: unknown; databaseId?: unknown; author?: unknown; user?: unknown; body: string }
  return {
    id: normalizeCommentId(entry.id ?? entry.databaseId),
    author: normalizeIssueAuthor(entry.author ?? entry.user),
    body: entry.body,
  }
}

function flattenCommentPages(raw: unknown, purpose: string): unknown[] {
  if (!Array.isArray(raw)) throw new HarnessError(`${purpose} returned non-array JSON`)
  const entries: unknown[] = []
  for (const item of raw) {
    if (Array.isArray(item)) {
      entries.push(...item)
    } else {
      entries.push(item)
    }
  }
  return entries
}

function parsePositiveCommentId(id: number | string): number | undefined {
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return id
  if (typeof id === "string" && /^[1-9][0-9]*$/.test(id)) return Number(id)
  return undefined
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

  async createIssue(): Promise<CreatedIssue> {
    return { ref: LOCAL_ISSUE_REF, number: 0, url: "" }
  }

  async viewIssue(): Promise<ForgeIssue> {
    return { state: "open", title: "", labels: [], body: "", author: "" }
  }

  async commentIssue(): Promise<void> {}

  async listIssueComments(): Promise<ForgeIssueComment[]> {
    return []
  }

  async upsertStateComment(): Promise<void> {}

  async closeIssue(): Promise<void> {}

  async createPullRequest(): Promise<ForgePullRequest> {
    return { number: 0, url: "", headSHA: "", baseBranch: "", state: "open", labels: [], body: "" }
  }

  async viewPullRequest(): Promise<ForgePullRequest> {
    return { number: 0, url: "", headSHA: "", baseBranch: "", state: "open", labels: [], body: "" }
  }

  async commentPullRequest(): Promise<void> {}

  async getChecks(): Promise<ForgeChecks> {
    return { green: true, detail: "local forge has no checks" }
  }

  async mergePullRequest(): Promise<void> {}
}

class CliForge implements Forge {
  readonly name: string

  constructor(
    private readonly runner: CommandRunner,
    private readonly kind: typeof FORGE_GITHUB | typeof FORGE_GITEA,
  ) {
    this.name = kind
  }

  private get binaryKey(): "gh" | "gt" {
    return this.kind === FORGE_GITHUB ? "gh" : "gt"
  }

  private get purposePrefix(): string {
    return this.binaryKey
  }

  private get yesArgs(): readonly string[] {
    return this.kind === FORGE_GITEA ? [FLAG_YES] : []
  }

  private binary(options: ForgeCallOptions): string {
    return options.binaries[this.binaryKey]
  }

  private issueArgument(ref: string): string {
    const parsed = parseTaskRef(ref)
    if (!parsed) throw new HarnessError(`invalid task reference: ${ref}`)
    if (parsed.url) return parsed.url
    if (this.kind === FORGE_GITHUB) {
      return `https://${GITHUB_HOSTNAME}/${parsed.repo}/issues/${parsed.number}`
    }
    return `${parsed.repo}${TASK_REF_SEPARATOR}${parsed.number}`
  }

  private run(
    options: ForgeCallOptions,
    args: string[],
    command: string,
    withYes = false,
  ): Promise<string> {
    const fullArgs = withYes ? [...args, ...this.yesArgs] : args
    return runOrThrow(this.runner, this.binary(options), fullArgs, {
      cwd: options.cwd,
      purpose: `${this.purposePrefix} ${command}`,
    })
  }

  async createIssue(input: CreateIssueInput, options: ForgeCallOptions): Promise<CreatedIssue> {
    const title = input.title.trim()
    if (title.length === 0) throw new HarnessError("issue title must not be empty")
    const args = [FORGE_ISSUE, FORGE_CREATE, ARG_TITLE, title, ARG_BODY, input.body]
    for (const label of input.labels ?? []) {
      if (label.trim().length > 0) args.push(ARG_LABEL, label.trim())
    }
    const output = await this.run(options, args, "issue create")
    const url = output.split("\n").map((line) => line.trim()).filter(Boolean).pop() ?? ""
    const parsed = parseTaskRef(url)
    if (!parsed) {
      throw new HarnessError(`could not parse issue reference from ${this.purposePrefix} output: ${output}`)
    }
    return {
      ref: `${parsed.repo}${TASK_REF_SEPARATOR}${parsed.number}`,
      number: parsed.number,
      url: parsed.url ?? url,
    }
  }

  async viewIssue(ref: string, options: ForgeCallOptions): Promise<ForgeIssue> {
    const output = await this.run(
      options,
      [FORGE_ISSUE, FORGE_VIEW, this.issueArgument(ref), FLAG_JSON, ISSUE_JSON_FIELDS],
      "issue view",
    )
    const issue = parseJsonOutput<{
      state?: unknown
      title?: unknown
      labels?: unknown
      body?: unknown
      author?: unknown
    }>(
      output,
      `${this.purposePrefix} issue view`,
    )
    if (typeof issue.body !== "string") {
      throw new HarnessError(`${this.purposePrefix} issue view returned missing or invalid body`)
    }
    return {
      state: String(issue.state ?? "").toLowerCase(),
      title: String(issue.title ?? ""),
      labels: normalizeLabels(issue.labels),
      body: issue.body,
      author: normalizeIssueAuthor(issue.author),
    }
  }

  async commentIssue(ref: string, body: string, options: ForgeCallOptions): Promise<void> {
    await this.run(
      options,
      [FORGE_ISSUE, FORGE_COMMENT, this.issueArgument(ref), ARG_BODY, body],
      "issue comment",
      true,
    )
  }

  async listIssueComments(ref: string, options: ForgeCallOptions): Promise<ForgeIssueComment[]> {
    if (this.kind === FORGE_GITEA) {
      const purpose = `${this.purposePrefix} issue comment list`
      const output = await this.run(
        options,
        [
          FORGE_ISSUE,
          FORGE_COMMENT,
          FORGE_LIST,
          this.issueArgument(ref),
          ARG_LIMIT,
          DEFAULT_ISSUE_COMMENTS_LIMIT,
          FLAG_JSON,
          GITEA_ISSUE_COMMENTS_JSON_FIELDS,
        ],
        "issue comment list",
      )
      const parsed = parseJsonOutput<unknown>(output, purpose)
      if (parsed === null) return []
      if (!Array.isArray(parsed)) throw new HarnessError(`${purpose} returned non-array JSON`)
      return parsed.map((entry) => normalizeIssueComment(entry, purpose))
    }
    const parsedRef = parseTaskRef(ref)
    if (!parsedRef) throw new HarnessError(`invalid task reference: ${ref}`)
    const purpose = `${this.purposePrefix} api issue comments`
    const endpoint = `repos/${parsedRef.repo}/issues/${parsedRef.number}/comments?per_page=${GITHUB_ISSUE_COMMENTS_PER_PAGE}`
    const output = await this.run(
      options,
      [FORGE_API, FLAG_PAGINATE, FLAG_SLURP, endpoint],
      "api issue comments",
    )
    const parsed = parseJsonOutput<unknown>(output, purpose)
    return flattenCommentPages(parsed, purpose).map((entry) => normalizeIssueComment(entry, purpose))
  }

  private async resolveCurrentAuthor(options: ForgeCallOptions): Promise<string | undefined> {
    const explicit = options.expectedAuthor?.trim().toLowerCase()
    if (explicit) return explicit
    const result = await this.runner(
      this.binary(options),
      [FORGE_API, FORGE_API_USER_ENDPOINT],
      { cwd: options.cwd },
    )
    if (result.exitCode !== 0) return undefined
    try {
      const parsed = JSON.parse(result.stdout) as { login?: unknown }
      const login = normalizeIssueAuthor(parsed).toLowerCase()
      return login.length > 0 ? login : undefined
    } catch {
      return undefined
    }
  }

  async upsertStateComment(
    ref: string,
    marker: string,
    body: string,
    options: ForgeCallOptions,
  ): Promise<void> {
    if (marker.trim().length === 0) throw new HarnessError("state comment marker must not be empty")
    const comments = await this.listIssueComments(ref, options)
    const managed = comments.filter((comment) => isStateCommentBody(comment.body, marker))
    if (managed.length === 0) {
      await this.commentIssue(ref, body, options)
      return
    }
    const owner = await this.resolveCurrentAuthor(options)
    if (!owner) {
      throw new HarnessError(
        `cannot verify managed state comment ownership on ${this.kind}; refusing to edit without authenticated author`,
      )
    }
    let matched: ForgeIssueComment | undefined
    for (let index = managed.length - 1; index >= 0; index -= 1) {
      if (managed[index].author.toLowerCase() === owner) {
        matched = managed[index]
        break
      }
    }
    if (!matched) {
      await this.commentIssue(ref, body, options)
      return
    }
    if (this.kind === FORGE_GITEA) {
      if (matched.id === "") {
        throw new HarnessError("cannot update Gitea state comment in place: managed comment is missing an ID")
      }
      await this.run(
        options,
        [FORGE_ISSUE, FORGE_COMMENT, FORGE_EDIT_SUBCOMMAND, String(matched.id), ARG_BODY, body],
        "issue comment edit",
      )
      return
    }
    const parsedRef = parseTaskRef(ref)
    if (!parsedRef) throw new HarnessError(`invalid task reference: ${ref}`)
    const commentId = parsePositiveCommentId(matched.id)
    if (commentId === undefined) {
      throw new HarnessError(
        `cannot update GitHub state comment in place: managed comment ID ${String(matched.id)} is not a numeric REST ID`,
      )
    }
    const endpoint = `repos/${parsedRef.repo}/issues/comments/${commentId}`
    await this.run(
      options,
      [FORGE_API, ARG_METHOD, HTTP_METHOD_PATCH, endpoint, ARG_RAW_FIELD, `${GITHUB_API_BODY_FIELD_PREFIX}${body}`],
      "api issue comment patch",
    )
  }

  async closeIssue(
    ref: string,
    comment: string | undefined,
    options: ForgeCallOptions,
  ): Promise<void> {
    const args = [FORGE_ISSUE, FORGE_CLOSE, this.issueArgument(ref)]
    const trimmed = comment?.trim()
    if (trimmed) args.push(ARG_COMMENT, trimmed)
    await this.run(options, args, "issue close")
  }

  async createPullRequest(input: CreatePullRequestInput, options: ForgeCallOptions): Promise<ForgePullRequest> {
    const url = await this.run(
      options,
      [FORGE_PR, FORGE_CREATE, ARG_TITLE, input.title, ARG_BODY, input.body, ARG_BASE, input.base, ARG_HEAD, input.head],
      "pr create",
      true,
    )
    const number = getPullRequestNumberFromUrl(url.split("\n").filter(Boolean).pop() ?? "")
    if (!number) {
      throw new HarnessError(`could not parse pull request number from ${this.purposePrefix} output: ${url}`)
    }
    return this.viewPullRequest(number, options)
  }

  async viewPullRequest(number: number, options: ForgeCallOptions): Promise<ForgePullRequest> {
    const fields = this.kind === FORGE_GITHUB ? GITHUB_PR_JSON_FIELDS : GITEA_PR_JSON_FIELDS
    const output = await this.run(
      options,
      [FORGE_PR, FORGE_VIEW, String(number), FLAG_JSON, fields],
      "pr view",
    )
    const pull = parseJsonOutput<{
      number?: number
      url?: string
      headRefOid?: string
      head_sha?: string
      baseRefName?: string
      base?: string
      state?: string
      labels?: unknown
      merged?: boolean
      body?: string
    }>(output, `${this.purposePrefix} pr view`)
    return {
      number: pull.number ?? number,
      url: pull.url ?? "",
      headSHA: (this.kind === FORGE_GITHUB ? pull.headRefOid : pull.head_sha) ?? "",
      baseBranch: (this.kind === FORGE_GITHUB ? pull.baseRefName : pull.base) ?? "",
      state: normalizeState(pull.state, pull.merged),
      labels: normalizeLabels(pull.labels),
      body: pull.body ?? "",
    }
  }

  async commentPullRequest(number: number, body: string, options: ForgeCallOptions): Promise<void> {
    await this.run(
      options,
      [FORGE_PR, FORGE_COMMENT, String(number), ARG_BODY, body],
      "pr comment",
      true,
    )
  }

  async getChecks(number: number, options: ForgeCallOptions): Promise<ForgeChecks> {
    const result = await this.runner(
      this.binary(options),
      [FORGE_PR, FORGE_CHECKS, String(number), FLAG_JSON, CHECKS_JSON_FIELDS],
      { cwd: options.cwd },
    )
    const purpose = `${this.purposePrefix} pr checks`
    try {
      return evaluateChecks(parseJsonOutput<Array<{ name?: string; state?: string }>>(result.stdout, purpose))
    } catch (error) {
      return { green: false, detail: result.exitCode === 0 ? (error as Error).message : commandFailureDetail(result) }
    }
  }

  async mergePullRequest(input: MergePullRequestInput, options: ForgeCallOptions): Promise<void> {
    const args = [FORGE_PR, FORGE_MERGE, String(input.number), ARG_MATCH_HEAD_COMMIT, input.sha]
    const methodFlag = MERGE_METHOD_FLAGS[input.method]
    if (methodFlag) args.push(methodFlag)
    if (input.deleteBranch) args.push(ARG_DELETE_BRANCH)
    await this.run(options, args, "pr merge", true)
  }
}

/** Returns the forge adapter for a detected forge name. */
export function createForge(name: string, runner: CommandRunner): Forge {
  switch (name) {
    case FORGE_GITHUB:
      return new CliForge(runner, FORGE_GITHUB)
    case FORGE_GITEA:
      return new CliForge(runner, FORGE_GITEA)
    case FORGE_LOCAL:
      return new LocalForge()
    default:
      throw new HarnessError(`unknown forge: ${name}`)
  }
}
