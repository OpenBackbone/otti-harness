import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { configPath, getWorkspaceLayoutPathSetting, getWorkspaceRoot, loadConfig } from "./config";
import {
  GIT_COMMON_DIR_ARGUMENTS,
  GIT_CORE_WORKTREE_ARGUMENTS,
  ROOT_CHECKOUT_LABEL,
  UNREGISTERED_CHECKOUT_DETAIL,
} from "../constants";
import { gitOutput, repoInfo } from "./git";
import { parseRemote } from "./remote";
import { LayerError, type Config, type ParsedRemote, type RepoInfo } from "./types";

/** A shared checkout and the `host/owner/repo` the registry expects there (empty when unpinned). */
export interface WorkspaceCheckout {
  path: string;
  expected: string;
}

/** The workspace a command acts on, with the registry resolved against it. */
export interface Workspace {
  root: string;
  config: Config;
}

/** Why a checkout's remote could not be read. */
export type CheckoutProblem = "missing" | "not-git" | "no-remote" | "unknown-remote";

/** A checkout's repo state and parsed push remote, or the reason they are unavailable. */
export type CheckoutInspection =
  | { problem: null; repo: RepoInfo; url: string; remote: ParsedRemote }
  | { problem: CheckoutProblem; url?: string };

/** Loads the registry for the given workspace root, or the shell's or registry's when none is given. */
export async function loadWorkspace(workspace?: string): Promise<Workspace> {
  const root = getWorkspaceRoot(workspace);
  return { root, config: await loadConfig(configPath(), root) };
}

export async function workspaceCheckouts(root: string, config: Config): Promise<WorkspaceCheckout[]> {
  const checkouts = new Map<string, string>();
  const layoutPath = resolve(root, getWorkspaceLayoutPathSetting());

  if (existsSync(layoutPath)) {
    const layout = Bun.YAML.parse(await Bun.file(layoutPath).text()) as { repos?: { path?: string }[] };
    for (const repo of layout.repos ?? []) {
      if (repo.path) checkouts.set(resolve(root, repo.path), "");
    }
  }

  for (const [path, expected] of Object.entries(config.checkouts ?? {})) {
    checkouts.set(resolve(root, path), expected);
  }

  return [...checkouts].map(([path, expected]) => ({ path, expected }));
}

/** Returns a checkout's path relative to the workspace root, `.` for the root itself. */
export function getCheckoutLabel(root: string, path: string): string {
  return path === root ? ROOT_CHECKOUT_LABEL : path.slice(root.length + 1);
}

/** Returns a path with symlinks resolved when it exists. */
function getCanonicalPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : resolve(path);
}

/** Returns the canonical git common dir for a repo, reading from its own gitDir. */
function getCommonDir(repo: RepoInfo): string {
  return getCanonicalPath(gitOutput(repo.gitDir, GIT_COMMON_DIR_ARGUMENTS) ?? repo.gitDir);
}

/** Reports whether `path` is a checkout whose canonical git common dir matches `commonDir`. */
function sharesCommonDir(path: string, commonDir: string): boolean {
  if (!existsSync(path)) return false;
  const candidateCommonDir = gitOutput(path, GIT_COMMON_DIR_ARGUMENTS);
  return Boolean(candidateCommonDir && getCanonicalPath(candidateCommonDir) === commonDir);
}

/** Returns the main checkout root a repo belongs to, following linked worktrees and separate git dirs. */
function getMainCheckoutRoot(repo: RepoInfo, commonDir: string): string {
  const worktree = gitOutput(repo.gitDir, GIT_CORE_WORKTREE_ARGUMENTS);
  if (worktree) return getCanonicalPath(resolve(commonDir, worktree));
  return getCanonicalPath(dirname(commonDir));
}

/** Reports whether a checkout path sits inside the workspace root. */
function isInsideWorkspace(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}${sep}`);
}

/** Throws when a checkout inside the workspace is not a registered workspace repo. */
export async function refuseUnregisteredCheckout(root: string, config: Config, repo: RepoInfo): Promise<void> {
  const workspaceRootPath = getCanonicalPath(root);
  const commonDir = getCommonDir(repo);
  const candidates = [...new Set([getCanonicalPath(repo.root), getMainCheckoutRoot(repo, commonDir)])];
  if (![...candidates, commonDir].some((candidate) => isInsideWorkspace(workspaceRootPath, candidate))) return;
  const checkouts = await workspaceCheckouts(root, config);
  const registered = new Set(checkouts.map((checkout) => getCanonicalPath(checkout.path)));
  if (candidates.some((candidate) => registered.has(candidate) && sharesCommonDir(candidate, commonDir))) return;
  const labelTarget = candidates.find((candidate) => isInsideWorkspace(workspaceRootPath, candidate)) ?? dirname(commonDir);
  throw new LayerError(
    `checkout ${getCheckoutLabel(workspaceRootPath, labelTarget)} ${UNREGISTERED_CHECKOUT_DETAIL}`,
  );
}

/** Reads a checkout's repo state and push remote (falling back to origin) against the registry hosts. */
export function inspectCheckout(path: string, config: Config): CheckoutInspection {
  if (!existsSync(path)) return { problem: "missing" };
  const repo = repoInfo(path);
  if (!repo) return { problem: "not-git" };
  const url = repo.url ?? repo.origin;
  if (!url) return { problem: "no-remote" };
  const remote = parseRemote(url, config.hosts);
  if (!remote) return { problem: "unknown-remote", url };
  return { problem: null, repo, url, remote };
}
