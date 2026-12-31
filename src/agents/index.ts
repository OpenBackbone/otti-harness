import { Plugin } from "@opencode/plugin"
import { createBunCommandRunner } from "../command"
import {
  AGENTS_INSTRUCTION_ENTRY_KEY,
  DEFAULT_MAX_IDLE_NUDGES,
  GROUP_STATE_LOCKED,
  GROUP_TASK_KIND_PR_DELIVERY,
  GROUP_TASK_STATE_CLOSED,
  GROUP_REVIEWER_BRIEF_RELATIVE_PATH,
  GROUP_TOOL_NAMES,
  IDLE_NUDGE_DESCRIPTION,
  IDENTITY_ROOT_ENV,
  NOTE_SEPARATOR,
  PERMISSION_ACTION_EDIT,
  PERMISSION_ACTION_SHELL,
  PERMISSION_EFFECT_DENY,
  PERMISSION_EVALUATE_HOOK,
  PLUGIN_ROOT_ENV,
  SESSION_COMPACTION_HOOK,
  SESSION_IDLE_HOOK,
  SESSION_PROMPT_HOOK,
  SUBAGENT_ROLE_ERRAND_RUNNER,
  SUBAGENT_ROLE_PR_REVIEWER,
  SUBAGENT_ROLE_REVIEWER,
  TOOL_EXECUTE_AFTER_HOOK,
  fullToolName,
} from "../constants"
import { registerGuards } from "../guards/register"
import { loadAgentsOptions, type AgentsOptions } from "../options"
import { collectAncestorAgents, getParentSessionID, getPluginRoot, getSessionAgent, getSessionFamily, type PluginContext } from "../plugin-root"
import {
  createCachedAssetLoader,
  createCodingRulesLoader,
  formatSubagentBrief,
  readPromptAsset,
  resolveSubagentRole,
  type SubagentRole,
} from "../task/instructions"
import { ContextStore, createSessionContext, type SessionContext } from "./context"
import { buildGuidelineInstruction, formatContextTruncation, loadBehaviourGuidelines } from "./format"
import { getGroupEditDenial, isForgeReviewShellCommand, isReadOnlyShellCommand } from "./gates"
import { GroupService, isDiscussionAgent } from "./service"
import { registerGroupTools, type GroupToolEditor } from "./tools"
import { createGroupWorktree } from "./worktree"

/** Builds the group service for one plugin context from its validated options. */
function createGroupService(ctx: PluginContext, options: AgentsOptions): GroupService {
  // Wrapper git needs the plugin root in its env; the shell hook sets it for shells, so the plugin runner passes it itself.
  const runner = createBunCommandRunner({
    [IDENTITY_ROOT_ENV]: getPluginRoot(),
    [PLUGIN_ROOT_ENV]: getPluginRoot(),
  })
  return new GroupService({
    store: new ContextStore(ctx.storage),
    discussionAgents: options.task.discussionAgents,
    reviewerAgents: options.reviewers.agents,
    prReviewerAgents: options.reviewers.prReviewerAgents,
    getParentSessionID: (sessionID) => getParentSessionID(ctx, sessionID),
    getSessionAgent: (sessionID) => getSessionAgent(ctx, sessionID),
    getSessionFamily: (sessionID) => getSessionFamily(ctx, options.reviewers.providerFamilies, sessionID),
    createGroupWorktree: (group, ownerSessionID) =>
      createGroupWorktree(runner, options.binaries, ctx.location.directory, options.task.worktreeRoot, options.task.baseBranch, group, ownerSessionID),
  })
}

/** Registration helpers that also own the session instruction and gate hooks. */
interface AgentsHooks {
  store: ContextStore
  getCodingRules: () => string
  loadBehaviour: () => string
}

/** Formats the role brief for one subagent session, bound to the group tools and its Context. */
function loadRoleBrief(role: SubagentRole, context: SessionContext | undefined): string {
  const group = context?.group
  const tasks = group?.tasks
    .map(
      (task) =>
        `${task.id} [${task.state}] ${task.kind}` +
        (task.kind === GROUP_TASK_KIND_PR_DELIVERY
          ? ` pr=${task.prRef ?? "not-opened"} merged=${task.prMerged}`
          : ""),
    )
    .join(", ")
  const taskLine = group ? `Group: '${group.title}' (${group.state}); worktree: ${context?.worktreePath ?? "not created"}; tasks: ${tasks || "none"}.` : "Task: (none recorded)."
  const template =
    role === SUBAGENT_ROLE_REVIEWER ? readPromptAsset(getPluginRoot(), GROUP_REVIEWER_BRIEF_RELATIVE_PATH) : undefined
  return formatSubagentBrief(role, {
    template,
    taskLine,
    statusTool: fullToolName(GROUP_TOOL_NAMES.groupStatus),
    reviewTool: fullToolName(GROUP_TOOL_NAMES.groupReview),
  })
}

/** Puts role brief plus behaviour and coding guidelines into the session instruction entry. */
async function syncGuidelineInstruction(
  ctx: PluginContext,
  options: AgentsOptions,
  hooks: AgentsHooks,
  sessionID: string,
): Promise<void> {
  const agent = await getSessionAgent(ctx, sessionID)
  const parentID = await getParentSessionID(ctx, sessionID)
  const role = parentID ? resolveSubagentRole(agent, options.reviewers.agents, options.reviewers.prReviewerAgents) : undefined
  const resolved = await hooks.store.resolve(sessionID, (id) => getParentSessionID(ctx, id))
  const coding = options.codingRules.enabled ? hooks.getCodingRules() : ""
  const sections: string[] = []
  if (role) sections.push(loadRoleBrief(role, resolved?.context))
  const guidelines = buildGuidelineInstruction(hooks.loadBehaviour(), coding)
  if (guidelines.trim().length > 0) sections.push(guidelines)
  const value = sections.join(NOTE_SEPARATOR)
  const entry = { sessionID: sessionID as never, key: AGENTS_INSTRUCTION_ENTRY_KEY }
  if (value.trim().length === 0) {
    await ctx.session.instructions.entry.remove(entry)
    return
  }
  await ctx.session.instructions.entry.put({ ...entry, value })
}

/** Configures reviewer, worker, and errand-runner agents as subagents; reviewer and errand-runner cannot edit. */
async function registerRoleAgents(ctx: PluginContext, options: AgentsOptions): Promise<void> {
  if (!ctx.agent?.transform) return
  await ctx.agent.transform((editor) => {
    for (const agent of editor.list()) {
      const role = resolveSubagentRole(String(agent.name), options.reviewers.agents, options.reviewers.prReviewerAgents)
      if (!role) continue
      editor.update(agent.id, (draft) => {
        draft.mode = "subagent"
        if (role === SUBAGENT_ROLE_ERRAND_RUNNER || role === SUBAGENT_ROLE_REVIEWER || role === SUBAGENT_ROLE_PR_REVIEWER) {
          draft.permissions = [
            ...draft.permissions,
            { action: PERMISSION_ACTION_EDIT, resource: "*", effect: PERMISSION_EFFECT_DENY },
          ]
        }
      })
    }
  })
}

/** Registers the group workflow hooks: guideline injection, deterministic truncation, idle nudge, and gates. */
async function registerGroupHooks(
  ctx: PluginContext,
  options: AgentsOptions,
  hooks: AgentsHooks,
): Promise<void> {
  const idleNudges = new Map<string, number>()
  await ctx.session.hook(SESSION_PROMPT_HOOK, async (event) => {
    idleNudges.delete(event.sessionID)
    await syncGuidelineInstruction(ctx, options, hooks, event.sessionID)
  })

  await ctx.tool.hook(TOOL_EXECUTE_AFTER_HOOK, async (event) => {
    idleNudges.delete(event.sessionID)
  })

  if (options.task.deterministicTruncation) {
    await ctx.session.hook(SESSION_COMPACTION_HOOK, async (event) => {
      const resolved = await hooks.store.resolve(event.sessionID, (id) => getParentSessionID(ctx, id))
      const context = resolved?.context ?? createSessionContext(new Date().toISOString())
      event.result = { summary: formatContextTruncation(context) }
    })
  }

  if (options.task.idleGuard) {
    await ctx.session.hook(SESSION_IDLE_HOOK, async (event) => {
      if (event.background?.length || (await getParentSessionID(ctx, event.sessionID))) return
      const agent = await getSessionAgent(ctx, event.sessionID)
      if (isDiscussionAgent(agent, options.task.discussionAgents)) return
      const resolved = await hooks.store.resolve(event.sessionID, (id) => getParentSessionID(ctx, id))
      const group = resolved?.context.group
      if (!group || group.state !== GROUP_STATE_LOCKED) return
      if (!group.tasks.some((task) => task.state !== GROUP_TASK_STATE_CLOSED)) return
      const nudges = idleNudges.get(event.sessionID) ?? 0
      if (nudges >= DEFAULT_MAX_IDLE_NUDGES) return
      idleNudges.set(event.sessionID, nudges + 1)
      await ctx.session.synthetic({
        sessionID: event.sessionID,
        text: formatContextTruncation(resolved.context),
        description: IDLE_NUDGE_DESCRIPTION,
      })
    })
  }

  await ctx.permission.hook(PERMISSION_EVALUATE_HOOK, async (event) => {
    const isEdit = event.action === PERMISSION_ACTION_EDIT
    if (!isEdit && event.action !== PERMISSION_ACTION_SHELL) return
    const agent = await getSessionAgent(ctx, event.sessionID)
    const parentID = await getParentSessionID(ctx, event.sessionID)
    const ancestors = await collectAncestorAgents((id) => getParentSessionID(ctx, id), (id) => getSessionAgent(ctx, id), event.sessionID, agent)
    const discussionAgent = ancestors.find((candidate) => isDiscussionAgent(candidate, options.task.discussionAgents))
    const role = parentID ? resolveSubagentRole(agent, options.reviewers.agents, options.reviewers.prReviewerAgents) : undefined
    if (event.action === PERMISSION_ACTION_SHELL) {
      if (discussionAgent) {
        event.effect = PERMISSION_EFFECT_DENY
        event.message = `agent '${discussionAgent}' is a discussion agent and is read-only; shell commands are denied in discussion mode`
        return
      }
      if ((role === SUBAGENT_ROLE_ERRAND_RUNNER || role === SUBAGENT_ROLE_REVIEWER) && !event.resources.every(isReadOnlyShellCommand)) {
        event.effect = PERMISSION_EFFECT_DENY
        event.message = `agent '${agent}' (${role}) is read-only; only read-only shell commands are allowed`
      }
      if (
        role === SUBAGENT_ROLE_PR_REVIEWER &&
        !event.resources.every((resource) => isReadOnlyShellCommand(resource) || isForgeReviewShellCommand(resource))
      ) {
        event.effect = PERMISSION_EFFECT_DENY
        event.message = `agent '${agent}' (${role}) may only run read-only commands and post Auto-Review verdict comments on pull requests`
      }
      return
    }
    if (role === SUBAGENT_ROLE_ERRAND_RUNNER || role === SUBAGENT_ROLE_REVIEWER || role === SUBAGENT_ROLE_PR_REVIEWER) {
      event.effect = PERMISSION_EFFECT_DENY
      event.message = `agent '${agent}' (${role}) is read-only and cannot edit files`
      return
    }
    const resolved = await hooks.store.resolve(event.sessionID, (id) => getParentSessionID(ctx, id))
    const denial = getGroupEditDenial({
      context: resolved?.context,
      agent: discussionAgent ?? agent,
      discussionAgents: options.task.discussionAgents,
      resources: event.resources,
      locationDirectory: ctx.location.directory,
      worktreeRoot: options.task.worktreeRoot,
    })
    if (denial === undefined) return
    event.effect = PERMISSION_EFFECT_DENY
    event.message = denial
  })
}

/** Entry point for the otti-agents plugin: guards plus task-group tools over the per-session Context. */
export default Plugin.define({
  id: "otti-agents",
  async setup(ctx) {
    const options = loadAgentsOptions(ctx)
    if (!options) return
    await registerGuards(ctx, options.guards)
    if (!options.task.enabled) return
    const service = createGroupService(ctx, options)
    const hooks: AgentsHooks = {
      store: new ContextStore(ctx.storage),
      getCodingRules: createCodingRulesLoader(),
      loadBehaviour: createCachedAssetLoader(loadBehaviourGuidelines, "behaviour guidelines"),
    }
    await ctx.tool.transform((editor) => {
      registerGroupTools(editor as unknown as GroupToolEditor, service)
    })
    await registerRoleAgents(ctx, options)
    await registerGroupHooks(ctx, options, hooks)
  },
})
