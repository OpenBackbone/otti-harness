import { describe, expect, test } from "bun:test"
import {
  ARG_METHOD,
  ARG_RAW_FIELD,
  CHECKS_JSON_FIELDS,
  DEFAULT_ISSUE_COMMENTS_LIMIT,
  FLAG_JSON,
  FLAG_PAGINATE,
  FLAG_SLURP,
  FORGE_API,
  GITEA_ISSUE_COMMENTS_JSON_FIELDS,
  GITHUB_API_BODY_FIELD_PREFIX,
  GITHUB_ISSUE_COMMENTS_PER_PAGE,
  GITHUB_PR_JSON_FIELDS,
  GITEA_PR_JSON_FIELDS,
  HTTP_METHOD_PATCH,
  ISSUE_JSON_FIELDS,
  LOCAL_ISSUE_REF,
  TASK_STATE_COMMENT_MARKER,
} from "../src/constants"
import {
  createForge,
  evaluateChecks,
  normalizeIssueAuthor,
  parseTaskRef,
  type ForgeCallOptions,
} from "../src/task/forge"
import {
  TEST_BOT_AUTHOR,
  TEST_GITEA_COMMENT_ID,
  TEST_GITEA_ISSUE_URL,
  TEST_GITHUB_COMMENT_ID,
  TEST_GITHUB_URL,
  TEST_ISSUE_URL,
  TEST_OTHER_AUTHOR,
  TEST_RELEASE_BRANCH,
  TEST_REPO_LABEL,
  TEST_SHA_A,
  TEST_TASK_REF,
} from "./constants"
import { makeRunner, ok } from "./helpers"

const callOptions: ForgeCallOptions = {
  cwd: "/workspace",
  binaries: { git: "git", gh: "gh", gt: "gt" },
}
const createPullRequestInput = {
  title: "Add widget",
  body: "Body",
  base: "main",
  head: "42-add-widget",
}

describe("task reference parsing", () => {
  test("parses qualified references and issue URLs", () => {
    expect(parseTaskRef(TEST_TASK_REF)).toEqual({ repo: TEST_REPO_LABEL, number: 42 })
    expect(parseTaskRef(TEST_ISSUE_URL)).toEqual({
      repo: TEST_REPO_LABEL,
      number: 42,
      url: TEST_ISSUE_URL,
      host: "github.com",
    })
    expect(parseTaskRef("https://git.example.test/acme/widget/pull/9")).toEqual({
      repo: TEST_REPO_LABEL,
      number: 9,
      url: "https://git.example.test/acme/widget/pull/9",
      host: "git.example.test",
    })
  })

  test("rejects invalid references", () => {
    expect(parseTaskRef("not a task")).toBeUndefined()
    expect(parseTaskRef("acme#1")).toBeUndefined()
    expect(parseTaskRef("https://github.com/acme/widget")).toBeUndefined()
  })
})

describe("check evaluation", () => {
  test("requires at least one check", () => {
    expect(evaluateChecks([])).toEqual({ green: false, detail: "no checks reported" })
  })

  test("accepts passing, skipped, and neutral check states", () => {
    expect(
      evaluateChecks([
        { name: "ci", state: "success" },
        { name: "optional", state: "skipped" },
        { name: "lint", state: "pass" },
      ]),
    ).toEqual({ green: true, detail: "all checks passed" })
  })

  test("reports failing and pending checks", () => {
    expect(
      evaluateChecks([
        { name: "ci", state: "success" },
        { name: "test", state: "pending" },
        { name: "lint", state: "failure" },
      ]),
    ).toEqual({ green: false, detail: "test=pending, lint=failure" })
  })
})

describe("GitHub forge adapter", () => {
  test("views and comments on an issue", async () => {
    const { runner, commands } = makeRunner(() =>
      ok(
        JSON.stringify({
          state: "OPEN",
          title: "Add widget",
          labels: ["bug", { name: "change" }],
          body: "Original spec",
          author: { is_bot: false, login: "owner" },
        }),
      ),
    )
    const forge = createForge("github", runner)
    const issue = await forge.viewIssue(TEST_TASK_REF, callOptions)
    expect(issue).toEqual({
      state: "open",
      title: "Add widget",
      labels: ["bug", "change"],
      body: "Original spec",
      author: "owner",
    })
    await forge.commentIssue(TEST_TASK_REF, "Auto-Plan\n\nBody", callOptions)
    expect(commands[0]).toEqual({
      command: "gh",
      args: ["issue", "view", TEST_ISSUE_URL, FLAG_JSON, ISSUE_JSON_FIELDS],
      cwd: "/workspace",
    })
    expect(commands[1]?.command).toBe("gh")
    expect(commands[1]?.args).toEqual(["issue", "comment", TEST_ISSUE_URL, "--body", "Auto-Plan\n\nBody"])
  })

  test("creates and views pull requests with JSON fields", async () => {
    const pullJson = JSON.stringify({
      number: 7,
      url: "https://github.com/acme/widget/pull/7",
      headRefOid: TEST_SHA_A,
      baseRefName: "main",
      state: "OPEN",
      labels: [],
      body: "Body\n\nAuto-Task: acme/widget#42",
    })
    const { runner, commands } = makeRunner((_command, args) => {
      if (args[1] === "create") return ok("https://github.com/acme/widget/pull/7\n")
      return ok(pullJson)
    })
    const forge = createForge("github", runner)
    const pull = await forge.createPullRequest(createPullRequestInput, callOptions)
    expect(pull).toEqual({
      number: 7,
      url: "https://github.com/acme/widget/pull/7",
      headSHA: TEST_SHA_A,
      baseBranch: "main",
      state: "open",
      labels: [],
      body: "Body\n\nAuto-Task: acme/widget#42",
    })
    expect(commands[0]?.args).toEqual([
      "pr",
      "create",
      "--title",
      "Add widget",
      "--body",
      "Body",
      "--base",
      "main",
      "--head",
      "42-add-widget",
    ])
    expect(commands[1]?.args).toEqual(["pr", "view", "7", FLAG_JSON, GITHUB_PR_JSON_FIELDS])
  })

  test("rejects unparseable pull request URLs and invalid JSON", async () => {
    const noUrl = makeRunner(() => ok("no url here"))
    expect(
      createForge("github", noUrl.runner).createPullRequest(
        { title: "t", body: "b", base: "main", head: "b" },
        callOptions,
      ),
    ).rejects.toThrow(/could not parse pull request number/)
    const badJson = makeRunner(() => ok("not json"))
    expect(createForge("github", badJson.runner).viewIssue(TEST_TASK_REF, callOptions)).rejects.toThrow(
      /invalid JSON/,
    )
  })

  test("comments, checks, and merges pull requests", async () => {
    const { runner, commands } = makeRunner((_command, args) => {
      if (args[1] === "checks") return ok(JSON.stringify([{ name: "ci", state: "SUCCESS" }]))
      return ok("")
    })
    const forge = createForge("github", runner)
    await forge.commentPullRequest(7, "Auto-Review", callOptions)
    expect(await forge.getChecks(7, callOptions)).toEqual({
      green: true,
      detail: "all checks passed",
    })
    await forge.mergePullRequest(
      { number: 7, sha: TEST_SHA_A, method: "squash", deleteBranch: true },
      callOptions,
    )
    expect(commands[0]?.args).toEqual(["pr", "comment", "7", "--body", "Auto-Review"])
    expect(commands[1]?.args).toEqual(["pr", "checks", "7", FLAG_JSON, CHECKS_JSON_FIELDS])
    expect(commands[2]?.args).toEqual([
      "pr",
      "merge",
      "7",
      "--match-head-commit",
      TEST_SHA_A,
      "--squash",
      "--delete-branch",
    ])
  })

  test("reports check command failures as not green", async () => {
    const { runner } = makeRunner(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "some checks failed",
    }))
    expect(await createForge("github", runner).getChecks(7, callOptions)).toEqual({
      green: false,
      detail: "some checks failed",
    })
  })

  test("detects Gitea remotes in forge options", async () => {
    expect(TEST_GITHUB_URL).toContain("github.com")
  })

  test("creates, lists comments, upserts state comments by REST ID, and closes GitHub issues", async () => {
    const planQuotingMarker = `Auto-Plan\n\nPersist state in ${TASK_STATE_COMMENT_MARKER}.`
    const commentsEndpoint = `repos/${TEST_REPO_LABEL}/issues/42/comments?per_page=${GITHUB_ISSUE_COMMENTS_PER_PAGE}`
    let listResponse = JSON.stringify([[{ id: 100, user: { login: TEST_BOT_AUTHOR }, body: planQuotingMarker }]])
    const { runner, commands } = makeRunner((_command, args) => {
      if (args[0] === "issue" && args[1] === "create") return ok(`${TEST_ISSUE_URL}\n`)
      if (args[0] === FORGE_API && args[1] === FLAG_PAGINATE) return ok(listResponse)
      return ok("")
    })
    const forge = createForge("github", runner)
    const created = await forge.createIssue(
      { title: "Add widget", body: "Spec body", labels: ["enhancement"] },
      callOptions,
    )
    expect(created).toEqual({ ref: TEST_TASK_REF, number: 42, url: TEST_ISSUE_URL })
    expect(commands[0]?.args).toEqual([
      "issue",
      "create",
      "--title",
      "Add widget",
      "--body",
      "Spec body",
      "--label",
      "enhancement",
    ])

    await forge.upsertStateComment(
      TEST_TASK_REF,
      TASK_STATE_COMMENT_MARKER,
      `${TASK_STATE_COMMENT_MARKER}\nv1`,
      callOptions,
    )
    expect(commands[1]?.args).toEqual([FORGE_API, FLAG_PAGINATE, FLAG_SLURP, commentsEndpoint])
    expect(commands[2]?.args).toEqual([
      "issue",
      "comment",
      TEST_ISSUE_URL,
      "--body",
      `${TASK_STATE_COMMENT_MARKER}\nv1`,
    ])

    listResponse = JSON.stringify([
      [
        { id: 100, user: { login: TEST_BOT_AUTHOR }, body: planQuotingMarker },
        { id: TEST_GITHUB_COMMENT_ID, user: { login: TEST_BOT_AUTHOR }, body: `${TASK_STATE_COMMENT_MARKER}\nv1` },
      ],
      [{ id: 101, user: { login: TEST_OTHER_AUTHOR }, body: "Human reply" }],
    ])
    await forge.upsertStateComment(
      TEST_TASK_REF,
      TASK_STATE_COMMENT_MARKER,
      `${TASK_STATE_COMMENT_MARKER}\nv2`,
      callOptions,
    )
    expect(commands[4]?.args).toEqual([
      FORGE_API,
      ARG_METHOD,
      HTTP_METHOD_PATCH,
      `repos/${TEST_REPO_LABEL}/issues/comments/${TEST_GITHUB_COMMENT_ID}`,
      ARG_RAW_FIELD,
      `${GITHUB_API_BODY_FIELD_PREFIX}${TASK_STATE_COMMENT_MARKER}\nv2`,
    ])

    listResponse = JSON.stringify([
      [
        { id: TEST_GITHUB_COMMENT_ID, user: { login: TEST_BOT_AUTHOR }, body: `${TASK_STATE_COMMENT_MARKER}\nv2` },
        { id: 102, user: { login: TEST_BOT_AUTHOR }, body: planQuotingMarker },
      ],
    ])
    await forge.upsertStateComment(
      TEST_TASK_REF,
      TASK_STATE_COMMENT_MARKER,
      `${TASK_STATE_COMMENT_MARKER}\nv3`,
      callOptions,
    )
    expect(commands[6]?.args).toEqual([
      FORGE_API,
      ARG_METHOD,
      HTTP_METHOD_PATCH,
      `repos/${TEST_REPO_LABEL}/issues/comments/${TEST_GITHUB_COMMENT_ID}`,
      ARG_RAW_FIELD,
      `${GITHUB_API_BODY_FIELD_PREFIX}${TASK_STATE_COMMENT_MARKER}\nv3`,
    ])

    listResponse = JSON.stringify([
      [{ id: "IC_non_numeric", user: { login: TEST_OTHER_AUTHOR }, body: `${TASK_STATE_COMMENT_MARKER}\nv3` }],
    ])
    await expect(
      forge.upsertStateComment(
        TEST_TASK_REF,
        TASK_STATE_COMMENT_MARKER,
        `${TASK_STATE_COMMENT_MARKER}\nv4`,
        callOptions,
      ),
    ).rejects.toThrow(/not a numeric REST ID/)

    await forge.closeIssue(TEST_TASK_REF, "Done in #7", callOptions)
    expect(commands[8]?.args).toEqual(["issue", "close", TEST_ISSUE_URL, "--comment", "Done in #7"])
  })
})

describe("Gitea forge adapter", () => {
  test("uses the gt CLI and Gitea JSON fields", async () => {
    const issueJson = JSON.stringify({
      state: "open",
      title: "Add widget",
      labels: [],
      body: "Gitea spec",
      author: "bot-user",
    })
    const pullJson = JSON.stringify({
      number: 9,
      url: "https://git.example.test/acme/widget/pulls/9",
      head_sha: TEST_SHA_A,
      base: TEST_RELEASE_BRANCH,
      state: "open",
      labels: ["needs-human"],
      merged: false,
      body: "Body",
    })
    const { runner, commands } = makeRunner((_command, args) => {
      if (args[0] === "issue") return ok(issueJson)
      if (args[1] === "create") return ok("https://git.example.test/acme/widget/pulls/9\n")
      if (args[1] === "view") return ok(pullJson)
      if (args[1] === "checks") return ok(JSON.stringify([{ name: "ci", state: "pass" }]))
      return ok("")
    })
    const forge = createForge("gitea", runner)
    expect(await forge.viewIssue(TEST_TASK_REF, callOptions)).toEqual({
      state: "open",
      title: "Add widget",
      labels: [],
      body: "Gitea spec",
      author: "bot-user",
    })
    await forge.commentIssue(TEST_TASK_REF, "Plan", callOptions)
    const pull = await forge.createPullRequest(createPullRequestInput, callOptions)
    expect(pull.number).toBe(9)
    expect(pull.headSHA).toBe(TEST_SHA_A)
    expect(pull.baseBranch).toBe(TEST_RELEASE_BRANCH)
    expect(pull.labels).toEqual(["needs-human"])
    await forge.commentPullRequest(9, "Review", callOptions)
    expect(await forge.getChecks(9, callOptions)).toEqual({
      green: true,
      detail: "all checks passed",
    })
    await forge.mergePullRequest(
      { number: 9, sha: TEST_SHA_A, method: "merge", deleteBranch: false },
      callOptions,
    )
    expect(commands[0]?.args).toEqual([
      "issue",
      "view",
      TEST_TASK_REF,
      FLAG_JSON,
      ISSUE_JSON_FIELDS,
    ])
    expect(commands[1]?.args).toEqual(["issue", "comment", TEST_TASK_REF, "--body", "Plan", "--yes"])
    expect(commands[2]?.args).toEqual([
      "pr",
      "create",
      "--title",
      "Add widget",
      "--body",
      "Body",
      "--base",
      "main",
      "--head",
      "42-add-widget",
      "--yes",
    ])
    expect(commands[3]?.args).toEqual(["pr", "view", "9", FLAG_JSON, GITEA_PR_JSON_FIELDS])
    expect(commands[4]?.args).toEqual(["pr", "comment", "9", "--body", "Review", "--yes"])
    expect(commands[5]?.args).toEqual(["pr", "checks", "9", FLAG_JSON, CHECKS_JSON_FIELDS])
    expect(commands[6]?.args).toEqual([
      "pr",
      "merge",
      "9",
      "--match-head-commit",
      TEST_SHA_A,
      "--merge",
      "--yes",
    ])
  })

  test("creates, lists, edits state comments, and closes Gitea issues", async () => {
    const planQuotingMarker = `Auto-Plan\n\nPersist state in ${TASK_STATE_COMMENT_MARKER}.`
    let commentListJson = JSON.stringify([
      { id: 10, author: TEST_BOT_AUTHOR, body: planQuotingMarker },
    ])
    const { runner, commands } = makeRunner((_command, args) => {
      if (args[0] === "issue" && args[1] === "create") return ok(`${TEST_GITEA_ISSUE_URL}\n`)
      if (args[0] === "issue" && args[1] === "comment" && args[2] === "list") return ok(commentListJson)
      return ok("")
    })
    const forge = createForge("gitea", runner)
    const created = await forge.createIssue(
      { title: "Add widget", body: "Spec body", labels: ["org:change"] },
      callOptions,
    )
    expect(created).toEqual({ ref: TEST_TASK_REF, number: 42, url: TEST_GITEA_ISSUE_URL })

    await forge.upsertStateComment(
      TEST_TASK_REF,
      TASK_STATE_COMMENT_MARKER,
      `${TASK_STATE_COMMENT_MARKER}\nv1`,
      callOptions,
    )
    expect(commands[1]?.args).toEqual([
      "issue",
      "comment",
      "list",
      TEST_TASK_REF,
      "--limit",
      DEFAULT_ISSUE_COMMENTS_LIMIT,
      FLAG_JSON,
      GITEA_ISSUE_COMMENTS_JSON_FIELDS,
    ])
    expect(commands[2]?.args).toEqual([
      "issue",
      "comment",
      TEST_TASK_REF,
      "--body",
      `${TASK_STATE_COMMENT_MARKER}\nv1`,
      "--yes",
    ])

    commentListJson = JSON.stringify([
      { id: 10, author: TEST_BOT_AUTHOR, body: planQuotingMarker },
      { id: TEST_GITEA_COMMENT_ID, author: TEST_BOT_AUTHOR, body: `${TASK_STATE_COMMENT_MARKER}\nv1` },
    ])
    await forge.upsertStateComment(
      TEST_TASK_REF,
      TASK_STATE_COMMENT_MARKER,
      `${TASK_STATE_COMMENT_MARKER}\nv2`,
      callOptions,
    )
    expect(commands[4]?.args).toEqual([
      "issue",
      "comment",
      "edit",
      String(TEST_GITEA_COMMENT_ID),
      "--body",
      `${TASK_STATE_COMMENT_MARKER}\nv2`,
    ])

    commentListJson = JSON.stringify([
      { id: "", author: TEST_BOT_AUTHOR, body: `${TASK_STATE_COMMENT_MARKER}\nv2` },
    ])
    await expect(
      forge.upsertStateComment(
        TEST_TASK_REF,
        TASK_STATE_COMMENT_MARKER,
        `${TASK_STATE_COMMENT_MARKER}\nv3`,
        callOptions,
      ),
    ).rejects.toThrow(/missing an ID/)

    commentListJson = "null"
    expect(await forge.listIssueComments(TEST_TASK_REF, callOptions)).toEqual([])

    await forge.closeIssue(TEST_TASK_REF, undefined, callOptions)
    expect(commands[7]?.args).toEqual(["issue", "close", TEST_TASK_REF])
  })
})

describe("local forge adapter", () => {
  test("accepts local operations without forge commands", async () => {
    const { runner, commands } = makeRunner(() => ok(""))
    const forge = createForge("local", runner)
    expect(await forge.createIssue({ title: "Local", body: "Spec" }, callOptions)).toEqual({
      ref: LOCAL_ISSUE_REF,
      number: 0,
      url: "",
    })
    expect(await forge.viewIssue(TEST_TASK_REF, callOptions)).toEqual({
      state: "open",
      title: "",
      labels: [],
      body: "",
      author: "",
    })
    expect(await forge.listIssueComments(TEST_TASK_REF, callOptions)).toEqual([])
    await forge.upsertStateComment(TEST_TASK_REF, TASK_STATE_COMMENT_MARKER, "state", callOptions)
    await forge.closeIssue(TEST_TASK_REF, "done", callOptions)
    expect(normalizeIssueAuthor("alice")).toBe("alice")
    expect(normalizeIssueAuthor({ login: "app/bot" })).toBe("app/bot")
    expect(normalizeIssueAuthor(null)).toBe("")
    await forge.commentIssue(TEST_TASK_REF, "ignored", callOptions)
    expect(await forge.getChecks(1, callOptions)).toEqual({
      green: true,
      detail: "local forge has no checks",
    })
    expect(commands).toEqual([])
  })

  test("rejects remote issues with missing or non-string body", async () => {
    const { runner } = makeRunner(() =>
      ok(JSON.stringify({ state: "OPEN", title: "Add widget", labels: [], author: "owner" })),
    )
    await expect(createForge("github", runner).viewIssue(TEST_TASK_REF, callOptions)).rejects.toThrow(
      /missing or invalid body/,
    )
  })

  test("rejects unknown forge names", () => {
    expect(() => createForge("unknown", makeRunner(() => ok("")).runner)).toThrow(
      /unknown forge/,
    )
  })
})
