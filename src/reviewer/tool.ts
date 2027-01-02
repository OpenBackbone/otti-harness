import {
  ASSISTANT_MESSAGE_TYPE,
  LINE_SEPARATOR,
  PARAGRAPH_SEPARATOR,
  REQUEST_REVIEW_TOOL,
  REQUEST_REVIEW_TOOL_DESCRIPTION,
  REVIEWER_SESSION_TITLE_PREFIX,
  REVIEW_FAILED_MESSAGE,
  REVIEW_GOAL_DESCRIPTION,
  REVIEW_GOAL_KEY,
  REVIEW_GOAL_LABEL,
  REVIEW_INVALID_SESSION_PREFIX,
  REVIEW_MISSING_REPLY_MESSAGE,
  REVIEW_NOTES_DESCRIPTION,
  REVIEW_NOTES_KEY,
  REVIEW_NOTES_LABEL,
  REVIEW_OUTPUT_KEY,
  REVIEW_OUTPUT_SESSION_ID_DESCRIPTION,
  REVIEW_OUTPUT_TEXT_DESCRIPTION,
  REVIEW_OUT_OF_SCOPE_DESCRIPTION,
  REVIEW_OUT_OF_SCOPE_KEY,
  REVIEW_OUT_OF_SCOPE_LABEL,
  REVIEW_SESSION_AGENT_MISMATCH_DETAIL,
  REVIEW_SESSION_ID_DESCRIPTION,
  REVIEW_SESSION_ID_KEY,
  REVIEW_SESSION_ID_LABEL,
  REVIEW_SESSION_PARENT_MISMATCH_DETAIL,
  REVIEW_SESSION_PARENT_MISSING_DETAIL,
  REVIEW_TARGET_DESCRIPTION,
  REVIEW_TARGET_KEY,
  REVIEW_TARGET_LABEL,
  REVIEW_TOOL_TRANSFORM_MISSING_MESSAGE,
  REVIEW_WORKTREE_DESCRIPTION,
  REVIEW_WORKTREE_KEY,
  REVIEW_WORKTREE_LABEL,
  SCHEMA_OBJECT_TYPE,
  SCHEMA_STRING_TYPE,
  TEXT_CONTENT_TYPE,
} from "../constants"
import { HarnessError } from "../errors"
import type { ReviewerConfig } from "../options"
import type { PluginContext } from "../plugin-root"

/** Input accepted by the requestReview tool. */
export interface RequestReviewInput {
  target: string
  worktree: string
  goal: string
  outOfScope?: string
  notes?: string
  sessionID?: string
}

/** Structured output returned by the requestReview tool. */
export interface RequestReviewOutput {
  sessionID: string
  review: string
}

type SessionMessages = Awaited<ReturnType<PluginContext["session"]["context"]>>
type SessionMessage = SessionMessages[number]
type AssistantMessage = Extract<SessionMessage, { type: typeof ASSISTANT_MESSAGE_TYPE }>
type AssistantTextPart = Extract<AssistantMessage["content"][number], { type: typeof TEXT_CONTENT_TYPE }>

/** Reports whether an assistant content part carries non-empty text. */
function isNonEmptyTextPart(part: AssistantMessage["content"][number]): part is AssistantTextPart {
  return part.type === TEXT_CONTENT_TYPE && part.text.length > 0
}

/** Formats the prompt sent to the reviewer subagent for a fresh or resumed review. */
export function buildReviewPrompt(input: RequestReviewInput): string {
  const lines = [
    `${REVIEW_TARGET_LABEL} ${input.target}`,
    `${REVIEW_WORKTREE_LABEL} ${input.worktree}`,
    `${REVIEW_GOAL_LABEL} ${input.goal}`,
  ]
  if (input.outOfScope) lines.push(`${REVIEW_OUT_OF_SCOPE_LABEL} ${input.outOfScope}`)
  if (input.notes) lines.push(`${REVIEW_NOTES_LABEL} ${input.notes}`)
  return lines.join(LINE_SEPARATOR)
}

/** Extracts text from the latest assistant message produced after the current prompt started. */
export function extractLatestAssistantText(messages: SessionMessages): string {
  let latestAssistant: AssistantMessage | undefined
  for (const message of messages) {
    if (message.type === ASSISTANT_MESSAGE_TYPE) latestAssistant = message
  }
  if (!latestAssistant) throw new HarnessError(REVIEW_MISSING_REPLY_MESSAGE)
  if (latestAssistant.error) {
    const detail = latestAssistant.error.message ?? REVIEW_FAILED_MESSAGE
    throw new HarnessError(`${REVIEW_FAILED_MESSAGE}: ${detail}`)
  }
  const textParts = latestAssistant.content.filter(isNonEmptyTextPart).map((part) => part.text)
  if (textParts.length === 0) throw new HarnessError(REVIEW_MISSING_REPLY_MESSAGE)
  return textParts.join(PARAGRAPH_SEPARATOR)
}

/** Verifies a reused sessionID belongs to the configured reviewer and calling parent session. */
async function validateReusedSession(
  ctx: PluginContext,
  config: ReviewerConfig,
  sessionID: string,
  parentSessionID: string | undefined,
): Promise<string> {
  if (!parentSessionID) {
    throw new HarnessError(`${REVIEW_INVALID_SESSION_PREFIX} ${sessionID}: ${REVIEW_SESSION_PARENT_MISSING_DETAIL}`)
  }
  const session = await ctx.session.get({ sessionID })
  if (session.agent !== config.agentId) {
    throw new HarnessError(
      `${REVIEW_INVALID_SESSION_PREFIX} ${sessionID}: ${REVIEW_SESSION_AGENT_MISMATCH_DETAIL} ${config.agentId}`,
    )
  }
  if (session.parentID !== parentSessionID) {
    throw new HarnessError(`${REVIEW_INVALID_SESSION_PREFIX} ${sessionID}: ${REVIEW_SESSION_PARENT_MISMATCH_DETAIL}`)
  }
  return session.id
}

/** Creates a child session for a fresh review or validates the supplied sessionID for re-review. */
async function resolveReviewSessionId(
  ctx: PluginContext,
  config: ReviewerConfig,
  input: RequestReviewInput,
  parentSessionID: string | undefined,
): Promise<{ sessionID: string; seenMessageIDs: Set<string> }> {
  if (input.sessionID) {
    const sessionID = await validateReusedSession(ctx, config, input.sessionID, parentSessionID)
    const existingMessages = await ctx.session.context({ sessionID })
    return { sessionID, seenMessageIDs: new Set(existingMessages.map((message) => message.id)) }
  }
  const created = await ctx.session.create({
    ...(parentSessionID ? { parentID: parentSessionID } : {}),
    title: `${REVIEWER_SESSION_TITLE_PREFIX} ${input.target}`,
    agent: config.agentId,
    ...(config.model ? { model: config.model } : {}),
    location: { directory: input.worktree },
  })
  return { sessionID: created.id, seenMessageIDs: new Set() }
}

/** Formats the returned reviewer session ID and reply as readable text alongside structured output. */
function formatReviewOutput(output: RequestReviewOutput): string {
  return `${REVIEW_SESSION_ID_LABEL} ${output.sessionID}${PARAGRAPH_SEPARATOR}${output.review}`
}

/** Builds the agent-facing requestReview tool for one plugin context and reviewer config. */
export function createRequestReviewTool(ctx: PluginContext, config: ReviewerConfig) {
  return {
    name: REQUEST_REVIEW_TOOL,
    description: REQUEST_REVIEW_TOOL_DESCRIPTION,
    input: {
      type: SCHEMA_OBJECT_TYPE,
      properties: {
        [REVIEW_TARGET_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_TARGET_DESCRIPTION },
        [REVIEW_WORKTREE_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_WORKTREE_DESCRIPTION },
        [REVIEW_GOAL_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_GOAL_DESCRIPTION },
        [REVIEW_OUT_OF_SCOPE_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_OUT_OF_SCOPE_DESCRIPTION },
        [REVIEW_NOTES_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_NOTES_DESCRIPTION },
        [REVIEW_SESSION_ID_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_SESSION_ID_DESCRIPTION },
      },
      required: [REVIEW_TARGET_KEY, REVIEW_WORKTREE_KEY, REVIEW_GOAL_KEY],
      additionalProperties: false,
    },
    output: {
      type: SCHEMA_OBJECT_TYPE,
      properties: {
        [REVIEW_SESSION_ID_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_OUTPUT_SESSION_ID_DESCRIPTION },
        [REVIEW_OUTPUT_KEY]: { type: SCHEMA_STRING_TYPE, description: REVIEW_OUTPUT_TEXT_DESCRIPTION },
      },
      required: [REVIEW_SESSION_ID_KEY, REVIEW_OUTPUT_KEY],
      additionalProperties: false,
    },
    options: { codemode: true },
    execute: async (input: unknown, context: { sessionID?: string }) => {
      const request = input as RequestReviewInput
      const { sessionID, seenMessageIDs } = await resolveReviewSessionId(ctx, config, request, context.sessionID)
      await ctx.session.prompt({ sessionID, text: buildReviewPrompt(request) })
      await ctx.session.wait({ sessionID })
      const messages = await ctx.session.context({ sessionID })
      const newMessages = messages.filter((message) => !seenMessageIDs.has(message.id))
      const output: RequestReviewOutput = {
        sessionID,
        review: extractLatestAssistantText(newMessages),
      }
      return { output, content: formatReviewOutput(output) }
    },
  }
}

/** Registers the requestReview tool with OpenCode. */
export async function registerReviewerTool(ctx: PluginContext, config: ReviewerConfig): Promise<void> {
  if (!ctx.tool?.transform) throw new HarnessError(REVIEW_TOOL_TRANSFORM_MISSING_MESSAGE)
  const tool = createRequestReviewTool(ctx, config)
  await ctx.tool.transform((editor) => {
    editor.add(tool)
  })
}
