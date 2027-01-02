import {
  ASSISTANT_MESSAGE_TYPE,
  REQUEST_REVIEW_TOOL,
  REQUEST_REVIEW_TOOL_DESCRIPTION,
  REVIEWER_SESSION_TITLE_PREFIX,
  REVIEW_FAILED_MESSAGE,
  REVIEW_GOAL_DESCRIPTION,
  REVIEW_GOAL_KEY,
  REVIEW_MISSING_REPLY_MESSAGE,
  REVIEW_NOTES_DESCRIPTION,
  REVIEW_NOTES_KEY,
  REVIEW_OUT_OF_SCOPE_DESCRIPTION,
  REVIEW_OUT_OF_SCOPE_KEY,
  REVIEW_SESSION_ID_DESCRIPTION,
  REVIEW_SESSION_ID_KEY,
  REVIEW_TARGET_DESCRIPTION,
  REVIEW_TARGET_KEY,
  REVIEW_TEXT_JOINER,
  REVIEW_WORKTREE_DESCRIPTION,
  REVIEW_WORKTREE_KEY,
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

/** Tool execution metadata subset needed to link the child reviewer session. */
interface ReviewToolContext {
  sessionID?: string
}

/** Subset of a session assistant message inspected when extracting the review reply. */
interface SessionMessageLike {
  type?: string
  error?: { message?: string }
  content?: ReadonlyArray<{ type?: string; text?: string }>
}

/** Formats the prompt sent to the reviewer subagent for a fresh or resumed review. */
export function buildReviewPrompt(input: RequestReviewInput): string {
  const lines = [
    `Target: ${input.target}`,
    `Worktree: ${input.worktree}`,
    `Goal and Done when: ${input.goal}`,
  ]
  if (input.outOfScope) lines.push(`Out of scope: ${input.outOfScope}`)
  if (input.notes) lines.push(`Notes: ${input.notes}`)
  return lines.join("\n")
}

/** Extracts the text of the latest assistant message from a completed review session. */
export function extractLatestAssistantText(messages: readonly SessionMessageLike[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== ASSISTANT_MESSAGE_TYPE) continue
    if (message.error) {
      const detail = message.error.message ?? REVIEW_FAILED_MESSAGE
      throw new HarnessError(`${REVIEW_FAILED_MESSAGE}: ${detail}`)
    }
    const textParts = (message.content ?? [])
      .filter((part) => part.type === TEXT_CONTENT_TYPE && typeof part.text === "string" && part.text.length > 0)
      .map((part) => part.text as string)
    if (textParts.length > 0) return textParts.join(REVIEW_TEXT_JOINER)
  }
  throw new HarnessError(REVIEW_MISSING_REPLY_MESSAGE)
}

/** Creates a child session for a fresh review or reuses the supplied sessionID for re-review. */
async function resolveReviewSessionId(
  ctx: PluginContext,
  config: ReviewerConfig,
  input: RequestReviewInput,
  toolContext: ReviewToolContext | undefined,
): Promise<string> {
  if (input.sessionID) return input.sessionID
  const created = await ctx.session.create({
    ...(toolContext?.sessionID ? { parentID: toolContext.sessionID } : {}),
    title: `${REVIEWER_SESSION_TITLE_PREFIX} ${input.target}`,
    agent: config.agentId,
    ...(config.model ? { model: config.model } : {}),
    location: { directory: input.worktree },
  })
  return created.id
}

/** Formats the returned reviewer session ID and reply for the root agent. */
function formatReviewOutput(sessionID: string, review: string): string {
  return `sessionID: ${sessionID}\n\n${review}`
}

/** Builds the agent-facing requestReview tool for one plugin context and reviewer config. */
export function createRequestReviewTool(ctx: PluginContext, config: ReviewerConfig) {
  return {
    name: REQUEST_REVIEW_TOOL,
    description: REQUEST_REVIEW_TOOL_DESCRIPTION,
    input: {
      type: "object" as const,
      properties: {
        [REVIEW_TARGET_KEY]: { type: "string" as const, description: REVIEW_TARGET_DESCRIPTION },
        [REVIEW_WORKTREE_KEY]: { type: "string" as const, description: REVIEW_WORKTREE_DESCRIPTION },
        [REVIEW_GOAL_KEY]: { type: "string" as const, description: REVIEW_GOAL_DESCRIPTION },
        [REVIEW_OUT_OF_SCOPE_KEY]: { type: "string" as const, description: REVIEW_OUT_OF_SCOPE_DESCRIPTION },
        [REVIEW_NOTES_KEY]: { type: "string" as const, description: REVIEW_NOTES_DESCRIPTION },
        [REVIEW_SESSION_ID_KEY]: { type: "string" as const, description: REVIEW_SESSION_ID_DESCRIPTION },
      },
      required: [REVIEW_TARGET_KEY, REVIEW_WORKTREE_KEY, REVIEW_GOAL_KEY],
      additionalProperties: false,
    },
    options: { codemode: true },
    execute: async (input: unknown, context?: unknown) => {
      const request = input as RequestReviewInput
      const sessionID = await resolveReviewSessionId(
        ctx,
        config,
        request,
        context as ReviewToolContext | undefined,
      )
      await ctx.session.prompt({ sessionID, text: buildReviewPrompt(request) })
      await ctx.session.wait({ sessionID })
      const messages = await ctx.session.context({ sessionID })
      const review = extractLatestAssistantText(messages as unknown as SessionMessageLike[])
      return { content: formatReviewOutput(sessionID, review) }
    },
  }
}

/** Registers the requestReview tool with OpenCode. */
export async function registerReviewerTool(ctx: PluginContext, config: ReviewerConfig): Promise<void> {
  if (!ctx.tool?.transform) return
  const tool = createRequestReviewTool(ctx, config)
  await ctx.tool.transform((editor) => {
    editor.add(tool)
  })
}
