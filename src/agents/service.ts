import {
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_TOOL_NAMES,
  SUBAGENT_ROLE_REVIEWER,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
} from "../constants"
import { HarnessError } from "../errors"
import { collectAncestorAgents } from "../plugin-root"
import { resolveSubagentRole } from "../task/instructions"
import {
  ContextStore,
  appendContextNote,
  applyContextGroup,
  copySessionContext,
  createSessionContext,
  type SessionContext,
} from "./context"
import { formatContextTruncation } from "./format"
import {
  addGroupTask,
  applyGroupTaskReview,
  copyTaskGroup,
  createTaskGroup,
  requestGroupTaskFinish,
  startTaskGroup,
  type CreateGroupTaskInput,
  type CreateTaskGroupInput,
  type GroupTaskReview,
  type TaskGroup,
} from "./group"

/** Reports whether an agent name is a discussion (read-only) agent, ignoring case and padding. */
export function isDiscussionAgent(agent: string | undefined, discussionAgents: readonly string[]): boolean {
  if (!agent) return false
  const normalized = agent.trim().toLowerCase()
  return discussionAgents.some((candidate) => candidate.trim().toLowerCase() === normalized)
}

/** The context fields a group tool reads from OpenCode. */
export interface GroupToolContext {
  sessionID: string
  agent: string
}

/** Dependencies the group service needs from the host plugin. */
export interface GroupServiceDeps {
  store: ContextStore
  discussionAgents: readonly string[]
  reviewerAgents: Readonly<Record<string, string>>
  getParentSessionID?: (sessionID: string) => Promise<string | undefined>
  getSessionAgent?: (sessionID: string) => Promise<string | undefined>
  getSessionFamily?: (sessionID: string) => Promise<string | undefined>
  /** Creates the local worktree for a group being started; absent keeps start storage-only. */
  createGroupWorktree?: (group: TaskGroup, ownerSessionID: string) => Promise<string>
  now?: () => string
}

/** Input for recording a reviewer verdict on one verifying task. */
export interface GroupReviewInput {
  taskID: string
  verdict: string
  findings?: string
}

/** One Context loaded for writing, with the session that owns it. */
interface LoadedContext {
  ownerSessionID: string
  context: SessionContext
}

/** The outcome of one serialized Context update. */
interface ContextUpdate {
  context: SessionContext
  report: string
}

/** Joins the Context store to the task-group machine behind the group tools. */
export class GroupService {
  private readonly writeLocks = new Map<string, Promise<void>>()

  constructor(private readonly deps: GroupServiceDeps) {}

  private now(): string {
    return this.deps.now ? this.deps.now() : new Date().toISOString()
  }

  private async assertBuildMode(context: GroupToolContext, action: string): Promise<void> {
    const ancestors =
      this.deps.getParentSessionID && this.deps.getSessionAgent
        ? await collectAncestorAgents(this.deps.getParentSessionID, this.deps.getSessionAgent, context.sessionID, context.agent)
        : [context.agent]
    const discussion = ancestors.find((agent) => isDiscussionAgent(agent, this.deps.discussionAgents))
    if (discussion) {
      throw new HarnessError(`${action} requires build mode; agent '${discussion}' is a discussion agent`)
    }
  }

  /** Serializes read-modify-write cycles per owning session so concurrent writes cannot lose changes. */
  private async withWriteLock<T>(ownerSessionID: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.writeLocks.get(ownerSessionID) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const chained = previous.then(() => current)
    this.writeLocks.set(ownerSessionID, chained)
    await previous
    try {
      return await operation()
    } finally {
      release()
      if (this.writeLocks.get(ownerSessionID) === chained) this.writeLocks.delete(ownerSessionID)
    }
  }

  private async loadForWrite(sessionID: string): Promise<LoadedContext> {
    const resolved = await this.deps.store.resolve(sessionID, this.deps.getParentSessionID)
    if (resolved?.sessionID) return { ownerSessionID: resolved.sessionID, context: resolved.context }
    if (resolved) return { ownerSessionID: sessionID, context: resolved.context }
    return { ownerSessionID: sessionID, context: createSessionContext(this.now()) }
  }

  /** Reloads, transforms, and persists the Context once, inside the owning session's write lock. */
  private async updateContext(
    context: GroupToolContext,
    update: (loaded: LoadedContext) => Promise<ContextUpdate>,
  ): Promise<string> {
    const peeked = await this.deps.store.resolve(context.sessionID, this.deps.getParentSessionID)
    const ownerSessionID = peeked?.sessionID ?? context.sessionID
    return this.withWriteLock(ownerSessionID, async () => {
      const loaded = await this.loadForWrite(context.sessionID)
      const outcome = await update(loaded)
      await this.deps.store.save(outcome.context, loaded.ownerSessionID)
      return outcome.report
    })
  }

  private requireGroup(context: SessionContext): TaskGroup {
    if (!context.group) {
      throw new HarnessError(
        `no task group in the session Context; draft one with ${fullToolName(GROUP_TOOL_NAMES.groupDraft)} first`,
      )
    }
    return context.group
  }

  /** Drafts a new task group into the Context; a finished group may be replaced, retaining notes. */
  async draftGroup(input: CreateTaskGroupInput, context: GroupToolContext): Promise<string> {
    const group = createTaskGroup(input, this.now())
    return this.updateContext(context, async (loaded) => {
      if (loaded.context.group?.state === GROUP_STATE_FINISHED) {
        const copied = copySessionContext(loaded.context)
        return {
          context: {
            notes: copied.notes,
            group: copyTaskGroup(group),
            createdAt: copied.createdAt,
            updatedAt: this.now(),
          },
          report: `Drafted task group '${group.title}' with ${group.tasks.length} task(s). Start it with ${fullToolName(GROUP_TOOL_NAMES.groupStart)} in build mode, or keep drafting.`,
        }
      }
      return {
        context: applyContextGroup(loaded.context, group, this.now()),
        report: `Drafted task group '${group.title}' with ${group.tasks.length} task(s). Start it with ${fullToolName(GROUP_TOOL_NAMES.groupStart)} in build mode, or keep drafting.`,
      }
    })
  }

  /** Locks the drafted group for build mode; discussion agents may not start it. */
  async startGroup(context: GroupToolContext): Promise<string> {
    await this.assertBuildMode(context, "starting a task group")
    return this.updateContext(context, async (loaded) => {
      const group = this.requireGroup(loaded.context)
      if (group.state !== GROUP_STATE_DRAFT) {
        throw new HarnessError(
          `task group '${group.title}' is ${group.state}; only a drafted group can be started`,
        )
      }
      const started = startTaskGroup(group, this.now())
      const worktreePath = await this.deps.createGroupWorktree?.(started, loaded.ownerSessionID)
      const applied = applyContextGroup(loaded.context, started, this.now())
      return {
        context: worktreePath ? { ...applied, worktreePath } : applied,
        report: `Started task group '${group.title}'; its tasks are locked with fixed definitions of done.${worktreePath ? ` Worktree: ${worktreePath}.` : ""}`,
      }
    })
  }

  /** Appends one pending task; appending to a locked group is build-mode only. */
  async addTask(input: CreateGroupTaskInput, context: GroupToolContext): Promise<string> {
    return this.updateContext(context, async (loaded) => {
      const group = this.requireGroup(loaded.context)
      if (group.state !== GROUP_STATE_DRAFT) await this.assertBuildMode(context, "appending to a locked task group")
      const next = addGroupTask(group, input, this.now())
      const added = next.tasks[next.tasks.length - 1]
      return {
        context: applyContextGroup(loaded.context, next, this.now()),
        report: `Added task ${added?.id} '${added?.title}' to group '${group.title}'.`,
      }
    })
  }

  /** Marks one pending task verifying and records the requesting session's family for independence checks. */
  async requestFinish(input: { taskID: string }, context: GroupToolContext): Promise<string> {
    await this.assertBuildMode(context, "requesting task finish")
    return this.updateContext(context, async (loaded) => {
      const group = this.requireGroup(loaded.context)
      const family = await this.deps.getSessionFamily?.(context.sessionID)
      if (!family || family.trim().length === 0) {
        throw new HarnessError("cannot request task finish: implementer family is unknown")
      }
      const verifying = requestGroupTaskFinish(group, input.taskID, this.now(), family)
      return {
        context: applyContextGroup(loaded.context, verifying, this.now()),
        report: `Task ${input.taskID} in group '${group.title}' awaits a reviewer verdict.`,
      }
    })
  }

  /** Records a reviewer verdict and any findings together in one write, judged against the recorded implementer family. */
  async reviewTask(input: GroupReviewInput, context: GroupToolContext): Promise<string> {
    if (input.verdict !== VERDICT_APPROVE && input.verdict !== VERDICT_CHANGES) {
      throw new HarnessError(`unknown group task verdict: ${input.verdict}`)
    }
    const verdict = input.verdict
    const role = resolveSubagentRole(context.agent, this.deps.reviewerAgents)
    if (role !== SUBAGENT_ROLE_REVIEWER) {
      throw new HarnessError(
        `agent '${context.agent}' has role '${role ?? "none"}'; only a reviewer may adjudicate group tasks`,
      )
    }
    return this.updateContext(context, async (loaded) => {
      const group = this.requireGroup(loaded.context)
      const task = group.tasks.find((candidate) => candidate.id === input.taskID)
      const implementerFamily = task?.implementerFamily ?? ""
      const reviewerFamily =
        (await this.deps.getSessionFamily?.(context.sessionID)) ?? this.deps.reviewerAgents[context.agent] ?? ""
      const review: GroupTaskReview = {
        agentID: context.agent,
        family: reviewerFamily,
        role,
        verdict,
      }
      const reviewed = applyGroupTaskReview(group, input.taskID, review, implementerFamily, this.now())
      let next = applyContextGroup(loaded.context, reviewed, this.now())
      let report = `Recorded ${verdict} verdict for task ${input.taskID} in group '${group.title}'.`
      const findings = input.findings?.trim()
      if (findings) {
        next = appendContextNote(next, findings, this.now())
        report += " Findings saved as a Context note."
      }
      return { context: next, report }
    })
  }

  /** Appends one durable note to the Context. */
  async addNote(input: { note: string }, context: GroupToolContext): Promise<string> {
    return this.updateContext(context, async (loaded) => ({
      context: appendContextNote(loaded.context, input.note, this.now()),
      report: "Saved the note to the session Context.",
    }))
  }

  /** Shows the deterministic Context summary for the caller's session or its owning ancestor. */
  async status(context: GroupToolContext): Promise<string> {
    const resolved = await this.deps.store.resolve(context.sessionID, this.deps.getParentSessionID)
    const current = resolved?.context ?? createSessionContext(this.now())
    return formatContextTruncation(current)
  }
}
