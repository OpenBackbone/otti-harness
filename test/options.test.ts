import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import {
  DEFAULT_BACKGROUND_MAX_FOREGROUND_TIMEOUT_MS,
  DEFAULT_BACKGROUND_MINIMUM_SLEEP_SECONDS,
  DEFAULT_BASE_BRANCH,
  DEFAULT_CLOSE_ISSUE_ON_FINISH,
  DEFAULT_COMPACTION_INPUT_LIMIT,
  DEFAULT_DETERMINISTIC_TRUNCATION,
  DEFAULT_DISCUSSION_AGENTS,
  DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
  DEFAULT_IDENTITY_PR_POLICY_CHECKER_PATH,
  DEFAULT_IDENTITY_REGISTRY_PATH,
  DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
  DEFAULT_IDLE_GUARD,
  DEFAULT_LOOP_GUARD_MESSAGES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MERGE_METHOD,
  DEFAULT_NEEDS_HUMAN_LABELS,
  DEFAULT_PRIOR_ART_HEADING,
  DEFAULT_PROTECTED_PATHS,
  DEFAULT_REQUIRE_BRANCH_PROTECTION,
  DEFAULT_WORKTREE_ROOT,
  FORGE_AUTO,
  LOG_PREFIX,
} from "../src/constants"
import { InvalidOptionsError, parseAgentsOptions, parseIdentityPluginOptions } from "../src/options"
import { TEST_CUSTOM_DISCUSSION_AGENTS, TEST_CUSTOM_IDENTITY_OPTIONS } from "./constants"

describe("plugin options", () => {
  test("fills every default for an empty options object", () => {
    const options = parseAgentsOptions({})
    expect(options.task).toEqual({
      enabled: true,
      forge: FORGE_AUTO,
      giteaHosts: [],
      baseBranch: DEFAULT_BASE_BRANCH,
      worktreeRoot: DEFAULT_WORKTREE_ROOT,
      requirePlan: true,
      requireReview: true,
      requireCi: true,
      requiredChecks: [],
      requireBranchProtection: DEFAULT_REQUIRE_BRANCH_PROTECTION,
      priorArtHeading: DEFAULT_PRIOR_ART_HEADING,
      mergeMethod: DEFAULT_MERGE_METHOD,
      deleteBranchOnMerge: false,
      protectedPaths: [...DEFAULT_PROTECTED_PATHS],
      repositoryProtectedPaths: {},
      generatedPaths: expect.any(Array),
      maxChangedLines: DEFAULT_MAX_CHANGED_LINES,
      protectTests: true,
      needsHumanLabels: [...DEFAULT_NEEDS_HUMAN_LABELS],
      requireCleanFinish: true,
      deleteLocalBranchOnFinish: true,
      autoCompact: false,
      discussionAgents: [...DEFAULT_DISCUSSION_AGENTS],
      deterministicTruncation: DEFAULT_DETERMINISTIC_TRUNCATION,
      closeIssueOnFinish: DEFAULT_CLOSE_ISSUE_ON_FINISH,
      idleGuard: DEFAULT_IDLE_GUARD,
    })
    expect(options.guards.compactionCap).toEqual({
      enabled: true,
      inputLimit: DEFAULT_COMPACTION_INPUT_LIMIT,
      exclude: [],
    })
    expect(options.guards.backgroundShell).toEqual({
      enabled: true,
      maxForegroundTimeoutMs: DEFAULT_BACKGROUND_MAX_FOREGROUND_TIMEOUT_MS,
      minimumSleepSeconds: DEFAULT_BACKGROUND_MINIMUM_SLEEP_SECONDS,
    })
    expect(options.guards.loopGuard).toMatchObject({
      enabled: true,
      observeOnly: false,
      modelPattern: /.*/i,
      readDeduplication: { enabled: true, tools: new Set(["read"]) },
      repeatDetection: {
        enabled: true,
        warnAt: 2,
        correctAt: 3,
        exemptTools: new Set(["question"]),
      },
      messages: DEFAULT_LOOP_GUARD_MESSAGES,
      verdictLog: {
        enabled: false,
        directory: join(homedir(), ".local/share/opencode/otti-harness"),
        retentionDays: 30,
      },
    })
    expect(options.codingRules).toEqual({ enabled: true })
    expect(options.reviewers).toEqual({ agents: {}, providerFamilies: {} })
    expect(options.binaries).toEqual({ git: "git", gh: "gh", gt: "gt" })
    expect(parseIdentityPluginOptions({}).identity).toEqual({
      enabled: true,
      registryPath: DEFAULT_IDENTITY_REGISTRY_PATH,
      workspaceLayoutPath: DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
      ingressRoutesPath: DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
      prPolicyCheckerPath: DEFAULT_IDENTITY_PR_POLICY_CHECKER_PATH,
      sync: true,
    })
  })

  test("accepts a complete custom configuration", () => {
    const options = parseAgentsOptions({
      task: {
        enabled: false,
        forge: "gitea",
        giteaHosts: ["git.example.test"],
        baseBranch: "trunk",
        worktreeRoot: "worktrees",
        requirePlan: false,
        requireReview: false,
        requireCi: false,
        requiredChecks: ["ci / checks"],
        requireBranchProtection: false,
        priorArtHeading: "## Reuse",
        mergeMethod: "squash",
        deleteBranchOnMerge: true,
        protectedPaths: ["AGENTS.md", "deploy/**"],
        repositoryProtectedPaths: { widget: ["src/secrets/**"] },
        generatedPaths: ["bun.lock"],
        maxChangedLines: 50,
        protectTests: false,
        needsHumanLabels: ["owner"],
        requireCleanFinish: false,
        deleteLocalBranchOnFinish: false,
        autoCompact: true,
        discussionAgents: [...TEST_CUSTOM_DISCUSSION_AGENTS],
        deterministicTruncation: false,
        closeIssueOnFinish: false,
        idleGuard: false,
      },
      guards: {
        compactionCap: { enabled: false, inputLimit: 1000, exclude: ["p/m"] },
        backgroundShell: {
          enabled: false,
          maxForegroundTimeoutMs: 5000,
          minimumSleepSeconds: 5,
        },
        loopGuard: {
          enabled: false,
          modelPattern: "^openai/",
          observeOnly: true,
          readDeduplication: { enabled: false, tools: ["grep"] },
          repeatDetection: { enabled: false, warnAt: 4, correctAt: 5, exemptTools: ["read"] },
          messages: {
            unchangedRead: "same",
            repeatWarning: "warn {tool} {count}",
            repeatCorrection: "correct {tool} {count}",
          },
          verdictLog: {
            enabled: true,
            directory: "/tmp/otti-verdicts",
            retentionDays: 7,
          },
        },
      },
      codingRules: { enabled: false },
      reviewers: {
        agents: { "reviewer-astra": "openai" },
        providerFamilies: { "opencode-go": "deepseek" },
      },
      binaries: { git: "/usr/bin/git", gh: "/usr/bin/gh", gt: "/usr/bin/gt" },
    })
    expect(options.task.enabled).toBe(false)
    expect(options.task.forge).toBe("gitea")
    expect(options.task.giteaHosts).toEqual(["git.example.test"])
    expect(options.task.repositoryProtectedPaths).toEqual({ widget: ["src/secrets/**"] })
    expect(options.task.autoCompact).toBe(true)
    expect(options.task.discussionAgents).toEqual(TEST_CUSTOM_DISCUSSION_AGENTS)
    expect(options.task.deterministicTruncation).toBe(false)
    expect(options.task.closeIssueOnFinish).toBe(false)
    expect(options.task.idleGuard).toBe(false)
    expect(options.guards.compactionCap.inputLimit).toBe(1000)
    expect(options.guards.loopGuard.modelPattern.test("openai/gpt")).toBe(true)
    expect(options.guards.loopGuard.readDeduplication.tools.has("grep")).toBe(true)
    expect(options.guards.loopGuard.verdictLog.enabled).toBe(true)
    expect(options.codingRules.enabled).toBe(false)
    expect(options.reviewers.agents["reviewer-astra"]).toBe("openai")
    expect(options.binaries.gh).toBe("/usr/bin/gh")
    expect(parseIdentityPluginOptions({ identity: TEST_CUSTOM_IDENTITY_OPTIONS }).identity).toEqual(
      TEST_CUSTOM_IDENTITY_OPTIONS,
    )
  })

  test("expands a leading home directory prefix", () => {
    const agents = parseAgentsOptions({
      guards: { loopGuard: { verdictLog: { directory: "~/verdicts" } } },
    })
    expect(agents.guards.loopGuard.verdictLog.directory).toBe(join(homedir(), "verdicts"))
    const identity = parseIdentityPluginOptions({ identity: { registryPath: "~/identities.yaml" } })
    expect(identity.identity.registryPath).toBe(join(homedir(), "identities.yaml"))
  })

  test("rejects invalid option types and ranges", () => {
    const invalidInputs: unknown[] = [
      null,
      [],
      "text",
      { task: [] },
      { task: { forge: "gitlab" } },
      { task: { mergeMethod: "fast-forward" } },
      { task: { maxChangedLines: 0 } },
      { task: { maxChangedLines: 1.5 } },
      { task: { baseBranch: "" } },
      { task: { requirePlan: "yes" } },
      { task: { discussionAgents: ["plan", ""] } },
      { task: { deterministicTruncation: "yes" } },
      { task: { closeIssueOnFinish: 1 } },
      { task: { idleGuard: "no" } },
      { task: { protectedPaths: ["ok", ""] } },
      { task: { repositoryProtectedPaths: { widget: "not-a-list" } } },
      { task: { repositoryProtectedPaths: JSON.parse('{"__proto__":["a"]}') } },
      { task: { repositoryProtectedPaths: { constructor: ["a"] } } },
      { task: { repositoryProtectedPaths: { prototype: ["a"] } } },
      { task: { repositoryProtectedPaths: { "": ["a"] } } },
      { task: { repositoryProtectedPaths: Object.create({ widget: ["a"] }) } },
      { reviewers: { agents: { reviewer: "" } } },
      { guards: { compactionCap: { inputLimit: 0 } } },
      { guards: { backgroundShell: { minimumSleepSeconds: 0 } } },
      { guards: { loopGuard: { modelPattern: "[" } } },
      { guards: { loopGuard: { repeatDetection: { warnAt: 1 } } } },
      { guards: { loopGuard: { repeatDetection: { warnAt: 4, correctAt: 3 } } } },
      { guards: { loopGuard: { verdictLog: { retentionDays: 0 } } } },
      { codingRules: { enabled: "no" } },
      { taks: {} },
      { task: { requirePlans: true } },
      { reviewers: { agent: {} } },
      { binaries: { gti: "gh" } },
      { guards: { loopGuard: { repeatDetection: { warnsAt: 2 } } } },
      { guards: { loopGuard: { messages: { repeatWarn: "x" } } } },
      { guards: { loopGuard: { verdictLog: { director: "/tmp/x" } } } },
      { codingRules: { enable: true } },
    ]
    for (const input of invalidInputs) {
      expect(() => parseAgentsOptions(input)).toThrow(InvalidOptionsError)
    }
    const invalidIdentityInputs: unknown[] = [
      { identity: { registrPath: "x" } },
      { identity: { enabled: "yes" } },
      { identity: { registryPath: "" } },
      { identity: { workspaceLayoutPath: 42 } },
      { identity: { sync: "no" } },
      { task: { forge: "gitlab" } },
      { guards: {} },
      { reviewers: {} },
    ]
    for (const input of invalidIdentityInputs) {
      expect(() => parseIdentityPluginOptions(input)).toThrow(InvalidOptionsError)
    }
    expect(() => parseAgentsOptions({ identity: {} })).toThrow(InvalidOptionsError)
  })

  test("uses the plugin log prefix", () => {
    expect(LOG_PREFIX).toBe("otti-harness:")
  })
})
