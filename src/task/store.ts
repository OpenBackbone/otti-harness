import { STAGE_FINISHED, STAGES, STORAGE_KEY_TASK, VERDICTS } from "../constants"
import { HarnessError } from "../errors"
import { isRecord } from "../validation"
import { computeSpecHash } from "./policy"
import type { TaskState } from "./workflow"

/** The slice of OpenCode storage the task store needs. */
export interface KeyValueStorage {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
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

function parseIssueSnapshot(value: unknown): TaskState["issueSnapshot"] {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new HarnessError("stored task state is invalid: issueSnapshot")
  if (typeof value.title !== "string" || typeof value.body !== "string" || typeof value.author !== "string") {
    throw new HarnessError("stored task state is invalid: issueSnapshot fields must be strings")
  }
  const hash = requireString(value.hash, "issueSnapshot.hash")
  if (hash !== computeSpecHash(value.title, value.body)) {
    throw new HarnessError("stored task state is invalid: issueSnapshot.hash mismatch")
  }
  return {
    title: value.title,
    body: value.body,
    author: value.author,
    hash,
    capturedAt: requireString(value.capturedAt, "issueSnapshot.capturedAt"),
  }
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
    issueSnapshot: parseIssueSnapshot(value.issueSnapshot),
    pullRequests: parsePullRequests(value.pullRequests),
    activePullRequestKey:
      typeof value.activePullRequestKey === "string" ? value.activePullRequestKey : undefined,
    implementerFamily:
      typeof value.implementerFamily === "string" ? value.implementerFamily : undefined,
    createdAt: requireString(value.createdAt, "createdAt"),
    updatedAt: requireString(value.updatedAt, "updatedAt"),
  }
}

/** Returns the storage key holding one session's task state. */
export function getSessionTaskStorageKey(sessionID: string): string {
  return `${STORAGE_KEY_TASK}:${sessionID}`
}

/** One resolved task state and the session key that owns it. */
export interface ResolvedTask {
  sessionID?: string
  state: TaskState
}

/** Persists task state under either a per-session key or a default storage key. */
export class TaskStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly key = STORAGE_KEY_TASK,
  ) {}

  private getKey(sessionID?: string): string {
    return sessionID !== undefined ? getSessionTaskStorageKey(sessionID) : this.key
  }

  async load(sessionID?: string): Promise<TaskState | undefined> {
    const value = await this.storage.get(this.getKey(sessionID))
    if (value === undefined || value === null) return undefined
    return parseTaskState(value)
  }

  async save(state: TaskState, sessionID?: string): Promise<void> {
    await this.storage.set(this.getKey(sessionID), state)
  }

  /** Finds the task owned by `sessionID` or its nearest ancestor session. */
  async resolve(
    sessionID: string,
    getParentSessionID?: (id: string) => Promise<string | undefined>,
  ): Promise<ResolvedTask | undefined> {
    const visited = new Set<string>()
    let current: string | undefined = sessionID
    while (current !== undefined && !visited.has(current)) {
      visited.add(current)
      const state = await this.load(current)
      if (state) return { sessionID: current, state }
      current = getParentSessionID ? await getParentSessionID(current) : undefined
    }
    return undefined
  }
}
