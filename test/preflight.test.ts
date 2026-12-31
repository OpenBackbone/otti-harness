import { describe, expect, test } from "bun:test"
import {
  DEFAULT_GENERATED_PATHS,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_NEEDS_HUMAN_LABELS,
  DEFAULT_PROTECTED_PATHS,
} from "../src/constants"
import { checkSkipMarkers, getProtectedPathsForRepo, isTestPath } from "../src/identity/diff-policy"
import { getChecklistItems } from "../src/task/policy"
import {
  checkBranchProtection,
  checkCommitStatus,
  checkPlanComments,
  checkPullRequestFiles,
  checkPullRequestShape,
  checkReviewComments,
  type ForgeComment,
  type PullRequestFile,
} from "../src/identity/preflight"

const BOT = "demo-bot"
const SHA = "a".repeat(40)
const OTHER_SHA = "b".repeat(40)
const REPO = "example/demo"
const TASK_REF = "example/tasks#1"
const CI_CONTEXT = "ci / checks (pull_request)"

const REPO_PROTECTED = {
  homelab: ["ci/**", "workspace.yaml", "config/routes.yaml", "platform/ingress/**"],
  playbook: ["skills/task/**"],
}

function fileEntry(
  filename: string,
  status = "changed",
  additions: unknown = 1,
  deletions: unknown = 0,
  previous?: unknown,
): PullRequestFile {
  const entry: PullRequestFile = { filename, status, additions, deletions }
  if (previous !== undefined) entry.previous_filename = previous
  return entry
}

function makeComment(body: string, overrides: Partial<ForgeComment> = {}): ForgeComment {
  return { id: 1, user: { login: BOT }, created_at: 1, updated_at: 1, body, ...overrides }
}

function makePlan(overrides: Partial<ForgeComment> = {}): ForgeComment {
  return makeComment("Auto-Plan\nShip the guard.\n\n## Prior art\n- Existing guard: reuse.", overrides)
}

function makeReview(overrides: Partial<ForgeComment> = {}): ForgeComment {
  return makeComment(`Auto-Review: ${SHA}\nChecked rollback.\nVERDICT: APPROVE`, overrides)
}

function checkFiles(files: PullRequestFile[], count = files.length, repo = REPO) {
  return checkPullRequestFiles(files, count, {
    protectedPaths: getProtectedPathsForRepo(DEFAULT_PROTECTED_PATHS, REPO_PROTECTED, repo),
    generatedPaths: DEFAULT_GENERATED_PATHS,
    maxChangedLines: DEFAULT_MAX_CHANGED_LINES,
    protectTests: true,
  })
}

describe("merge preflight plan and review parity", () => {
  test("accepts valid Auto-Plan with non-empty Prior art and rejects invalid ones", () => {
    expect(checkPlanComments([makePlan()], { expectedAuthor: BOT })).toBeUndefined()
    expect(
      checkPlanComments([makePlan({ body: "Auto-Plan\n\n## Prior art\n```\nreal comparison\n```\n" })], {
        expectedAuthor: BOT,
      }),
    ).toBeUndefined()
    expect(getChecklistItems("- notes\n  [ ] literal example\n  - [ ] real task")).toEqual({
      checked: [],
      unchecked: ["real task"],
    })
    for (const comments of [
      [],
      [makePlan({ updated_at: 2 })],
      [makePlan({ user: { login: "other" } })],
      [makePlan({ body: "Auto-Plan\nMissing prior art." })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n\n## Reuse\n- None." })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n-\n* \n1.\n" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n### Standards\n\n## Reuse\n- None." })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n```\n```\n" })],
      [makePlan({ body: "Auto-Plan\n\n```\n## Prior art\n- Example\n```\n" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n# Other\n- Item\n" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n##\tReuse\n- Item\n" })],
      [makePlan(), makePlan({ id: 2, body: "Auto-Plan\rMissing prior art." })],
      [makePlan({ body: "Auto-Plan\n\n    ```\n    ## Prior art\n    - Example\n    ```" })],
      [makePlan({ body: "Auto-Plan\n\n\t```\n\t## Prior art\n\t- Example\n\t```" })],
      [makePlan({ body: "Auto-Plan\n\n- ```\n  ## Prior art\n  - Example\n  ```" })],
      [makePlan({ body: "Auto-Plan\n\n- ```\n  ## Prior art\n  - Example" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n  ```\n  ```\n" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n    ```\n    ```\n" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n\t```\n\t```\n" })],
      [makePlan({ body: "Auto-Plan\n\n## Prior art\n- ```\n  ```\n" })],
    ]) {
      expect(checkPlanComments(comments, { expectedAuthor: BOT })).toBeDefined()
    }
  })

  test("rejects reused, edited, untrusted, stale, or trailing-comment reviews", () => {
    const reject = makeReview({
      id: 2,
      body: `Auto-Review: ${SHA}\nNeeds work.\nVERDICT: CHANGES`,
    })
    expect(checkReviewComments([makeReview(), reject, makeReview({ id: 3 })], SHA, { expectedAuthor: BOT })).toBeUndefined()
    for (const comments of [
      [],
      [reject, makeReview()],
      [makeReview({ updated_at: 2 })],
      [makeReview({ user: { login: "other" } })],
      [makeReview(), { id: 9, user: { login: BOT }, created_at: 1, updated_at: 1, body: "note" }],
      [makeReview({ body: `Auto-Review: ${SHA}\nVERDICT: APPROVE\nVERDICT: APPROVE` })],
      [makeReview({ body: `Auto-Review: ${SHA}\nNotes\rVERDICT: CHANGES\nVERDICT: APPROVE` })],
    ]) {
      expect(checkReviewComments(comments, SHA, { expectedAuthor: BOT })).toBeDefined()
    }
    expect(checkReviewComments([makeReview()], OTHER_SHA, { expectedAuthor: BOT })).toBeDefined()
  })
})

describe("merge preflight branch protection, status, and PR shape", () => {
  test("validates branch protection and required commit status contexts", () => {
    const branch = {
      protected: true,
      enable_status_check: true,
      status_check_contexts: [CI_CONTEXT],
      user_can_push: false,
      user_can_merge: true,
    }
    expect(checkBranchProtection(branch, [CI_CONTEXT])).toBeUndefined()
    expect(checkBranchProtection({ ...branch, protected: false }, [CI_CONTEXT])).toBeDefined()
    expect(checkBranchProtection({ ...branch, user_can_push: true }, [CI_CONTEXT])).toBeDefined()
    expect(checkBranchProtection({ ...branch, status_check_contexts: [] }, [CI_CONTEXT])).toBeDefined()

    const status = { state: "success", statuses: [{ context: CI_CONTEXT, status: "success" }] }
    expect(checkCommitStatus(status, [CI_CONTEXT])).toBeUndefined()
    expect(checkCommitStatus({ ...status, statuses: [] }, [CI_CONTEXT])).toBeDefined()
    expect(checkCommitStatus({ ...status, state: "pending" }, [CI_CONTEXT])).toBeDefined()
  })

  test("validates PR shape, task marker, and blocking labels", () => {
    const pull = {
      state: "open",
      draft: false,
      mergeable: true,
      user: { login: BOT },
      base: { ref: "main" },
      head: { sha: SHA, repo: { full_name: REPO } },
      body: `Auto-Task: ${TASK_REF}`,
      labels: [],
    }
    const expected = {
      repo: REPO,
      baseBranch: "main",
      sha: SHA,
      taskRef: TASK_REF,
      expectedAuthor: BOT,
      needsHumanLabels: DEFAULT_NEEDS_HUMAN_LABELS,
    }
    expect(checkPullRequestShape(pull, expected)).toBeUndefined()
    expect(checkPullRequestShape({ ...pull, body: `Auto-Task: ${TASK_REF}\r\n` }, expected)).toBeUndefined()
    expect(checkPullRequestShape({ ...pull, body: `    Auto-Task: ${TASK_REF}` }, expected)).toBeDefined()
    expect(checkPullRequestShape({ ...pull, draft: true }, expected)).toBeDefined()
    expect(checkPullRequestShape({ ...pull, body: "Auto-Task: example/tasks#99" }, expected)).toBeDefined()
    expect(checkPullRequestShape({ ...pull, labels: [{ name: "needs-human" }] }, expected)).toBeDefined()
    expect(checkPullRequestShape({ ...pull, head: { sha: OTHER_SHA, repo: { full_name: REPO } } }, expected)).toBeDefined()
  })
})

describe("merge preflight path, size, and skip-marker parity", () => {
  test("blocks protected paths at any depth and case-insensitively", () => {
    const protectedPaths = [
      "AGENTS.md",
      "nested/agents.md",
      "SKILL.md",
      "CODEOWNERS",
      "skills/task/reviewer.md",
      ".opencode/plugin.ts",
      ".gitea/workflows/ci.yml",
      "opencode.json",
      "opencode.jsonc",
      ".jscpd.json",
      "pudu.toml",
      "Cargo.toml",
      "package.json",
      "apps/web/package-lock.json",
      "pyproject.toml",
      "requirements-dev.txt",
      "go.mod",
      "Dockerfile",
      "apps/api/app.Dockerfile",
      "compose.yaml",
      "docker-compose.yml",
      "deploy/app.yaml",
      "src/Auth/session.py",
      "src/security/policy.rs",
      "config/secrets.yaml",
      "migrations/001_init.sql",
      "nested/deploy",
      ".gitea",
      "nested/skills",
      "dir\nname/AGENTS.md",
    ]
    for (const path of protectedPaths) {
      expect(checkFiles([fileEntry(path)])).toContain("protected path:")
    }
    expect(checkFiles([fileEntry("old.md", "renamed", 1, 0, "nested/AGENTS.md")])).toContain(
      "protected path:",
    )
    for (const path of ["ci/checks/pr_policy.py", "workspace.yaml", "config/routes.yaml", "platform/ingress/routes.py"]) {
      expect(checkFiles([fileEntry(path)], 1, "example/homelab")).toContain("protected path:")
    }
    for (const path of ["src/app.py", "config/hosts.yaml", "docs/guide.md", "ci/checks/foo.py"]) {
      expect(checkFiles([fileEntry(path)])).toBeUndefined()
    }
  })

  test("protects deleted or renamed-out tests and counts non-generated lines strictly", () => {
    expect(isTestPath("TESTS/test_app.py")).toBe(true)
    expect(checkFiles([fileEntry("tests/test_app.py", "deleted")])).toContain("deleted test file:")
    expect(checkFiles([fileEntry("src/helper.py", "renamed", 1, 0, "tests/old_test.py")])).toContain(
      "deleted test file:",
    )
    expect(checkFiles([fileEntry("tests/new_test.py", "renamed", 1, 0, "tests/old_test.py")])).toBeUndefined()
    expect(checkFiles([fileEntry("src/app.py", "changed", 500, 300)])).toBeUndefined()
    expect(checkFiles([fileEntry("src/app.py", "changed", 801, 0)])).toContain("over 800")
    expect(checkFiles([fileEntry("tests/fixtures/big.json", "changed", 10000, 0)])).toBeUndefined()
    expect(checkFiles([fileEntry("src/Fixtures/app.py", "changed", 801, 0)])).toContain("over 800")
    expect(checkFiles([fileEntry("src/app.py", "changed", -1, 0)])).toContain("unknown changed-line count")
    expect(checkFiles([fileEntry("src/app.py", "changed", true, 0)])).toContain("unknown changed-line count")
    expect(checkFiles([fileEntry("src/app.py", "added")], 2)).toContain("empty or incomplete diff")
  })

  test("refuses skip markers separated by form-feed or carriage return", () => {
    for (const line of ["import os \f# noqa: F401", "\f@pytest.mark.skip", "value = 1\r# noqa"]) {
      const diff = `diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+${line}\n`
      expect(checkSkipMarkers(diff, DEFAULT_GENERATED_PATHS).length).toBeGreaterThan(0)
    }
    const quoted = `diff --git a/tab\\tname.py b/tab\\tname.py\n--- "a/tab\\tname.py"\n+++ "b/tab\\tname.py"\n@@ -0,0 +1 @@\n+# noqa\n`
    expect(checkSkipMarkers(quoted, DEFAULT_GENERATED_PATHS).length).toBeGreaterThan(0)
    const srcFixtures = `diff --git a/src/Fixtures/app.py b/src/Fixtures/app.py\n--- a/src/Fixtures/app.py\n+++ b/src/Fixtures/app.py\n@@ -0,0 +1 @@\n+# noqa\n`
    expect(checkSkipMarkers(srcFixtures, DEFAULT_GENERATED_PATHS).length).toBeGreaterThan(0)
    const testFixtures = `diff --git a/test/fixtures/helper.py b/test/fixtures/helper.py\n--- a/test/fixtures/helper.py\n+++ a/test/fixtures/helper.py\n@@ -0,0 +1 @@\n+# noqa\n`
    expect(checkSkipMarkers(testFixtures, DEFAULT_GENERATED_PATHS)).toEqual([])
  })
})
