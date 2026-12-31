/** Shared legacy task-state shapes consumed as types by task policy; runtime task transitions moved to otti-agents groups. */
import {
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  TODO_KIND_IMPL,
  TODO_KIND_STUB,
  TODO_SOURCE_FOLLOWUP,
  TODO_SOURCE_ISSUE,
  TODO_SOURCE_PLAN,
  TODO_SOURCE_REVIEW,
  TODO_STATUS_BLOCKED,
  TODO_STATUS_DONE,
  TODO_STATUS_IN_PROGRESS,
  TODO_STATUS_PENDING,
  TODO_STATUS_REVIEWING,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
} from "../constants"
import type { StoredNote } from "../storage"

export type Stage =
  | typeof STAGE_STARTED
  | typeof STAGE_PLANNED
  | typeof STAGE_REVIEWING
  | typeof STAGE_APPROVED
  | typeof STAGE_FINISHED

export type Verdict = typeof VERDICT_APPROVE | typeof VERDICT_CHANGES

/** Lifecycle status of a first-class task todo item. */
export type TodoStatus =
  | typeof TODO_STATUS_PENDING
  | typeof TODO_STATUS_IN_PROGRESS
  | typeof TODO_STATUS_REVIEWING
  | typeof TODO_STATUS_BLOCKED
  | typeof TODO_STATUS_DONE

/** Origin of a task todo item for scope and anti-deferral tracking. */
export type TodoSource =
  | typeof TODO_SOURCE_ISSUE
  | typeof TODO_SOURCE_PLAN
  | typeof TODO_SOURCE_FOLLOWUP
  | typeof TODO_SOURCE_REVIEW

/** Deliverable kind used to enforce merging stub PRs before implementation PRs. */
export type TodoKind = typeof TODO_KIND_STUB | typeof TODO_KIND_IMPL

/** One first-class tracked deliverable or follow-up item on a task. */
export interface TaskTodo {
  id: string
  title: string
  status: TodoStatus
  source: TodoSource
  kind?: TodoKind
  prKey?: string
  evidence?: string
  blockedBy?: string
}

/** One durable agent note saved into task state ahead of context truncation. */
export type TaskNote = StoredNote

/** One linked repository checkout belonging to the task state. */
export interface WorktreeState {
  /** `owner/name` from the remote, or the directory name for a local repository. */
  repo: string
  /** Absolute path of the linked worktree. */
  path: string
  /** Absolute path of the canonical checkout the worktree was created from. */
  sourceRepo: string
  /** Forge that owns the worktree's remote: github, gitea, or local. */
  forge: string
}

/** A reviewer's verdict, bound to the commit it reviewed. */
export interface ReviewState {
  sha: string
  reviewer: string
  family?: string
  verdict: Verdict
  findings?: string
}

/** One pull request (or the local branch when no forge is configured). */
export interface PullRequestState {
  key: string
  /** Forge number; 0 for the local forge. */
  number: number
  url: string
  /** Forge that owns the pull request. */
  forge: string
  /** Repository label `owner/name`, or the local repository directory name. */
  repo: string
  /** Worktree path the pull request was opened from. */
  worktreePath: string
  title: string
  headSHA: string
  state: "open" | "merged"
  todoIds?: string[]
  review?: ReviewState
}

/** Snapshot of the task issue captured when the task starts. */
export interface IssueSnapshot {
  title: string
  body: string
  author: string
  hash: string
  capturedAt: string
}

/** Additional issue linked to the same task alongside the primary `taskRef`. */
export interface RelatedIssueState {
  taskRef: string
  issueForge: string
  issueCwd: string
  issueUrl?: string
  issueSnapshot?: IssueSnapshot
}

/** Durable state of the task active in this session. */
export interface TaskState {
  taskRef: string
  /** Forge that owns the task issue: github, gitea, or local. */
  issueForge: string
  /** Directory of a git checkout on the issue forge, used for issue commands. */
  issueCwd: string
  branch: string
  stage: Stage
  worktrees: WorktreeState[]
  plannedRepos?: string[]
  plan?: string
  issueSnapshot?: IssueSnapshot
  relatedIssues?: RelatedIssueState[]
  pullRequests: PullRequestState[]
  activePullRequestKey?: string
  implementerFamily?: string
  todos?: TaskTodo[]
  notes?: TaskNote[]
  manualMode?: boolean
  createdAt: string
  updatedAt: string
}
