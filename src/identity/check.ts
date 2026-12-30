import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

import { expandHome, getWorkspaceLayoutPathSetting } from "./config";
import {
  API_PATH_SEPARATOR,
  DEFAULT_SSH_PORT,
  GITEA_CLI_CONFIG_DIR_ENV,
  GITEA_CLI_DIRECTORY,
  GITEA_CLI_HOSTS_FILENAME,
  HIDDEN_FILE_PREFIX,
  HTTP_URL_PREFIXES,
  MISSING_CHECKOUT_DETAIL,
  MISSING_SKILLS_CONFIG_DETAIL,
  NOT_GIT_CHECKOUT_DETAIL,
  OPENCODE_CONFIG_FILENAME,
  PUDU_CONFIG_FILENAME,
  PUDU_SKILL_GLOB_SUFFIX,
  SKILL_DIRECTORY_CANDIDATES,
  SKILL_ENTRY_FILENAME,
} from "../constants";
import { gitOutput, splitGitOutput } from "./git";
import { formatRemoteLabel, isAliasRemote, matchesRepo } from "./remote";
import type { Config } from "./types";
import {
  getCheckoutLabel,
  inspectCheckout,
  loadWorkspace,
  workspaceCheckouts,
  type CheckoutProblem,
  type WorkspaceCheckout,
} from "./workspace";

/** How check reports each reason a checkout's remote could not be read. */
const CHECKOUT_PROBLEM_ISSUES: Record<CheckoutProblem, { level: CheckIssue["level"]; describe: (url?: string) => string }> = {
  missing: { level: "warning", describe: () => MISSING_CHECKOUT_DETAIL },
  "not-git": { level: "warning", describe: () => NOT_GIT_CHECKOUT_DETAIL },
  "no-remote": { level: "error", describe: () => "no push remote" },
  "unknown-remote": { level: "error", describe: (url) => `unknown remote: ${url}` },
};

export interface CheckIssue {
  level: "error" | "warning";
  target: string;
  message: string;
}

export interface CheckOptions {
  ci?: boolean;
}

interface GiteaCliHost {
  user?: string;
  ssh_host?: string;
}

export async function runCheck(workspace?: string, options: CheckOptions = {}): Promise<CheckIssue[]> {
  const { root, config } = await loadWorkspace(workspace);
  const issues: CheckIssue[] = [];

  const layoutSetting = getWorkspaceLayoutPathSetting();
  const layoutPath = resolve(root, layoutSetting);
  const modelHosts = Object.entries(config.hosts).filter(([, host]) => host.model);
  if (modelHosts.length > 0 && !existsSync(layoutPath)) {
    for (const [id, host] of modelHosts) {
      issues.push({ level: "warning", target: id, message: `model ${host.model} not found at ${layoutPath}; the host is unresolved` });
    }
  }

  let checkouts: WorkspaceCheckout[];
  try {
    checkouts = await workspaceCheckouts(root, config);
  } catch (error) {
    issues.push({ level: "error", target: layoutSetting, message: `cannot read: ${(error as Error).message}` });
    checkouts = Object.entries(config.checkouts ?? {}).map(([path, expected]) => ({ path: join(root, path), expected }));
  }

  for (const checkout of checkouts) {
    checkCheckout(root, config, checkout, issues);
  }

  checkWorkspaceSkills(root, checkouts, issues);

  if (!options.ci) {
    checkGtSettings(config, issues);
  }
  checkGithubApps(config, issues);
  return issues;
}

export function formatCheck(issues: CheckIssue[]): void {
  for (const issue of issues) {
    const mark = issue.level === "error" ? "x" : "!";
    console.log(`${mark} ${issue.target}: ${issue.message}`);
  }
  const errors = issues.filter((issue) => issue.level === "error").length;
  const warnings = issues.length - errors;
  console.log(`\n${errors} error(s), ${warnings} warning(s)`);
}

export function hasErrors(issues: CheckIssue[]): boolean {
  return issues.some((issue) => issue.level === "error");
}

/** Reports a checkout whose remote, agent identity or local git config breaks the identity layer. */
function checkCheckout(root: string, config: Config, { path, expected }: WorkspaceCheckout, issues: CheckIssue[]): void {
  const target = getCheckoutLabel(root, path);
  const inspection = inspectCheckout(path, config);
  if (inspection.problem) {
    const { level, describe } = CHECKOUT_PROBLEM_ISSUES[inspection.problem];
    issues.push({ level, target, message: describe(inspection.url) });
    return;
  }

  const { url, remote } = inspection;
  const expectedName = formatRemoteLabel(remote);
  if (expected && expectedName !== expected) {
    issues.push({ level: "error", target, message: `remote is ${expectedName}; expected ${expected}` });
  }

  const agent = config.identities.find(
    (identity) => identity.agent && identity.host === remote.host && matchesRepo(identity, remote),
  );
  if (!agent) {
    issues.push({ level: "error", target, message: `no agent identity for ${expectedName}` });
  }

  const alias = config.hosts[remote.host]?.ssh_alias;
  if (alias && isAliasRemote(url, alias)) {
    issues.push({
      level: "error",
      target,
      message: `remote uses the agent alias ${alias}; the owner terminal uses the bot key. Normalize to ${remote.canonical}`,
    });
  }

  const local = splitGitOutput(gitOutput(path, ["config", "--local", "--get-regexp", "^(user\\.|credential\\.)"]));
  for (const line of local) {
    if (line.startsWith("user.") || line.startsWith("credential.")) {
      issues.push({ level: "error", target, message: `repo-local ${line} overrides the identity layer` });
    }
  }
}

function checkGtSettings(config: Config, issues: CheckIssue[]): void {
  const host = config.hosts.gitea;
  if (!host?.web) return;
  const owners = config.identities.filter((identity) => !identity.agent && identity.host === "gitea");

  const path = join(
    process.env[GITEA_CLI_CONFIG_DIR_ENV] ?? join(homedir(), GITEA_CLI_DIRECTORY),
    GITEA_CLI_HOSTS_FILENAME,
  );
  if (!existsSync(path)) {
    issues.push({
      level: "warning",
      target: "gt",
      message: `config not found at ${path}; cannot check the gt default account and ssh_host mapping`,
    });
    return;
  }

  let hosts: Record<string, GiteaCliHost>;
  try {
    const document = Bun.YAML.parse(readFileSync(path, "utf8")) as { hosts?: Record<string, GiteaCliHost> };
    hosts = document.hosts ?? {};
  } catch (error) {
    issues.push({ level: "warning", target: "gt", message: `cannot read hosts.yml: ${(error as Error).message}` });
    return;
  }

  const entry = hosts[host.web] ?? hosts[host.web.replace(/\/$/, "")];
  if (owners.length > 0 && entry?.user && entry.user !== owners[0].account) {
    issues.push({
      level: "error",
      target: "gt",
      message: `default account is ${entry.user}; the owner terminal should be ${owners[0].account}. Run gt auth switch ${owners[0].account}`,
    });
  }

  if (!host.ssh_alias) return;
  const expected = `${host.ssh_alias}:${DEFAULT_SSH_PORT}`;
  if (entry?.ssh_host === expected) return;
  issues.push({
    level: "error",
    target: "gt",
    message: `ssh_host is ${entry?.ssh_host ?? "unset"}; gt in checkouts needs ${expected}. Run gt config set ssh_host ${expected} --host ${host.web}`,
  });
}

function checkGithubApps(config: Config, issues: CheckIssue[]): void {
  for (const identity of config.identities.filter((candidate) => candidate.provider === "github-app")) {
    const repos = identity.repos?.join(", ") ?? identity.id;
    if (!identity.app || identity.app.id <= 0 || identity.app.installation <= 0) {
      issues.push({ level: "warning", target: identity.id, message: `GitHub App not configured; writes in ${repos} fail closed` });
    }
    if (identity.email?.includes("<")) {
      issues.push({ level: "warning", target: identity.id, message: "bot email still has a placeholder" });
    }
    if (identity.app) {
      const key = expandHome(identity.app.key);
      if (!existsSync(key)) {
        issues.push({ level: "warning", target: identity.id, message: `private key missing: ${key}` });
      }
    }
  }
}

/** Reports checkout skill directories that are missing from `opencode.json` or `pudu.toml`. */
function checkWorkspaceSkills(root: string, checkouts: WorkspaceCheckout[], issues: CheckIssue[]): void {
  const discovered = collectWorkspaceSkillDirectories(root, checkouts);
  if (discovered.length === 0) return;

  const opencodeSkills = readOpencodeSkillDirectories(root, issues);
  const puduGlobs = readPuduSkillGlobs(root, issues);

  for (const { target, skillDirectory } of discovered) {
    const relativeDirectory = formatPosixRelativePath(root, skillDirectory);
    if (opencodeSkills && !opencodeSkills.has(resolve(skillDirectory))) {
      issues.push({
        level: "error",
        target,
        message: `skill directory ${relativeDirectory} is not listed in ${OPENCODE_CONFIG_FILENAME}`,
      });
    }
    const expectedGlob = `${relativeDirectory}${PUDU_SKILL_GLOB_SUFFIX}`;
    if (puduGlobs && !puduGlobs.has(expectedGlob)) {
      issues.push({
        level: "error",
        target,
        message: `skill glob ${expectedGlob} is not listed in ${PUDU_CONFIG_FILENAME}`,
      });
    }
  }
}

/** Collects every existing checkout skill directory in the workspace with its target label. */
function collectWorkspaceSkillDirectories(
  root: string,
  checkouts: WorkspaceCheckout[],
): Array<{ target: string; skillDirectory: string }> {
  const discovered: Array<{ target: string; skillDirectory: string }> = [];
  for (const checkout of checkouts) {
    if (!existsSync(checkout.path)) continue;
    const target = getCheckoutLabel(root, checkout.path);
    for (const skillDirectory of getCheckoutSkillDirectories(checkout.path)) {
      discovered.push({ target, skillDirectory });
    }
  }
  return discovered;
}

/** Reads resolved local skill directories from `opencode.json`, reporting missing or invalid files. */
function readOpencodeSkillDirectories(root: string, issues: CheckIssue[]): Set<string> | null {
  const path = join(root, OPENCODE_CONFIG_FILENAME);
  if (!existsSync(path)) {
    issues.push({ level: "error", target: OPENCODE_CONFIG_FILENAME, message: MISSING_SKILLS_CONFIG_DETAIL });
    return null;
  }

  let parsed: { skills?: unknown };
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as { skills?: unknown };
  } catch (error) {
    issues.push({ level: "error", target: OPENCODE_CONFIG_FILENAME, message: `cannot parse: ${(error as Error).message}` });
    return null;
  }

  const directories = new Set<string>();
  const entries = Array.isArray(parsed.skills) ? parsed.skills : [];
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    const resolved = resolveSkillDirectory(root, entry);
    if (resolved) directories.add(resolved);
  }
  return directories;
}

/** Reads normalized skill globs from `pudu.toml`, reporting missing or invalid files. */
function readPuduSkillGlobs(root: string, issues: CheckIssue[]): Set<string> | null {
  const path = join(root, PUDU_CONFIG_FILENAME);
  if (!existsSync(path)) {
    issues.push({ level: "error", target: PUDU_CONFIG_FILENAME, message: MISSING_SKILLS_CONFIG_DETAIL });
    return null;
  }

  let parsed: { skills_glob?: unknown };
  try {
    parsed = Bun.TOML.parse(readFileSync(path, "utf8")) as { skills_glob?: unknown };
  } catch (error) {
    issues.push({ level: "error", target: PUDU_CONFIG_FILENAME, message: `cannot parse: ${(error as Error).message}` });
    return null;
  }

  const globs = new Set<string>();
  const entries = Array.isArray(parsed.skills_glob) ? parsed.skills_glob : [];
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    globs.add(entry.split(sep).join(API_PATH_SEPARATOR));
  }
  return globs;
}

/** Resolves a local `opencode.json` skills entry to an absolute path, returning null for HTTP catalogs. */
function resolveSkillDirectory(root: string, entry: string): string | null {
  if (HTTP_URL_PREFIXES.some((prefix) => entry.startsWith(prefix))) return null;
  return resolve(expandHome(entry, root));
}

/** Returns every standard skill directory inside a checkout that contains at least one skill file. */
function getCheckoutSkillDirectories(checkoutPath: string): string[] {
  const directories: string[] = [];
  for (const candidate of SKILL_DIRECTORY_CANDIDATES) {
    const skillDirectory = join(checkoutPath, candidate);
    if (isDirectory(skillDirectory) && hasSkillFiles(skillDirectory)) {
      directories.push(skillDirectory);
    }
  }
  return directories;
}

/** Reports whether `path` exists and is a directory without throwing on missing or non-directory files. */
function isDirectory(path: string): boolean {
  if (!existsSync(path)) return false;
  return statSync(path).isDirectory();
}

/** Reports whether a directory holds at least one nested `<id>/SKILL.md` entry. */
function hasSkillFiles(directory: string): boolean {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(HIDDEN_FILE_PREFIX)) continue;
    if (entry.isDirectory() && existsSync(join(directory, entry.name, SKILL_ENTRY_FILENAME))) return true;
  }
  return false;
}

/** Formats a path relative to the workspace root with POSIX separators. */
function formatPosixRelativePath(root: string, targetPath: string): string {
  return relative(root, targetPath).split(sep).join(API_PATH_SEPARATOR);
}
