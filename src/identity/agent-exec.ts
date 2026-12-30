import { join } from "node:path";

import { getOptionValues, runMain } from "./command-line";
import { getMergePolicy, getPrPolicyCheckerPath, getWorkspaceRoot, loadConfig } from "./config";
import {
  ACTIVE_TOOL_ENV,
  BIN_DIR_ENV,
  GH_TOOL,
  GITHUB_HOSTNAME,
  GIT_CONFIG_COUNT_ENV,
  GIT_TOOL,
  GT_TOOL,
  HELP_FLAGS,
  NOT_IN_CHECKOUT_MESSAGE,
  STATUS_HINT,
  UNKNOWN_PUSH_REMOTE_MESSAGE,
  USE_COMMAND,
} from "../constants";
import { findTool, runCommand } from "./git";
import { planGh, planGit, planGt, type GitPlan, type ToolPlan } from "./policy";
import { giteaGitEnv, giteaToolEnv } from "./providers/gitea";
import { githubGitEnv, mintToken } from "./providers/github-app";
import { getMergeExecArgs, isPrMergeCommand, runMergeGuard } from "./merge-guard";
import { isIssueEditCommand, runIssueEditGuard } from "./issue-guard";
import { isPrCreateCommand, runPrGuard, warnIfIdentityCannotMerge } from "./pr-guard";
import { runPushGuard } from "./push-guard";
import { getTargetLabel, resolve } from "./resolve";
import { refuseUnregisteredCheckout } from "./workspace";
import { LayerError, type Config, type Identity, type ParsedRemote, type RepoInfo } from "./types";

const tool = process.argv[2];
const args = process.argv.slice(3);

if (tool !== GIT_TOOL && tool !== GH_TOOL && tool !== GT_TOOL) {
  console.error("agent-exec: expected git, gh or gt");
  process.exit(2);
}

if (process.env[ACTIVE_TOOL_ENV] === tool) {
  exec(tool, args);
}

runMain(main);

async function main(): Promise<void> {
  const cwd = process.cwd();
  let gitPlan: GitPlan | null = null;
  if (tool === GIT_TOOL) {
    gitPlan = planGit(args, cwd);
    if (gitPlan.help) {
      exec(tool, args);
    }
  } else if (args.some((arg) => HELP_FLAGS.includes(arg))) {
    exec(tool, args);
  }

  const config = await loadConfig();
  if (tool === GIT_TOOL && config.push_guard?.length) {
    gitPlan = planGit(args, cwd, { resolvePhysicalDirectories: true });
  }
  const target = gitPlan ? gitPlan.cwd : cwd;
  const resolved = resolve(config, target);

  if (!resolved.repo) {
    if (tool === GIT_TOOL && (gitPlan?.access === "read" || gitPlan?.access === "create")) {
      exec(tool, args);
    }
    throw new LayerError(`${NOT_IN_CHECKOUT_MESSAGE}; ${STATUS_HINT}`);
  }

  const plan: ToolPlan = gitPlan ?? (tool === GH_TOOL ? planGh(args, resolved.remote) : planGt(args, resolved.remote));
  if (!resolved.remote) {
    if (tool === GIT_TOOL && (plan.access === "read" || plan.access === "create")) {
      exec(tool, args);
    }
    throw new LayerError(resolved.problem ?? UNKNOWN_PUSH_REMOTE_MESSAGE);
  }

  if (plan.access === "deny") {
    throw new LayerError(plan.reason ?? "command denied by the identity layer");
  }

  if (plan.access === "write" || plan.access === "commit" || plan.access === "push") {
    await refuseUnregisteredCheckout(getWorkspaceRoot(), config, resolved.repo);
  }

  if (plan.selection) {
    if (resolved.agent.length === 0) {
      throw new LayerError(`no agent identity for ${getTargetLabel(resolved)}; stop and ask the owner`);
    }
    if (!resolved.selected) {
      throw new LayerError(
        resolved.problem ??
          `no identity selected for ${getTargetLabel(resolved)}; run ${USE_COMMAND} ${resolved.agent[0].id}`,
      );
    }
    if (plan.use && !resolved.selected.uses.includes(plan.use)) {
      throw new LayerError(`${resolved.selected.id} may not ${plan.use} in ${getTargetLabel(resolved)}`);
    }
  }

  const identity = resolved.selected;
  if (tool === GIT_TOOL) {
    if (!identity) {
      exec(tool, args);
    }
    const provider = identity.provider === "gitea" ? giteaGitEnv(config, identity) : githubGitEnv(identity, resolved.remote);
    const env = applyEnv(provider.env, provider.config, tool);
    if (gitPlan?.access === "push") {
      await runPushGuard(config, resolved.repo, gitPlan.pushArgs ?? [], runCommand, {
        configOverrides: gitPlan.configOverrides,
        repositoryOptions: gitPlan.repositoryOptions,
        env,
      });
    }
    exec(tool, args, env);
  }

  if (!identity) {
    throw new LayerError(`no identity selected for ${getTargetLabel(resolved)}; ${STATUS_HINT}`);
  }

  if (tool === GH_TOOL) {
    if (identity.provider !== "github-app") {
      throw new LayerError(`${identity.id} is not a GitHub identity; use gt in this checkout`);
    }
    // gh uses the last value of a repeated option, so every value must pass.
    const hostname = getOptionValues(args, ["--hostname"]).find((value) => value !== GITHUB_HOSTNAME);
    if (hostname !== undefined) {
      throw new LayerError(`gh --hostname ${hostname} bypasses the selected identity`);
    }
    await guardPrCreate(args, identity, resolved.repo, resolved.remote);
    const token = await mintToken(identity);
    const env = applyEnv({ GH_TOKEN: token.token, GH_HOST: GITHUB_HOSTNAME }, [], GH_TOOL);
    await guardIssueEdit(GH_TOOL, args, identity, resolved.repo, env);
    exec(tool, args, env);
  }

  if (tool === GT_TOOL) {
    if (identity.provider !== "gitea") {
      throw new LayerError(`${identity.id} is not a Gitea identity; use gh in this checkout`);
    }
    checkGtArgs(config, identity, args);
    const provider = giteaToolEnv(config, identity);
    const env = applyEnv(provider.env, provider.config, GT_TOOL);
    await guardIssueEdit(GT_TOOL, args, identity, resolved.repo, env);
    await guardPrCreate(args, identity, resolved.repo, resolved.remote);
    const checkedHeadSha = await guardMerge(args, identity, resolved.repo, resolved.remote, env);
    exec(tool, getMergeExecArgs(args, checkedHeadSha), env);
  }
}

/** Runs the issue-edit guard when the forge command edits an issue. */
async function guardIssueEdit(
  toolName: string,
  args: string[],
  identity: Identity,
  repo: RepoInfo,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  if (!isIssueEditCommand(args)) return;
  await runIssueEditGuard(
    {
      tool: toolName,
      realTool: findTool(toolName, process.env[BIN_DIR_ENV]),
      args,
      identity,
      repo,
      cwd: process.cwd(),
      env,
    },
    runCommand,
  );
}

/** Runs the pr-create guard when the forge command creates a pull request. */
async function guardPrCreate(
  args: string[],
  identity: Identity,
  repo: RepoInfo,
  remote: ParsedRemote,
): Promise<void> {
  if (!isPrCreateCommand(args)) return;
  await runPrGuard(
    {
      checkerPath: getPrPolicyCheckerPath(getWorkspaceRoot()),
      repo,
      remote,
      args,
    },
    runCommand,
  );
  warnIfIdentityCannotMerge(identity);
}

/** Runs the merge guard when the forge command merges a pull request. */
async function guardMerge(
  args: string[],
  identity: Identity,
  repo: RepoInfo,
  remote: ParsedRemote,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  if (!isPrMergeCommand(args)) return null;
  return runMergeGuard(
    {
      repoRoot: repo.root,
      remote,
      args,
      env,
      expectedAuthor: identity.account,
      policy: getMergePolicy(),
    },
    runCommand,
  );
}

function applyEnv(
  values: Record<string, string>,
  configEntries: [string, string][],
  active: string,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...values,
    [ACTIVE_TOOL_ENV]: active,
  };

  if (configEntries.length > 0) {
    const start = Number.parseInt(env[GIT_CONFIG_COUNT_ENV] ?? "0", 10) || 0;
    configEntries.forEach(([key, value], index) => {
      env[`GIT_CONFIG_KEY_${start + index}`] = key;
      env[`GIT_CONFIG_VALUE_${start + index}`] = value;
    });
    env[GIT_CONFIG_COUNT_ENV] = String(start + configEntries.length);
  }

  return env;
}

function checkGtArgs(config: Config, identity: Identity, values: string[]): void {
  const host = config.hosts[identity.host];
  const user = getOptionValues(values, ["--user"]).find((value) => value !== identity.account);
  if (user !== undefined) {
    throw new LayerError(`gt --user ${user} bypasses the selected identity ${identity.id}`);
  }
  const allowed = [host.web, ...(host.aliases ?? [])].filter(Boolean) as string[];
  const target = getOptionValues(values, ["--host"]).find((value) => !allowed.includes(value));
  if (target !== undefined) {
    throw new LayerError(`gt --host ${target} is not the configured host for ${identity.id}`);
  }
}

function exec(
  name: string,
  values: string[],
  env: Record<string, string | undefined> = { ...process.env },
): never {
  const real = findTool(name, process.env[BIN_DIR_ENV]);
  const result = Bun.spawnSync([real, ...values], {
    cwd: process.cwd(),
    env,
    stdio: ["inherit", "inherit", "inherit"],
  });
  process.exit(result.exitCode ?? 1);
}
