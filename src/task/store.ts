import { STAGE_FINISHED, STAGES, STORAGE_KEY_TASK, VERDICTS } from "../constants"
import { HarnessError } from "../errors"
import type { TaskState } from "./workflow"

/** The slice of OpenCode storage the task store needs. */
export interface KeyValueStorage {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new HarnessError(`stored task state is invalid: ${field} must be a non-empty string`)
  }
  return value
}

function parseWorktrees(value: unknown): TaskState["worktrees"] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new HarnessError("stored task state is invalid: worktrees must be a non-empty list")
  }
  return value.map((item, index) => {
    if (!isRecord(item)) throw new HarnessError(`stored task state is invalid: worktrees[${index}]`)
    return {
      repo: requireString(item.repo, `worktrees[${index}].repo`),
      path: requireString(item.path, `worktrees[${index}].path`),
      sourceRepo: requireString(item.sourceRepo, `worktrees[${index}].sourceRepo`),
      forge: requireString(item.forge, `worktrees[${index}].forge`),
    }
  })
}

function parseReview(value: unknown, field: string): NonNullable<TaskState["pullRequests"][number]["review"]> {
  if (!isRecord(value)) throw new HarnessError(`stored task state is invalid: ${field}`)
  const verdict = requireString(value.verdict, `${field}.verdict`)
  if (!(VERDICTS as readonly string[]).includes(verdict)) {
    throw new HarnessError(`stored task state is invalid: ${field}.verdict`)
  }
  return {
    sha: requireString(value.sha, `${field}.sha`),
    reviewer: requireString(value.reviewer, `${field}.reviewer`),
    family: typeof value.family === "string" ? value.family : undefined,
    verdict: verdict as NonNullable<TaskState["pullRequests"][number]["review"]>["verdict"],
    findings: typeof value.findings === "string" ? value.findings : undefined,
  }
}

function parsePullRequests(value: unknown): TaskState["pullRequests"] {
  if (!Array.isArray(value)) {
    throw new HarnessError("stored task state is invalid: pullRequests must be a list")
  }
  return value.map((item, index) => {
    const field = `pullRequests[${index}]`
    if (!isRecord(item)) throw new HarnessError(`stored task state is invalid: ${field}`)
    const state = requireString(item.state, `${field}.state`)
    if (state !== "open" && state !== "merged") {
      throw new HarnessError(`stored task state is invalid: ${field}.state`)
    }
    if (typeof item.number !== "number" || !Number.isInteger(item.number)) {
      throw new HarnessError(`stored task state is invalid: ${field}.number`)
    }
    return {
      key: requireString(item.key, `${field}.key`),
      number: item.number,
      url: typeof item.url === "string" ? item.url : "",
      forge: requireString(item.forge, `${field}.forge`),
      repo: requireString(item.repo, `${field}.repo`),
      worktreePath: requireString(item.worktreePath, `${field}.worktreePath`),
      title: typeof item.title === "string" ? item.title : "",
      headSHA: requireString(item.headSHA, `${field}.headSHA`),
      state,
      review: item.review === undefined ? undefined : parseReview(item.review, `${field}.review`),
    }
  })
}

/** Validates raw storage data as a TaskState. */
export function parseTaskState(value: unknown): TaskState {
  if (!isRecord(value)) throw new HarnessError("stored task state is invalid: expected an object")
  const stage = requireString(value.stage, "stage")
  if (!(STAGES as readonly string[]).includes(stage)) {
    throw new HarnessError(`stored task state is invalid: unknown stage ${stage}`)
  }
  if (stage === STAGE_FINISHED && value.activePullRequestKey !== undefined) {
    throw new HarnessError("stored task state is invalid: finished task has an active pull request")
  }
  return {
    taskRef: requireString(value.taskRef, "taskRef"),
    issueForge: requireString(value.issueForge, "issueForge"),
    issueCwd: requireString(value.issueCwd, "issueCwd"),
    branch: requireString(value.branch, "branch"),
    stage: stage as TaskState["stage"],
    worktrees: parseWorktrees(value.worktrees),
    plan: typeof value.plan === "string" ? value.plan : undefined,
    pullRequests: parsePullRequests(value.pullRequests),
    activePullRequestKey:
      typeof value.activePullRequestKey === "string" ? value.activePullRequestKey : undefined,
    implementerFamily:
      typeof value.implementerFamily === "string" ? value.implementerFamily : undefined,
    createdAt: requireString(value.createdAt, "createdAt"),
    updatedAt: requireString(value.updatedAt, "updatedAt"),
  }
}

/** Persists the single active task under the plugin's storage key. */
export class TaskStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly key = STORAGE_KEY_TASK,
  ) {}

  async load(): Promise<TaskState | undefined> {
    const value = await this.storage.get(this.key)
    if (value === undefined || value === null) return undefined
    return parseTaskState(value)
  }

  async save(state: TaskState): Promise<void> {
    await this.storage.set(this.key, state)
  }
}
