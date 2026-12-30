import { splitArguments } from "./command-line";
import {
  END_OF_OPTIONS_TOKEN,
  FLAG_JSON,
  FORGE_EDIT_SUBCOMMAND,
  FORGE_ISSUE,
  FORGE_VIEW,
  ISSUE_GUARD_FAILED_PREFIX,
} from "../constants";
import { normalizeIssueAuthor } from "../task/forge";
import type { runCommand } from "./git";
import { commandAndSubcommand } from "./policy";
import { LayerError, type Identity, type RepoInfo } from "./types";

/** Options accepted by `gh issue edit` / `gt issue edit` that consume the following argument. */
const ISSUE_EDIT_VALUE_OPTIONS = new Set([
  "--repo",
  "-R",
  "--host",
  "--hostname",
  "--user",
  "--remote",
  "--cwd",
  "--json",
  "--jq",
  "-q",
  "--template",
  "--csv",
  "--title",
  "-t",
  "--body",
  "-b",
  "--body-file",
  "-F",
  "--milestone",
  "-m",
  "--deadline",
  "--ref",
  "--add-label",
  "--remove-label",
  "--set-labels",
  "--add-assignee",
  "--remove-assignee",
  "--set-assignees",
  "--add-blocked-by",
  "--remove-blocked-by",
  "--add-blocking",
  "--remove-blocking",
  "--add-project",
  "--remove-project",
  "--add-sub-issue",
  "--remove-sub-issue",
  "--parent",
  "--type",
]);

/** Long options that rewrite an issue's title or body. */
const ISSUE_SPEC_LONG_OPTIONS = new Set(["--title", "--body", "--body-file", "--editor"]);
/** Short option letters that rewrite an issue's title or body. */
const ISSUE_SPEC_SHORT_OPTIONS = new Set(["t", "b", "F", "e"]);
/** Short options that consume the remainder of the token or the following argument. */
const ISSUE_EDIT_SHORT_VALUE_OPTIONS = new Set(["t", "b", "F", "m", "R", "q"]);
/** Options accepted by `gh issue edit` / `gt issue edit` that rewrite metadata only (never title/body). */
const ISSUE_METADATA_ONLY_LONG_OPTIONS = new Set([
  "--add-assignee",
  "--remove-assignee",
  "--set-assignees",
  "--add-label",
  "--remove-label",
  "--set-labels",
  "--add-milestone",
  "--remove-milestone",
  "--milestone",
  "--deadline",
  "--ref",
  "--add-blocked-by",
  "--remove-blocked-by",
  "--add-blocking",
  "--remove-blocking",
  "--add-project",
  "--remove-project",
  "--add-sub-issue",
  "--remove-sub-issue",
  "--parent",
  "--type",
  "--remove-type",
]);
/** Non-editing context/output options ignored when checking whether an edit is metadata-only. */
const ISSUE_CONTEXT_LONG_OPTIONS = new Set([
  "--repo",
  "--remote",
  "--cwd",
  "--host",
  "--hostname",
  "--user",
  "--json",
  "--jq",
  "--template",
  "--csv",
  "--dry-run",
]);
/** Short option letters that rewrite metadata only. */
const ISSUE_METADATA_ONLY_SHORT_OPTIONS = new Set(["m"]);
/** Short option letters that are non-editing context/output flags. */
const ISSUE_CONTEXT_SHORT_OPTIONS = new Set(["R", "q"]);
/** Inputs for one issue-edit guard run. */
export interface IssueEditGuardRequest {
  tool: string;
  realTool: string;
  args: string[];
  identity: Identity;
  repo: RepoInfo;
  cwd?: string;
  env: NodeJS.ProcessEnv;
}

/** Reports whether forge arguments edit an issue. */
export function isIssueEditCommand(args: string[]): boolean {
  const { command, subcommand } = commandAndSubcommand(args);
  return command === FORGE_ISSUE && subcommand === FORGE_EDIT_SUBCOMMAND;
}

/** Maps each alias of a forwarded context option to its canonical flag name. */
const FORWARDED_CONTEXT_OPTION_CANONICAL = new Map<string, string>([
  ["--repo", "--repo"],
  ["-R", "--repo"],
  ["--remote", "--remote"],
  ["--cwd", "--cwd"],
  ["--host", "--host"],
  ["--hostname", "--hostname"],
  ["--user", "--user"],
]);

/** Parsed `issue edit` flags used for both metadata fast-path detection and context forwarding. */
interface ParsedIssueEditFlags {
  requiresAuthorCheck: boolean;
  contextOptions: Map<string, string>;
}

function parseIssueEditFlags(args: string[]): ParsedIssueEditFlags {
  const contextOptions = new Map<string, string>();
  let requiresAuthorCheck = false;
  let sawMetadataFlag = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === END_OF_OPTIONS_TOKEN) break;
    if (!arg.startsWith("-") || arg === "-") continue;
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = equals >= 0 ? arg.slice(0, equals) : arg;
      const canonical = FORWARDED_CONTEXT_OPTION_CANONICAL.get(name);
      if (ISSUE_SPEC_LONG_OPTIONS.has(name)) {
        requiresAuthorCheck = true;
      } else if (ISSUE_METADATA_ONLY_LONG_OPTIONS.has(name)) {
        sawMetadataFlag = true;
      } else if (!ISSUE_CONTEXT_LONG_OPTIONS.has(name)) {
        requiresAuthorCheck = true;
      }
      if (equals >= 0) {
        if (canonical) contextOptions.set(canonical, arg.slice(equals + 1));
      } else if (ISSUE_EDIT_VALUE_OPTIONS.has(name)) {
        const next = args[++index];
        if (canonical && next !== undefined) contextOptions.set(canonical, next);
      }
      continue;
    }
    for (let position = 1; position < arg.length; position++) {
      const letter = arg[position];
      const canonical = FORWARDED_CONTEXT_OPTION_CANONICAL.get(`-${letter}`);
      if (ISSUE_SPEC_SHORT_OPTIONS.has(letter)) {
        requiresAuthorCheck = true;
      } else if (ISSUE_METADATA_ONLY_SHORT_OPTIONS.has(letter)) {
        sawMetadataFlag = true;
      } else if (!ISSUE_CONTEXT_SHORT_OPTIONS.has(letter)) {
        requiresAuthorCheck = true;
      }
      if (ISSUE_EDIT_SHORT_VALUE_OPTIONS.has(letter)) {
        const attached = arg.slice(position + 1);
        const value = attached.length > 0 ? attached : args[++index];
        if (canonical && value !== undefined) contextOptions.set(canonical, value);
        break;
      }
    }
  }
  return { requiresAuthorCheck: requiresAuthorCheck || !sawMetadataFlag, contextOptions };
}

/**
 * Reports whether an `issue edit` invocation requires author verification.
 * Returns false only for explicit metadata-only edits with no spec or unknown flags;
 * interactive/unspecified edits and any title/body/editor flag return true.
 */
export function hasIssueSpecEditFlags(args: string[]): boolean {
  return parseIssueEditFlags(args).requiresAuthorCheck;
}

/** Returns the issue numbers, refs, or URLs targeted by an `issue edit` invocation. */
export function getIssueEditTargets(args: string[]): string[] {
  const { positionals } = splitArguments(args, ISSUE_EDIT_VALUE_OPTIONS);
  return positionals.slice(2);
}

/** Reports whether an issue author login matches the active agent identity. */
export function matchesIdentityAccount(author: string, identity: Identity): boolean {
  const normalizedAuthor = author.trim().toLowerCase();
  const account = identity.account.trim().toLowerCase();
  if (!normalizedAuthor || !account) return false;
  if (identity.provider !== "github-app") return normalizedAuthor === account;
  const baseAccount = account.replace(/^app\//, "").replace(/\[bot\]$/, "");
  if (!baseAccount) return false;
  return (
    normalizedAuthor === `app/${baseAccount}` ||
    normalizedAuthor === `${baseAccount}[bot]`
  );
}

function getForwardedContextArgs(contextOptions: Map<string, string>): string[] {
  const forwarded: string[] = [];
  for (const [name, value] of contextOptions) {
    forwarded.push(name, value);
  }
  return forwarded;
}

/** Refuses title or body edits on issues not authored by the active agent identity. */
export async function runIssueEditGuard(
  request: IssueEditGuardRequest,
  run: typeof runCommand,
): Promise<void> {
  if (!isIssueEditCommand(request.args)) return;
  const { requiresAuthorCheck, contextOptions } = parseIssueEditFlags(request.args);
  if (!requiresAuthorCheck) return;

  const targets = getIssueEditTargets(request.args);
  if (targets.length === 0) {
    throw new LayerError(
      `${ISSUE_GUARD_FAILED_PREFIX}: ${request.tool} issue edit needs an issue reference to verify its author`,
    );
  }

  const contextArgs = getForwardedContextArgs(contextOptions);
  const lookupCwd = request.cwd ?? request.repo.root;
  for (const target of targets) {
    const outcome = await run(
      request.realTool,
      lookupCwd,
      [FORGE_ISSUE, FORGE_VIEW, ...contextArgs, FLAG_JSON, "author", END_OF_OPTIONS_TOKEN, target],
      request.env,
    );
    if (!outcome.ok) {
      throw new LayerError(
        `${ISSUE_GUARD_FAILED_PREFIX}: could not verify author of ${target}: ${outcome.output}`,
      );
    }
    let parsed: { author?: unknown };
    try {
      parsed = JSON.parse(outcome.output) as { author?: unknown };
    } catch {
      throw new LayerError(
        `${ISSUE_GUARD_FAILED_PREFIX}: invalid author JSON for ${target}: ${outcome.output.slice(0, 200)}`,
      );
    }
    const author = normalizeIssueAuthor(parsed.author);
    if (!matchesIdentityAccount(author, request.identity)) {
      const repoLabel = contextOptions.get("--repo");
      const label = repoLabel && /^\d+$/.test(target) ? `${repoLabel}#${target}` : target;
      throw new LayerError(
        `${ISSUE_GUARD_FAILED_PREFIX}: ${label} is authored by ${author || "unknown"}, not ${request.identity.account}; do not rewrite non-agent issue titles or bodies — post a comment instead`,
      );
    }
  }
}
