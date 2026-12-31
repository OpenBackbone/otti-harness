import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GENERATED_PATHS } from "../src/constants";
import { runCommand } from "../src/identity/git";
import {
  checkStrictLabels,
  fetchComments,
  fetchPullFiles,
  type ForgeApiContext,
} from "../src/identity/merge-api";
import { checkSkipMarkers, checkSourceDiffCoverage } from "../src/identity/diff-policy";

const CONTEXT: ForgeApiContext = { repoRoot: "/workspace/demo", env: {} };
const TARGET = "example/demo#2";
const mkComment = (id: number, body = "ok") => ({ id, body });
const mkFile = (filename: string, status = "added", additions = 0) => ({ filename, status, additions, deletions: 0 });
const mkDiff = (path: string, line = "+ok") =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n${line}\n`;

function createApiRunner(pages: Record<string, unknown>): typeof runCommand {
  return async (_program, _cwd, args) => {
    const path = args[1];
    if (path in pages) return { ok: true, output: JSON.stringify(pages[path]) };
    return { ok: false, output: `unexpected path: ${path}` };
  };
}

describe("merge API pagination and validation", () => {
  test("paginates comments and files across multiple pages", async () => {
    const comments = await fetchComments(
      CONTEXT,
      createApiRunner({
        "comments?limit=50&page=1": Array.from({ length: 50 }, (_, i) => mkComment(i + 1)),
        "comments?limit=50&page=2": [mkComment(51)],
      }),
      "comments",
      TARGET,
      51,
    );
    expect(comments.length).toBe(51);

    const files = await fetchPullFiles(
      CONTEXT,
      createApiRunner({
        "files?limit=50&page=1": Array.from({ length: 50 }, (_, i) => mkFile(`src/f${i}.py`)),
        "files?limit=50&page=2": [mkFile("src/f50.py")],
      }),
      "files",
      TARGET,
      51,
    );
    expect(files.length).toBe(51);
  });

  test("rejects duplicate, repeating, oversized, extra, and malformed pages", async () => {
    const fiftyComments = Array.from({ length: 50 }, (_, i) => mkComment(i + 1));
    await expect(
      fetchComments(
        CONTEXT,
        createApiRunner({
          "comments?limit=50&page=1": fiftyComments,
          "comments?limit=50&page=2": [mkComment(50)],
        }),
        "comments",
        TARGET,
        51,
      ),
    ).rejects.toThrow("duplicate entry");

    const fiftyFiles = Array.from({ length: 50 }, (_, i) => mkFile(`src/f${i}.py`));
    await expect(
      fetchPullFiles(
        CONTEXT,
        createApiRunner({
          "files?limit=50&page=1": fiftyFiles,
          "files?limit=50&page=2": fiftyFiles,
        }),
        "files",
        TARGET,
        51,
      ),
    ).rejects.toThrow("duplicate entry");

    await expect(
      fetchPullFiles(
        CONTEXT,
        createApiRunner({
          "files?limit=50&page=1": Array.from({ length: 50 }, (_, i) => mkFile(`src/a${i}.py`)),
          "files?limit=50&page=2": Array.from({ length: 50 }, (_, i) => mkFile(`src/b${i}.py`)),
        }),
        "files",
        TARGET,
        51,
      ),
    ).rejects.toThrow("extra entries");

    await expect(
      fetchPullFiles(
        CONTEXT,
        createApiRunner({
          "files?limit=50&page=1": Array.from({ length: 51 }, (_, i) => mkFile(`src/f${i}.py`)),
        }),
        "files",
        TARGET,
        51,
      ),
    ).rejects.toThrow("oversized page");

    await expect(
      fetchComments(
        CONTEXT,
        createApiRunner({ "comments?limit=50&page=1": [{ id: 1.5, body: "bad" }] }),
        "comments",
        TARGET,
        1,
      ),
    ).rejects.toThrow("invalid comment entry");
    for (const badId of [0, -1]) {
      await expect(
        fetchComments(
          CONTEXT,
          createApiRunner({ "comments?limit=50&page=1": [mkComment(badId)] }),
          "comments",
          TARGET,
          1,
        ),
      ).rejects.toThrow("invalid comment entry");
    }

    await expect(
      fetchPullFiles(
        CONTEXT,
        createApiRunner({ "files?limit=50&page=1": [mkFile("src/a.py"), mkFile("./src/a.py")] }),
        "files",
        TARGET,
        2,
      ),
    ).rejects.toThrow("duplicate entry");

    expect(() => checkStrictLabels("bad", ["needs-human"], "PR", TARGET)).toThrow("labels must be a list");
    expect(() => checkStrictLabels([{ name: 1 }], ["needs-human"], "PR", TARGET)).toThrow("invalid label entry");
    expect(() => checkStrictLabels([{ name: "needs-human" }], ["needs-human"], "PR", TARGET)).toThrow("needs-human");
  });
});

describe("source diff coverage and raw output decoding", () => {
  test("rejects empty, non-diff, wrong-file, and truncated diffs while allowing renames and binaries", () => {
    const added = [mkFile("src/app.py", "added", 1)];
    for (const badDiff of ["", "not a diff", mkDiff("src/other.py")]) {
      expect(checkSourceDiffCoverage(badDiff, added, DEFAULT_GENERATED_PATHS)).toContain("incomplete PR diff");
    }
    expect(checkSourceDiffCoverage(mkDiff("src/app.py"), [mkFile("src/app.py", "added", 2)], DEFAULT_GENERATED_PATHS)).toContain(
      "expected 2 added lines, got 1",
    );
    expect(checkSourceDiffCoverage(mkDiff("src/app.py"), added, DEFAULT_GENERATED_PATHS)).toBeUndefined();

    const renameAndBinary = [
      mkFile("src/new.py", "renamed", 0),
      mkFile("src/blob.py", "changed", 1),
    ];
    const diff =
      "diff --git a/src/old.py b/src/new.py\nrename from src/old.py\nrename to src/new.py\n" +
      "diff --git a/src/blob.py b/src/blob.py\nBinary files a/src/blob.py and b/src/blob.py differ\n";
    expect(checkSourceDiffCoverage(diff, renameAndBinary, DEFAULT_GENERATED_PATHS)).toBeUndefined();

    // Standalone and mismatched binary markers must not exempt missing source diffs.
    expect(
      checkSourceDiffCoverage(
        "Binary files a/src/app.py and b/src/app.py differ\n",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toContain("incomplete PR diff");
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/other.py b/src/other.py\nBinary files a/src/app.py and b/src/app.py differ\n",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toContain("incomplete PR diff");
    // Standard git diff --binary (no +++) including quoted paths passes.
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/bin.py b/src/bin.py\nindex 0000000..1111111 100644\nGIT binary patch\nliteral 4\n",
        [mkFile("src/bin.py", "added", 1)],
        DEFAULT_GENERATED_PATHS,
      ),
    ).toBeUndefined();
    expect(
      checkSourceDiffCoverage(
        'diff --git "a/src/my bin.py" "b/src/my bin.py"\nBinary files "a/src/my bin.py" and "b/src/my bin.py" differ\n',
        [mkFile("src/my bin.py", "added", 1)],
        DEFAULT_GENERATED_PATHS,
      ),
    ).toBeUndefined();
    // Binary marker followed by fewer added lines than reported fails closed.
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/app.py b/src/app.py\nBinary files a/src/app.py and b/src/app.py differ\n+++ b/src/app.py\n@@ -0,0 +1,2 @@\n+x = 1\n",
        [mkFile("src/app.py", "added", 2)],
        DEFAULT_GENERATED_PATHS,
      ),
    ).toContain("expected 2 added lines, got 1");
    // Contradictory +++ or rename headers must not redirect a binary exemption.
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/other.py b/src/other.py\n+++ b/src/app.py\nBinary files a/src/app.py and b/src/app.py differ\n",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toContain("incomplete PR diff");
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/old.py b/src/other.py\nrename to src/app.py\nBinary files a/src/old.py and b/src/app.py differ\n",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toContain("incomplete PR diff");
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/old.py b/src/app.py\nrename from src/old.py\nrename to src/app.py\nBinary files a/src/old.py and b/src/app.py differ\n",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toBeUndefined();
    // Trimmed final added line still gets checked for skip markers (local git diff path).
    expect(
      checkSkipMarkers(
        `diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+x = 1 #${" noqa"}`,
        DEFAULT_GENERATED_PATHS,
      ).length,
    ).toBe(1);
    // Mid-line EOF truncation fails; legitimate blank addition and no-newline annotation pass.
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toContain("truncated hunk");
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+\n",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toBeUndefined();
    expect(
      checkSourceDiffCoverage(
        "diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -0,0 +1 @@\n+ok\n\\ No newline at end of file",
        added,
        DEFAULT_GENERATED_PATHS,
      ),
    ).toBeUndefined();
  });

  test("preserves untrimmed output, decodes invalid UTF-8 bytes, and catches CRLF skip markers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "otti-diff-"));
    try {
      const script = join(dir, "emit-diff.sh");
      writeFileSync(
        script,
        `#!/bin/sh\nprintf 'diff --git a/src/app.py b/src/app.py\\r\\n--- a/src/app.py\\r\\n+++ b/src/app.py\\r\\n@@ -0,0 +1 @@\\r\\n+\\377\\376 x = 1 #${" noqa"}   \\r\\n'\n`,
        { mode: 0o755 },
      );
      const outcome = await runCommand(script, dir, [], undefined, { trim: false });
      expect(outcome.ok).toBe(true);
      expect(outcome.output.endsWith("   \r\n")).toBe(true);
      expect(outcome.output).toContain("\uFFFD");
      expect(checkSourceDiffCoverage(outcome.output, [mkFile("src/app.py", "added", 1)], DEFAULT_GENERATED_PATHS)).toBeUndefined();
      expect(checkSkipMarkers(outcome.output, DEFAULT_GENERATED_PATHS).length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
