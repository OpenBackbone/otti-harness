import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

import {
  AUTO_MERGE_SCRIPT_PATH,
  AUTO_MERGE_SCRIPT_PATH_ENV,
  CONFIG_PATH_ENV,
  HOME_DIRECTORY_PREFIX,
  HOME_DIRECTORY_SYMBOL,
  HOME_ENV,
  INGRESS_ROUTES_PATH,
  INGRESS_ROUTES_PATH_ENV,
  MERGE_POLICY_ENV,
  OPENCODE_DIRECTORY_NAME,
  PR_POLICY_CHECKER_PATH,
  PR_POLICY_CHECKER_PATH_ENV,
  REGISTRY_FILE_NAME,
  WORKSPACE_ENV,
  WORKSPACE_LAYOUT_PATH,
  WORKSPACE_LAYOUT_PATH_ENV,
  WRAPPER_DIRECTORY_NAME,
} from "../constants";
import { isNonEmptyStringArray, isPlainRecord, isSafeRecordKey } from "../options";
import { LayerError, type Config, type HostConfig, type Identity, USES } from "./types";

/** Task merge policy serialized from plugin options for the merge guard. */
export interface MergePolicy {
  baseBranch: string;
  requirePlan: boolean;
  requireReview: boolean;
  requireCi: boolean;
  requiredChecks: string[];
  requireBranchProtection: boolean;
  priorArtHeading: string;
  protectedPaths: string[];
  repositoryProtectedPaths: Record<string, string[]>;
  generatedPaths: string[];
  maxChangedLines: number;
  protectTests: boolean;
  needsHumanLabels: string[];
}

/** Pattern for a checkout remote label (`host/owner/name`). */
const CHECKOUT_REMOTE_PATTERN = /^[^/]+\/[^/]+\/[^/]+$/;

function defaultRegistryPath(): string {
  return resolve(process.cwd(), OPENCODE_DIRECTORY_NAME, REGISTRY_FILE_NAME);
}

export function configPath(): string {
  return process.env[CONFIG_PATH_ENV] ?? defaultRegistryPath();
}

export function workspaceRoot(path = configPath()): string {
  return resolve(path, "..", "..");
}

/** Returns the wrapper directory that sits next to a registry file. */
export function getWrapperDirectory(path = configPath()): string {
  return join(dirname(path), WRAPPER_DIRECTORY_NAME);
}

/** Returns the workspace root a command acts on: the given one, the shell's, or the registry's. */
export function getWorkspaceRoot(workspace?: string, path = configPath()): string {
  return resolve(workspace || process.env[WORKSPACE_ENV] || workspaceRoot(path));
}

function getPathSetting(envName: string, defaultValue: string): string {
  return process.env[envName] || defaultValue;
}

/** Returns the workspace-relative layout path, honoring the plugin option override. */
export function getWorkspaceLayoutPathSetting(): string {
  return getPathSetting(WORKSPACE_LAYOUT_PATH_ENV, WORKSPACE_LAYOUT_PATH);
}

/** Returns the workspace-relative ingress routes path, honoring the plugin option override. */
export function getIngressRoutesPathSetting(): string {
  return getPathSetting(INGRESS_ROUTES_PATH_ENV, INGRESS_ROUTES_PATH);
}

/** Resolves the workspace layout file against a workspace root. */
export function getWorkspaceLayoutPath(root = getWorkspaceRoot()): string {
  return resolve(root, getWorkspaceLayoutPathSetting());
}

/** Resolves the ingress routes file against a workspace root. */
export function getIngressRoutesPath(root = getWorkspaceRoot()): string {
  return resolve(root, getIngressRoutesPathSetting());
}

/** Resolves the PR policy checker path against a workspace root. */
export function getPrPolicyCheckerPath(root = getWorkspaceRoot()): string {
  return resolve(root, getPathSetting(PR_POLICY_CHECKER_PATH_ENV, PR_POLICY_CHECKER_PATH));
}

/** Resolves the task merge preflight path against a workspace root. */
export function getAutoMergeScriptPath(root = getWorkspaceRoot()): string {
  return resolve(root, getPathSetting(AUTO_MERGE_SCRIPT_PATH_ENV, AUTO_MERGE_SCRIPT_PATH));
}

const REQUIRED_MERGE_POLICY_KEYS = [
  "baseBranch",
  "requirePlan",
  "requireReview",
  "requireCi",
  "requiredChecks",
  "requireBranchProtection",
  "priorArtHeading",
  "protectedPaths",
  "repositoryProtectedPaths",
  "generatedPaths",
  "maxChangedLines",
  "protectTests",
  "needsHumanLabels",
] as const;

/** Validates a parsed merge policy object loaded from the environment. */
export function parseMergePolicy(raw: unknown): MergePolicy {
  if (!isPlainRecord(raw)) {
    throw new LayerError(`${MERGE_POLICY_ENV} must be a JSON object`);
  }
  for (const key of REQUIRED_MERGE_POLICY_KEYS) {
    if (!Object.hasOwn(raw, key)) {
      throw new LayerError(`${MERGE_POLICY_ENV} contains invalid merge policy fields`);
    }
  }
  const repoPaths = raw.repositoryProtectedPaths;
  if (!isPlainRecord(repoPaths)) {
    throw new LayerError(`${MERGE_POLICY_ENV}.repositoryProtectedPaths must be a mapping`);
  }
  const repositoryProtectedPaths: Record<string, string[]> = {};
  for (const [key, entry] of Object.entries(repoPaths)) {
    if (!isSafeRecordKey(key)) {
      throw new LayerError(`${MERGE_POLICY_ENV}.repositoryProtectedPaths contains an invalid key: ${key}`);
    }
    if (!isNonEmptyStringArray(entry)) {
      throw new LayerError(`${MERGE_POLICY_ENV}.repositoryProtectedPaths.${key} must be a non-empty string list`);
    }
    Object.defineProperty(repositoryProtectedPaths, key, {
      value: [...entry],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  if (
    typeof raw.baseBranch !== "string" ||
    raw.baseBranch.length === 0 ||
    typeof raw.priorArtHeading !== "string" ||
    raw.priorArtHeading.length === 0 ||
    typeof raw.requirePlan !== "boolean" ||
    typeof raw.requireReview !== "boolean" ||
    typeof raw.requireCi !== "boolean" ||
    typeof raw.requireBranchProtection !== "boolean" ||
    typeof raw.protectTests !== "boolean" ||
    typeof raw.maxChangedLines !== "number" ||
    !Number.isInteger(raw.maxChangedLines) ||
    raw.maxChangedLines < 0 ||
    !isNonEmptyStringArray(raw.requiredChecks) ||
    !isNonEmptyStringArray(raw.protectedPaths) ||
    !isNonEmptyStringArray(raw.generatedPaths) ||
    !isNonEmptyStringArray(raw.needsHumanLabels)
  ) {
    throw new LayerError(`${MERGE_POLICY_ENV} contains invalid merge policy fields`);
  }
  return {
    baseBranch: raw.baseBranch,
    requirePlan: raw.requirePlan,
    requireReview: raw.requireReview,
    requireCi: raw.requireCi,
    requiredChecks: [...raw.requiredChecks],
    requireBranchProtection: raw.requireBranchProtection,
    priorArtHeading: raw.priorArtHeading,
    protectedPaths: [...raw.protectedPaths],
    repositoryProtectedPaths,
    generatedPaths: [...raw.generatedPaths],
    maxChangedLines: raw.maxChangedLines,
    protectTests: raw.protectTests,
    needsHumanLabels: [...raw.needsHumanLabels],
  };
}

/** Reads and validates the task merge policy from the environment; fails closed when unset. */
export function getMergePolicy(env: NodeJS.ProcessEnv = process.env): MergePolicy {
  const raw = env[MERGE_POLICY_ENV];
  if (!raw) {
    throw new LayerError(`merge guard policy missing; set ${MERGE_POLICY_ENV}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new LayerError(`cannot parse ${MERGE_POLICY_ENV}: ${(error as Error).message}`);
  }
  return parseMergePolicy(parsed);
}

/** Expands `~` and resolves relative paths against `baseDirectory` (defaulting to the workspace root). */
export function expandHome(path: string, baseDirectory = getWorkspaceRoot()): string {
  const home = process.env[HOME_ENV] || homedir();
  if (path === HOME_DIRECTORY_SYMBOL) return home;
  if (path.startsWith(HOME_DIRECTORY_PREFIX)) return join(home, path.slice(HOME_DIRECTORY_PREFIX.length));
  return isAbsolute(path) ? path : resolve(baseDirectory, path);
}

export async function loadConfig(
  path = configPath(),
  workspace = getWorkspaceRoot(undefined, path),
): Promise<Config> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    throw new LayerError(`identity registry not found: ${path}`);
  }

  let raw: unknown;
  try {
    raw = Bun.YAML.parse(await file.text());
  } catch (error) {
    throw new LayerError(`cannot parse ${path}: ${(error as Error).message}`);
  }

  const config = validateConfig(raw, path);
  await resolveModelHosts(config, workspace);
  return config;
}

async function resolveModelHosts(config: Config, workspace: string): Promise<void> {
  const layoutPath = getWorkspaceLayoutPath(workspace);
  const routesPath = getIngressRoutesPath(workspace);
  const needsModel = Object.values(config.hosts).some((host) => host.model);
  const hasLayout = existsSync(layoutPath);

  for (const host of Object.values(config.hosts)) {
    if (host.ssh_alias) {
      host.aliases = unique([...(host.aliases ?? []), host.ssh_alias.toLowerCase()]);
    }
    if (!host.model || !hasLayout) continue;

    try {
      const layout = Bun.YAML.parse(await Bun.file(layoutPath).text()) as { git_base?: string };
      if (layout.git_base) {
        host.canonical = layout.git_base.endsWith("/") ? layout.git_base : `${layout.git_base}/`;
        const match = /^[a-z]+:\/\/(?:[^@/]+@)?([^/]+)\//i.exec(host.canonical);
        if (match) host.aliases = unique([...(host.aliases ?? []), match[1].toLowerCase()]);
      }

      if (existsSync(routesPath)) {
        const routes = Bun.YAML.parse(await Bun.file(routesPath).text()) as {
          routes?: { hostname?: string; service?: string; name?: string; compose?: { service?: string } }[];
        };
        const route = (routes.routes ?? []).find(
          (candidate) =>
            candidate.service === host.model ||
            candidate.name === host.model ||
            candidate.compose?.service === host.model,
        );
        if (route?.hostname) {
          host.web = `https://${route.hostname}`;
          host.aliases = unique([...(host.aliases ?? []), route.hostname.toLowerCase()]);
        }
      }
    } catch (error) {
      throw new LayerError(`cannot resolve host ${host.model} from ${layoutPath}: ${(error as Error).message}`);
    }
  }

  for (const identity of config.identities) {
    if (!identity.email?.includes("{host}")) continue;
    const web = config.hosts[identity.host]?.web;
    if (!web) continue;
    identity.email = identity.email.replaceAll("{host}", web.replace(/^https?:\/\//, "").replace(/\/.*$/, ""));
  }

  if (needsModel && !hasLayout) {
    for (const [id, host] of Object.entries(config.hosts)) {
      if (host.model && !host.canonical) {
        host.aliases = unique([...(host.aliases ?? []), id]);
      }
    }
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function validateConfig(raw: unknown, path: string): Config {
  const where = `identity registry ${path}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new LayerError(`${where} must be a mapping`);
  }

  const config = raw as Config;
  if (config.version !== 1) {
    throw new LayerError(`${where} must have version: 1`);
  }
  if (!config.hosts || typeof config.hosts !== "object" || Array.isArray(config.hosts)) {
    throw new LayerError(`${where} must have a hosts mapping`);
  }
  for (const [id, host] of Object.entries(config.hosts)) {
    validateHost(id, host, where);
  }
  if (!Array.isArray(config.identities) || config.identities.length === 0) {
    throw new LayerError(`${where} must list identities`);
  }

  const ids = new Set<string>();
  for (const [index, identity] of config.identities.entries()) {
    const at = `${where}: identities[${index}]`;
    if (!identity || typeof identity !== "object") {
      throw new LayerError(`${at} must be a mapping`);
    }
    if (!identity.id || typeof identity.id !== "string") {
      throw new LayerError(`${at} needs an id`);
    }
    if (ids.has(identity.id)) {
      throw new LayerError(`${at} duplicates id ${identity.id}`);
    }
    ids.add(identity.id);
    if (!config.hosts[identity.host]) {
      throw new LayerError(`${at} names unknown host ${identity.host}`);
    }
    if (!identity.account || typeof identity.account !== "string") {
      throw new LayerError(`${at} needs an account`);
    }
    if (!Array.isArray(identity.uses) || identity.uses.length === 0) {
      throw new LayerError(`${at} needs uses`);
    }
    for (const use of identity.uses) {
      if (!USES.includes(use)) {
        throw new LayerError(`${at} has unknown use ${use}`);
      }
    }
    if (typeof identity.agent !== "boolean") {
      throw new LayerError(`${at} needs agent: true or false`);
    }
    if (identity.agent) {
      validateAgent(identity, at);
    } else {
      validateOwner(identity, at);
    }
  }

  if (config.checkouts && (typeof config.checkouts !== "object" || Array.isArray(config.checkouts))) {
    throw new LayerError(`${where}: checkouts must be a mapping`);
  }
  for (const [repo, host] of Object.entries(config.checkouts ?? {})) {
    if (typeof host !== "string" || !CHECKOUT_REMOTE_PATTERN.test(host)) {
      throw new LayerError(`${where}: checkouts.${repo} must be host/owner/name`);
    }
  }

  validatePushGuard(config.push_guard, where);
  validatePushGuardArgs(config.push_guard_args, where);
  return config;
}

/** Reports whether a value is a list of strings. */
function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Reports whether a value is a non-empty list of non-empty strings. */
function isNonEmptyStringList(value: unknown): value is string[] {
  return isStringList(value) && value.length > 0 && value.every((item) => item.length > 0);
}

/** Validates the optional push guard command: a non-empty list of non-empty strings. */
function validatePushGuard(pushGuard: unknown, where: string): void {
  if (pushGuard === undefined) return;
  if (!isNonEmptyStringList(pushGuard)) {
    throw new LayerError(`${where}: push_guard must be a non-empty list of strings`);
  }
}

/** Validates optional per-checkout push guard arguments keyed by `host/owner/name`. */
function validatePushGuardArgs(pushGuardArgs: unknown, where: string): void {
  if (pushGuardArgs === undefined) return;
  if (!pushGuardArgs || typeof pushGuardArgs !== "object" || Array.isArray(pushGuardArgs)) {
    throw new LayerError(`${where}: push_guard_args must be a mapping`);
  }
  for (const [remote, args] of Object.entries(pushGuardArgs)) {
    if (!CHECKOUT_REMOTE_PATTERN.test(remote)) {
      throw new LayerError(`${where}: push_guard_args.${remote} key must be host/owner/name`);
    }
    if (!isNonEmptyStringList(args)) {
      throw new LayerError(`${where}: push_guard_args.${remote} must be a non-empty list of strings`);
    }
  }
}

function validateHost(id: string, host: HostConfig, where: string): void {
  if (!host || typeof host !== "object") {
    throw new LayerError(`${where}: hosts.${id} must be a mapping`);
  }
  if (host.aliases && !isStringList(host.aliases)) {
    throw new LayerError(`${where}: hosts.${id}.aliases must be a list of strings`);
  }
  if (host.model && typeof host.model !== "string") {
    throw new LayerError(`${where}: hosts.${id}.model must be a string`);
  }
  if (host.canonical && typeof host.canonical !== "string") {
    throw new LayerError(`${where}: hosts.${id}.canonical must be a string`);
  }
  if (host.ssh_alias && typeof host.ssh_alias !== "string") {
    throw new LayerError(`${where}: hosts.${id}.ssh_alias must be a string`);
  }
  if (host.gt_user && typeof host.gt_user !== "string") {
    throw new LayerError(`${where}: hosts.${id}.gt_user must be a string`);
  }
}

function validateAgent(identity: Identity, at: string): void {
  if (identity.provider !== "gitea" && identity.provider !== "github-app") {
    throw new LayerError(`${at} agent identity needs a gitea or github-app provider`);
  }
  if (!identity.name || typeof identity.name !== "string") {
    throw new LayerError(`${at} needs a commit name`);
  }
  if (!identity.email || typeof identity.email !== "string") {
    throw new LayerError(`${at} needs a commit email`);
  }
  if (!Array.isArray(identity.repos) || identity.repos.length === 0) {
    throw new LayerError(`${at} needs repos`);
  }
  for (const pattern of identity.repos) {
    if (typeof pattern !== "string" || !/^[^/]+\/[^/]+$/.test(pattern)) {
      throw new LayerError(`${at} has an invalid repo pattern ${pattern}`);
    }
  }
  if (identity.provider === "github-app") {
    if (!identity.app || typeof identity.app !== "object") {
      throw new LayerError(`${at} needs app: {id, installation, key}`);
    }
    if (!Number.isInteger(identity.app.id) || identity.app.id < 0) {
      throw new LayerError(`${at}.app.id must be a non-negative integer`);
    }
    if (!Number.isInteger(identity.app.installation) || identity.app.installation < 0) {
      throw new LayerError(`${at}.app.installation must be a non-negative integer`);
    }
    if (!identity.app.key || typeof identity.app.key !== "string") {
      throw new LayerError(`${at}.app.key must be a path`);
    }
  }
}

function validateOwner(identity: Identity, at: string): void {
  if (identity.provider !== "owner") {
    throw new LayerError(`${at} owner identity must use provider: owner`);
  }
  if (identity.repos) {
    throw new LayerError(`${at} owner identity must not list repos`);
  }
}
