import {
  BEHAVIOUR_GUIDELINES_HEADING,
  BEHAVIOUR_GUIDELINES_RELATIVE_PATH,
  CODING_GUIDELINES_HEADING,
  CONTEXT_RESUME_LINE,
  CONTEXT_TRUNCATION_HEADING,
  LINE_SEPARATOR,
  LIST_BULLET_PREFIX,
  NOTE_SEPARATOR,
  NOTE_STATUS_SUPERSEDED,
  TODO_STATUS_IN_PROGRESS,
  TODO_STATUS_PENDING,
} from "../constants"
import { getPluginRoot, readPromptAsset } from "../task/instructions"
import { renderNote, type ContextRecord } from "./notes"
import { renderTodo } from "./todos"

/**
 * Builds the guideline sections of the session instruction: behaviour and
 * coding guidelines under their headings; empty sources contribute nothing.
 */
export function buildGuidelineInstruction(behaviourGuidelines: string, codingGuidelines: string): string {
  const sections: string[] = []
  const behaviour = behaviourGuidelines.trim()
  if (behaviour.length > 0) sections.push(`${BEHAVIOUR_GUIDELINES_HEADING}${LINE_SEPARATOR}${behaviour}`)
  const coding = codingGuidelines.trim()
  if (coding.length > 0) sections.push(`${CODING_GUIDELINES_HEADING}${LINE_SEPARATOR}${coding}`)
  return sections.join(NOTE_SEPARATOR)
}

/** Loads the bundled behaviour-guidelines asset injected into every session. */
export function loadBehaviourGuidelines(pluginRoot?: string): string {
  const root = pluginRoot ?? getPluginRoot()
  return `${readPromptAsset(root, BEHAVIOUR_GUIDELINES_RELATIVE_PATH).trimEnd()}${LINE_SEPARATOR}`
}

/** Derives the single next step from the todos recorded in Context. */
function formatNextStep(record: ContextRecord): string {
  const open = record.todos.find(
    (todo) => todo.status === TODO_STATUS_IN_PROGRESS || todo.status === TODO_STATUS_PENDING,
  )
  if (open) return `work on todo ${open.id}: ${open.text}`
  return "no open todo recorded; proceed directly"
}

/** Formats the deterministic Context summary re-injected after truncation. */
export function formatContextTruncation(record: ContextRecord): string {
  const lines: string[] = [CONTEXT_TRUNCATION_HEADING]
  const activeNotes = record.notes.filter((note) => note.status !== NOTE_STATUS_SUPERSEDED)
  if (activeNotes.length > 0) {
    lines.push("Notes:")
    for (const note of activeNotes) lines.push(`${LIST_BULLET_PREFIX} ${renderNote(note)}`)
  }
  if (record.todos.length > 0) {
    lines.push("Todos:")
    for (const todo of record.todos) lines.push(`${LIST_BULLET_PREFIX} ${renderTodo(todo)}`)
  }
  lines.push(`Next: ${formatNextStep(record)}`, CONTEXT_RESUME_LINE)
  return lines.join(LINE_SEPARATOR)
}
