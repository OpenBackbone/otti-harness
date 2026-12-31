import {
  BEHAVIOUR_GUIDELINES_RELATIVE_PATH,
  GROUP_STATE_DRAFT,
  GROUP_STATE_FINISHED,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_STATE_CLOSED,
  GROUP_TASK_STATE_PENDING,
  GROUP_TASK_STATE_VERIFYING,
  LINE_SEPARATOR,
  LIST_BULLET_PREFIX,
  NOTE_SEPARATOR,
} from "../constants"
import { getPluginRoot } from "../plugin-root"
import { readPromptAsset } from "../task/instructions"
import type { SessionContext } from "./context"
import type { TaskGroup } from "./group"

const CONTEXT_TRUNCATION_HEADING =
  "Deterministic session-context compaction (harness-generated; no model summary)."
const BEHAVIOUR_GUIDELINES_HEADING = "## Behaviour guidelines"
const CODING_GUIDELINES_HEADING = "## Coding guidelines"
const RESUME_LINE = "Resume from this state; reread the Context after compaction."

/** Derives the single next step from the group lifecycle state recorded in Context. */
function formatGroupNextStep(group: TaskGroup | undefined): string {
  if (!group) {
    return "no task group recorded; a group is optional, so proceed directly or draft one in plan mode and start it in build mode when the work needs tracked tasks"
  }
  if (group.state === GROUP_STATE_DRAFT) return "group is drafted; start it in build mode to lock it"
  if (group.state === GROUP_STATE_FINISHED) {
    return group.closedViaOwnerReplan
      ? "group closed by owner-permitted replan; draft a revised group if the owner wants one"
      : "all tasks are closed; the group is finished"
  }
  if (group.replanRequest) {
    return `replan requested: ${group.replanRequest.reason}; report it to the owner and wait for their permit, then record the decision before editing`
  }
  const verifying = group.tasks.find((task) => task.state === GROUP_TASK_STATE_VERIFYING)
  if (verifying) {
    return `task ${verifying.id} awaits a task reviewer verdict; only the task reviewer closes or sends it back`
  }
  const pendingPrDelivery = group.tasks.find(
    (task) => task.state === GROUP_TASK_STATE_PENDING && task.kind === GROUP_TASK_KIND_PR_DELIVERY && !task.prMerged,
  )
  if (pendingPrDelivery) {
    const mergeActor = group.manualMerge
      ? "the human merges (manual merge on); do not merge it yourself"
      : "merge it yourself after approval"
    return `implement ${pendingPrDelivery.id}, open its PR, and have a separate pr reviewer post its Auto-Review on the exact head before asking for a merge; ${mergeActor}, then record the PR merged and request finish`
  }
  return "implement the pending task until its definition of done is met, then request finish; only the task reviewer closes tasks"
}

/** Formats the deterministic Context summary re-injected after truncation, in either mode. */
export function formatContextTruncation(context: SessionContext): string {
  const lines: string[] = [CONTEXT_TRUNCATION_HEADING]
  const group = context.group
  if (!group) {
    lines.push("Task group: none")
  } else {
    const closedCount = group.tasks.filter((task) => task.state === GROUP_TASK_STATE_CLOSED).length
    lines.push(
      `Task group: ${group.title} | state: ${group.state} | tasks: ${group.tasks.length} (${closedCount} closed, ${group.tasks.length - closedCount} open) | manual merge: ${group.manualMerge ? "on" : "off"}`,
    )
    if (context.worktreePath) lines.push(`Worktree: ${context.worktreePath}`)
    if (group.replanRequest) {
      lines.push(
        `Replan requested: ${group.replanRequest.reason} (at ${group.replanRequest.requestedAt}); awaiting the owner's decision`,
      )
    }
    lines.push("Tasks:")
    for (const task of group.tasks) {
      const delivery =
        task.kind === GROUP_TASK_KIND_PR_DELIVERY
          ? ` (${task.kind}, PR ${task.prRef ?? "not opened"}, ${task.prMerged ? "merged" : "unmerged"})`
          : ` (${task.kind})`
      lines.push(
        `${LIST_BULLET_PREFIX} [${task.state}] ${task.id} ${task.title}${delivery}`,
        `definition of done: ${task.definitionOfDone}`,
      )
    }
  }
  if (context.notes.length > 0) {
    lines.push("Notes:")
    for (const note of context.notes) lines.push(`${LIST_BULLET_PREFIX} ${note.at}: ${note.text}`)
  }
  lines.push(`Next: ${formatGroupNextStep(group)}`, RESUME_LINE)
  return lines.join(LINE_SEPARATOR)
}

/**
 * Builds the session-start instruction carrying behaviour and coding guidelines,
 * for root and subagent sessions alike; empty guidelines contribute no section.
 */
export function buildGuidelineInstruction(behaviourGuidelines: string, codingGuidelines: string): string {
  const sections: string[] = []
  const behaviour = behaviourGuidelines.trim()
  if (behaviour.length > 0) sections.push(`${BEHAVIOUR_GUIDELINES_HEADING}${LINE_SEPARATOR}${behaviour}`)
  const coding = codingGuidelines.trim()
  if (coding.length > 0) sections.push(`${CODING_GUIDELINES_HEADING}${LINE_SEPARATOR}${coding}`)
  return sections.join(NOTE_SEPARATOR)
}

/** Loads the bundled behaviour-guidelines asset injected into build and review sessions. */
export function loadBehaviourGuidelines(pluginRoot?: string): string {
  const root = pluginRoot ?? getPluginRoot()
  return `${readPromptAsset(root, BEHAVIOUR_GUIDELINES_RELATIVE_PATH).trimEnd()}${LINE_SEPARATOR}`
}
