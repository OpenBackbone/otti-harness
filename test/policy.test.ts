import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  AUTO_PLAN_HEADER,
  AUTO_TASK_PREFIX,
  FORGE_GITHUB,
  FORGE_GITEA,
  FORGE_LOCAL,
  ISSUE_REF_PREFIX,
  REVIEW_VERDICT_APPROVE_LINE,
  REVIEW_VERDICT_CHANGES_LINE,
  STAGE_APPROVED,
  STAGE_FINISHED,
  STAGE_PLANNED,
  STAGE_REVIEWING,
  STAGE_STARTED,
  VERDICT_APPROVE,
  VERDICT_CHANGES,
  fullToolName,
  TOOL_NAMES,
} from "../src/constants"
import {
  checkPullRequestBody,
  checkSkipMarkers,
  computeSpecHash,
  deriveBranchName,
  detectForge,
  evaluateMergePolicy,
  formatIssueSnapshotSection,
  formatPlanComment,
  formatPullRequestBody,
  formatReviewComment,
  getChecklistItems,
  getEditDenial,
  getIssueSpecDrift,
  getModelFamily,
  getNumstatTargetPath,
  getProtectedPathsForRepo,
  getRemoteHost,
  getRepositoryShortName,
  getUncheckedChecklistItems,
  hasBlockingLabel,
  isEditTool,
  isTestPath,
  isValidBranchName,
  matchesGlob,
  parseNameStatus,
  parseNumstat,
  parseRemoteRepo,
} from "../src/task/policy"
import type { Stage, TaskState } from "../src/task/workflow"
import {
  TEST_BRANCH,
  TEST_FAMILY_A,
  TEST_GITEA_HOST,
  TEST_GITEA_URL,
  TEST_GITHUB_URL,
  TEST_NOW,
  TEST_PULL_REQUEST,
  TEST_REPO_LABEL,
  TEST_SHA_A,
  TEST_SOURCE_REPO,
  TEST_TASK_REF,
  TEST_WORKTREE_PATH,
} from "./constants"

const fixtureDirectory = join(import.meta.dir, "fixtures", "git")

function readFixture(name: string): string {
  return readFileSync(join(fixtureDirectory, name), "utf8")
}

function buildState(stage: Stage): TaskState {
  return {
    taskRef: TEST_TASK_REF,
    issueForge: FORGE_GITHUB,
    issueCwd: TEST_SOURCE_REPO,
    branch: TEST_BRANCH,
    stage,
    worktrees: [
      {
        repo: TEST_REPO_LABEL,
        path: TEST_WORKTREE_PATH,
        sourceRepo: TEST_SOURCE_REPO,
        forge: FORGE_GITHUB,
      },
    ],
    pullRequests: [TEST_PULL_REQUEST],
    activePullRequestKey: `${TEST_REPO_LABEL}#7`,
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  }
}

describe("path globs and branch names", () => {
  test("matches globs across path segments", () => {
    expect(matchesGlob("**/*.ts", "src/app.ts")).toBe(true)
    expect(matchesGlob("**/*.ts", "app.ts")).toBe(true)
    expect(matchesGlob("src/**", "src/nested/file.py")).toBe(true)
    expect(matchesGlob("*.md", "docs/readme.md")).toBe(false)
    expect(matchesGlob("requirements*.txt", "requirements-dev.txt")).toBe(true)
    expect(matchesGlob("./src/**", "src/app.ts")).toBe(true)
    expect(matchesGlob("**/auth/**", "services/api/auth/login.ts")).toBe(true)
  })

  test("recognizes test paths by directory and file name", () => {
    expect(isTestPath("tests/test_app.py")).toBe(true)
    expect(isTestPath("src/app.test.ts")).toBe(true)
    expect(isTestPath("src/app.spec.tsx")).toBe(true)
    expect(isTestPath("pkg/app_test.go")).toBe(true)
    expect(isTestPath("src/testing/helper.ts")).toBe(false)
    expect(isTestPath("contest.txt")).toBe(false)
  })

  test("validates and derives branch names", () => {
    expect(isValidBranchName("42-add-widget")).toBe(true)
    expect(isValidBranchName("feature/valid_branch-1")).toBe(true)
    expect(isValidBranchName("-bad")).toBe(false)
    expect(isValidBranchName("bad..branch")).toBe(false)
    expect(isValidBranchName("bad//branch")).toBe(false)
    expect(isValidBranchName("bad branch")).toBe(false)
    expect(isValidBranchName("branch/")).toBe(false)
    expect(deriveBranchName(42, "Add Widget!")).toBe(TEST_BRANCH)
    expect(deriveBranchName(42, "!!!")).toBe("42")
    const long = deriveBranchName(7, "A".repeat(100))
    expect(long.length).toBeLessThanOrEqual("7-".length + 40)
    expect(long.endsWith("-")).toBe(false)
  })

  test("merges global and repository-specific protected paths", () => {
    expect(getRepositoryShortName(TEST_REPO_LABEL)).toBe("widget")
    const paths = getProtectedPathsForRepo(["AGENTS.md"], { widget: ["deploy/**"] }, TEST_REPO_LABEL)
    expect(paths).toEqual(["AGENTS.md", "deploy/**"])
  })
})

describe("git diff parsing", () => {
  test("parses real numstat output including renames and binary files", () => {
    expect(parseNumstat(readFixture("numstat.txt"))).toEqual([
      { path: "added.txt", additions: 1, deletions: 0 },
      { path: "image.bin", additions: 0, deletions: 0 },
      { path: "kept.txt", additions: 1, deletions: 1 },
      { path: "new.txt", additions: 0, deletions: 0 },
      { path: "removed.txt", additions: 0, deletions: 1 },
    ])
    expect(getNumstatTargetPath("src/{old => new}/file.ts")).toBe("src/new/file.ts")
    expect(getNumstatTargetPath("old name => new name")).toBe("new name")
  })

  test("parses real name-status output including renames and deletes", () => {
    expect(parseNameStatus(readFixture("name-status.txt"))).toEqual([
      { status: "added", path: "added.txt" },
      { status: "modified", path: "image.bin" },
      { status: "modified", path: "kept.txt" },
      { status: "renamed", path: "new.txt", previousPath: "old.txt" },
      { status: "deleted", path: "removed.txt" },
    ])
  })

  test("reports malformed diff rows", () => {
    expect(() => parseNumstat("not-a-row")).toThrow(/unexpected numstat row/)
    expect(() => parseNameStatus("M")).toThrow(/unexpected name-status row/)
    expect(() => parseNameStatus("R100\told")).toThrow(/unexpected name-status row/)
  })

  test("detects added skip markers in real unified diff output", () => {
    const violations = checkSkipMarkers(readFixture("skip-marker.diff"), [])
    expect(violations).toHaveLength(2)
    expect(violations[0]).toContain("sample.ts:2")
    expect(violations[1]).toContain("sample.ts:5")
    expect(checkSkipMarkers(readFixture("skip-marker.diff"), ["**/*.ts"])).toEqual([])
  })

  test("decodes quoted file paths in real unified diff output", () => {
    expect(checkSkipMarkers(readFixture("quoted-path.diff"), [])).toEqual([])
  })

  test("decodes quoted paths in name-status and numstat output", () => {
    expect(parseNameStatus(readFixture("quoted-name-status.txt"))).toEqual([
      { status: "renamed", path: "nêw.txt", previousPath: "old.txt" },
      { status: "deleted", path: "removed.txt" },
      { status: "added", path: "requirementsé.txt" },
      { status: "added", path: "ta\tb.txt" },
    ])
    expect(parseNumstat(readFixture("quoted-numstat.txt"))).toEqual([
      { path: "nêw.txt", additions: 0, deletions: 0 },
      { path: "removed.txt", additions: 0, deletions: 1 },
      { path: "requirementsé.txt", additions: 1, deletions: 0 },
      { path: "ta\tb.txt", additions: 1, deletions: 0 },
    ])
  })

  test("decodes mixed quoted and unquoted rename sides", () => {
    expect(parseNameStatus(readFixture("mixed-quoted-name-status.txt"))).toEqual([
      { status: "renamed", path: 'a"new.txt', previousPath: 'a"old.txt' },
      { status: "renamed", path: "dir é/nêw.txt", previousPath: "dir é/old.txt" },
      { status: "renamed", path: "tab-new.txt", previousPath: "tab\told.txt" },
    ])
    expect(parseNumstat(readFixture("mixed-quoted-numstat.txt"))).toEqual([
      { path: 'a"new.txt', additions: 0, deletions: 0 },
      { path: "dir é/nêw.txt", additions: 0, deletions: 0 },
      { path: "tab-new.txt", additions: 0, deletions: 0 },
    ])
  })

  test("matches protected paths through quoted name-status rows", () => {
    const files = parseNameStatus(readFixture("quoted-name-status.txt")).filter(
      (file) => file.path === "requirementsé.txt",
    )
    const numstat = parseNumstat(readFixture("quoted-numstat.txt")).filter(
      (entry) => entry.path === "requirementsé.txt",
    )
    const violations = evaluateMergePolicy({
      files,
      numstat,
      protectedPaths: ["requirements*.txt"],
      generatedPaths: [],
      maxChangedLines: 20,
      protectTests: true,
    })
    expect(violations).toEqual(["protected path: requirementsé.txt"])
  })
})

describe("merge policy", () => {
  const defaultPolicy = {
    protectedPaths: ["AGENTS.md"],
    generatedPaths: ["bun.lock"],
    maxChangedLines: 20,
    protectTests: true,
  }

  test("passes a clean diff", () => {
    const violations = evaluateMergePolicy({
      ...defaultPolicy,
      files: [{ status: "modified", path: "src/app.ts" }],
      numstat: [{ path: "src/app.ts", additions: 10, deletions: 2 }],
    })
    expect(violations).toEqual([])
  })

  test("flags protected paths, deleted tests, and oversized diffs while ignoring generated lines", () => {
    const violations = evaluateMergePolicy({
      ...defaultPolicy,
      files: [
        { status: "modified", path: "AGENTS.md" },
        { status: "deleted", path: "tests/test_app.py" },
        { status: "renamed", previousPath: "src/app.test.ts", path: "src/app.ts" },
      ],
      numstat: [
        { path: "src/app.ts", additions: 30, deletions: 0 },
        { path: "bun.lock", additions: 1000, deletions: 0 },
      ],
    })
    expect(violations).toEqual([
      "protected path: AGENTS.md",
      "deleted test file: tests/test_app.py",
      "deleted test file: src/app.test.ts",
      "over 20 changed non-generated lines: 30",
    ])
  })

  test("flags empty diffs and honors disabled test protection", () => {
    expect(
      evaluateMergePolicy({
        files: [],
        numstat: [],
        protectedPaths: [],
        generatedPaths: [],
        maxChangedLines: 10,
        protectTests: true,
      }),
    ).toEqual(["empty diff"])
    expect(
      evaluateMergePolicy({
        files: [{ status: "deleted", path: "tests/test_app.py" }],
        numstat: [{ path: "tests/test_app.py", additions: 0, deletions: 5 }],
        protectedPaths: [],
        generatedPaths: [],
        maxChangedLines: 10,
        protectTests: false,
      }),
    ).toEqual([])
  })
})

describe("forge detection and repository parsing", () => {
  test("extracts hosts from scp and URL remotes", () => {
    expect(getRemoteHost(TEST_GITHUB_URL)).toBe("github.com")
    expect(getRemoteHost("git@github.com:acme/widget.git")).toBe("github.com")
    expect(getRemoteHost(TEST_GITEA_URL)).toBe(TEST_GITEA_HOST)
    expect(getRemoteHost("")).toBeUndefined()
    expect(getRemoteHost("not a remote")).toBeUndefined()
  })

  test("detects forge from remote and configured Gitea hosts", () => {
    expect(detectForge(TEST_GITHUB_URL, [])).toBe(FORGE_GITHUB)
    expect(detectForge(TEST_GITEA_URL, [TEST_GITEA_HOST])).toBe(FORGE_GITEA)
    expect(detectForge(TEST_GITEA_URL, [])).toBe(FORGE_LOCAL)
    expect(detectForge(undefined, [TEST_GITEA_HOST])).toBe(FORGE_LOCAL)
    expect(detectForge("https://gitlab.example/acme/widget.git", [])).toBe(FORGE_LOCAL)
  })

  test("parses owner and repository from remotes", () => {
    expect(parseRemoteRepo(TEST_GITHUB_URL)).toEqual({
      host: "github.com",
      owner: "acme",
      name: "widget",
      label: TEST_REPO_LABEL,
    })
    expect(parseRemoteRepo(TEST_GITEA_URL)?.label).toBe(TEST_REPO_LABEL)
    expect(parseRemoteRepo("https://github.com/acme")).toBeUndefined()
  })
})

describe("labels and model families", () => {
  test("finds blocking labels case-insensitively", () => {
    expect(hasBlockingLabel(["bug", "Needs-Human"], ["needs-human"])).toBe("Needs-Human")
    expect(hasBlockingLabel(["bug"], ["needs-human"])).toBeUndefined()
  })

  test("maps providers to configured families or keeps the provider as family", () => {
    expect(getModelFamily("openai", {})).toBe("openai")
    expect(getModelFamily("opencode-go", { "opencode-go": TEST_FAMILY_A })).toBe(TEST_FAMILY_A)
  })
})

describe("comment and PR body formatting", () => {
  test("formats the Auto-Plan comment once", () => {
    expect(formatPlanComment("Do the thing")).toBe(`${AUTO_PLAN_HEADER}\n\nDo the thing`)
    expect(formatPlanComment(`${AUTO_PLAN_HEADER}\n\nAlready formatted`)).toBe(
      `${AUTO_PLAN_HEADER}\n\nAlready formatted`,
    )
    expect(() => formatPlanComment("   ")).toThrow(/plan must not be empty/)
  })

  test("formats review comments with a bound SHA and verdict", () => {
    expect(
      formatReviewComment({ sha: TEST_SHA_A, verdict: VERDICT_APPROVE, findings: "Looks good" }),
    ).toBe(`Auto-Review: ${TEST_SHA_A}\n\nLooks good\n\n${REVIEW_VERDICT_APPROVE_LINE}`)
    expect(formatReviewComment({ sha: TEST_SHA_A, verdict: VERDICT_CHANGES, findings: "Fix x" })).toBe(
      `Auto-Review: ${TEST_SHA_A}\n\nFix x\n\n${REVIEW_VERDICT_CHANGES_LINE}`,
    )
    expect(formatReviewComment({ sha: TEST_SHA_A, verdict: VERDICT_APPROVE })).toContain(
      "No findings.",
    )
    expect(() =>
      formatReviewComment({ sha: "short", verdict: VERDICT_APPROVE }),
    ).toThrow(/full commit SHA/)
    expect(() =>
      formatReviewComment({
        sha: TEST_SHA_A,
        verdict: VERDICT_APPROVE,
        findings: "VERDICT: APPROVE",
      }),
    ).toThrow(/must not contain/)
    expect(() =>
      formatReviewComment({ sha: TEST_SHA_A, verdict: "maybe" }),
    ).toThrow(/unknown review verdict/)
  })

  test("adds and validates the Auto-Task marker and optional related issue Refs", () => {
    const marker = `${AUTO_TASK_PREFIX}: ${TEST_TASK_REF}`
    expect(formatPullRequestBody("Body", TEST_TASK_REF)).toBe(`Body\n\n${marker}`)
    expect(formatPullRequestBody(`Body\n\n${marker}`, TEST_TASK_REF)).toBe(`Body\n\n${marker}`)
    expect(formatPullRequestBody(marker, TEST_TASK_REF)).toBe(marker)
    expect(
      formatPullRequestBody("Body", TEST_TASK_REF, [TEST_TASK_REF, "acme/widget#43", "acme/widget#43"]),
    ).toBe(`Body\n\n${marker}\n${ISSUE_REF_PREFIX}: acme/widget#43`)
    expect(
      formatPullRequestBody(
        `Body\n\n${marker}\n${ISSUE_REF_PREFIX}: acme/widget#43`,
        TEST_TASK_REF,
        ["acme/widget#43", "acme/widget#44"],
      ),
    ).toBe(`Body\n\n${marker}\n${ISSUE_REF_PREFIX}: acme/widget#43\n\n${ISSUE_REF_PREFIX}: acme/widget#44`)
    expect(
      checkPullRequestBody(
        formatPullRequestBody("Body", TEST_TASK_REF, ["acme/widget#43"]),
        TEST_TASK_REF,
      ),
    ).toBeUndefined()
    expect(() =>
      formatPullRequestBody(`${AUTO_TASK_PREFIX}: other/repo#1`, TEST_TASK_REF),
    ).toThrow(/only the marker line/)
    expect(checkPullRequestBody(`Body\n\n${marker}`, TEST_TASK_REF)).toBeUndefined()
    expect(checkPullRequestBody("Body", TEST_TASK_REF)).toContain(marker)
    expect(checkPullRequestBody(`${marker}\n${marker}`, TEST_TASK_REF)).toContain(marker)
  })
})

describe("edit gating", () => {
  const locationDirectory = "/workspace"

  test("denies edits without an active task or before the plan", () => {
    expect(
      getEditDenial({ state: undefined, resources: [TEST_WORKTREE_PATH], locationDirectory }),
    ).toContain(fullToolName(TOOL_NAMES.taskStart))
    expect(
      getEditDenial({
        state: buildState(STAGE_STARTED),
        resources: [TEST_WORKTREE_PATH],
        locationDirectory,
      }),
    ).toContain(fullToolName(TOOL_NAMES.taskPlan))
    expect(
      getEditDenial({
        state: buildState(STAGE_FINISHED),
        resources: [TEST_WORKTREE_PATH],
        locationDirectory,
      }),
    ).toContain(fullToolName(TOOL_NAMES.taskStart))
  })

  test("allows edits inside task worktrees while editing stages are active", () => {
    const editingStages: readonly Stage[] = [STAGE_PLANNED, STAGE_REVIEWING, STAGE_APPROVED]
    for (const stage of editingStages) {
      expect(
        getEditDenial({
          state: buildState(stage),
          resources: [TEST_WORKTREE_PATH, `${TEST_WORKTREE_PATH}/src/app.ts`],
          locationDirectory,
        }),
      ).toBeUndefined()
    }
  })

  test("denies edits outside task worktrees, including prefix lookalikes", () => {
    expect(
      getEditDenial({
        state: buildState(STAGE_PLANNED),
        resources: ["/workspace/widget/src/app.ts"],
        locationDirectory,
      }),
    ).toContain("outside the active task worktrees")
    expect(
      getEditDenial({
        state: buildState(STAGE_PLANNED),
        resources: [`${TEST_WORKTREE_PATH}-other/file.ts`],
        locationDirectory,
      }),
    ).toContain("outside the active task worktrees")
    expect(
      getEditDenial({
        state: buildState(STAGE_PLANNED),
        resources: ["../outside.ts"],
        locationDirectory: TEST_WORKTREE_PATH,
      }),
    ).toContain("outside the active task worktrees")
  })

  test("recognizes editing tool names", () => {
    expect(isEditTool("write")).toBe(true)
    expect(isEditTool("edit")).toBe(true)
    expect(isEditTool("patch")).toBe(true)
    expect(isEditTool("read")).toBe(false)
  })
})

describe("issue spec snapshot and checklist helpers", () => {
  test("extracts checklist items outside fenced code blocks", () => {
    const markdown = [
      "- [ ] First item",
      "* [x] Second item",
      "+ [ ] Plus item",
      "1. [ ] Ordered dot",
      "2) [x] Ordered paren",
      "    ```",
      "- [ ] After indented backticks",
      "```md",
      "- [ ] Ignored fenced item",
      "```",
      "~~~",
      "~~~example",
      "- [ ] Still ignored in tilde",
      "~~~",
      "~~~~",
      "- [ ] Ignored tilde item",
      "~~~",
      "- [ ] Still ignored",
      "~~~~",
      "- [X] Third item",
    ].join("\n")
    expect(getChecklistItems(markdown)).toEqual({
      checked: ["Second item", "Ordered paren", "Third item"],
      unchecked: ["First item", "Plus item", "Ordered dot", "After indented backticks"],
    })
    expect(getUncheckedChecklistItems(markdown)).toEqual([
      "First item",
      "Plus item",
      "Ordered dot",
      "After indented backticks",
    ])
  })

  test("handles fences nested inside Markdown lists", () => {
    expect(getChecklistItems("- ```text\n  example\n  ```\n- [ ] ship")).toEqual({
      checked: [],
      unchecked: ["ship"],
    })
    expect(getChecklistItems("- parent\n\n    ~~~\n    - [ ] example\n    ~~~\n- [ ] ship")).toEqual({
      checked: [],
      unchecked: ["ship"],
    })
    expect(getChecklistItems("- parent\n  - ```text\n    - [ ] example\n    ```\n  - [ ] nested")).toEqual({
      checked: [],
      unchecked: ["nested"],
    })
    expect(getChecklistItems("- ```text\n- [ ] ship")).toEqual({
      checked: [],
      unchecked: ["ship"],
    })
    expect(getChecklistItems("Intro\n\n    ```\n- [ ] after top-level code")).toEqual({
      checked: [],
      unchecked: ["after top-level code"],
    })
    expect(getChecklistItems("-\t```text\n    example\n  - [ ] ship")).toEqual({
      checked: [],
      unchecked: ["ship"],
    })
    expect(getChecklistItems("- - [ ] ship")).toEqual({
      checked: [],
      unchecked: ["ship"],
    })
    expect(getChecklistItems("- - ```text\n    - [ ] example\n    ```\n  - [ ] ship")).toEqual({
      checked: [],
      unchecked: ["ship"],
    })
  })

  test("detects spec drift and dropped checklist items including duplicates", () => {
    const body = "- [ ] Keep A\n- [ ] Keep A\n- [ ] Keep B"
    const snapshot = {
      title: "Ship feature",
      body,
      author: "owner",
      hash: computeSpecHash("Ship feature", body),
      capturedAt: "2026-01-01T00:00:00.000Z",
    }
    expect(getIssueSpecDrift(snapshot, { title: "Ship feature", body })).toEqual({
      changed: false,
      liveHash: snapshot.hash,
      removedChecklistItems: [],
    })
    const checkedOff = getIssueSpecDrift(snapshot, {
      title: "Ship feature",
      body: "- [x] Keep A\n- [x] Keep A\n- [x] Keep B",
    })
    expect(checkedOff.changed).toBe(true)
    expect(checkedOff.removedChecklistItems).toEqual([])
    const dropped = getIssueSpecDrift(snapshot, {
      title: "Ship feature",
      body: "- [x] Keep A",
    })
    expect(dropped.removedChecklistItems).toEqual(["Keep A", "Keep B"])
    const section = formatIssueSnapshotSection(snapshot, {
      title: "Ship feature",
      body: "- [x] Keep A",
    })
    expect(section).toContain("Issue snapshot:")
    expect(section).toContain("WARNING")
    expect(section).toContain("Keep A; Keep B")
  })
})
